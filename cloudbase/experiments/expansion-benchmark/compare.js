"use strict";

// Evaluation only. No expected answer, user history, private skills, production
// writes, or official-site credentials belong in the harness.
const fs = require("node:fs");
const path = require("node:path");
const {createHash,randomUUID} = require("node:crypto");
const {database} = require("../../tests/memory-db");
const {service} = require("../../functions/expandAgent");
const {createModelTools} = require("../../functions/expandAgent/models");
const {createInspector,protectedMaterial} = require("../../functions/expandAgent/inspect");
const {selectPageImage} = require("../../functions/expandAgent/visual-evidence");
const {resolveProvider} = require("../../functions/expandAgent/providers");
const {loadCatalog,validateCatalog,readInput} = require("../../functions/expandAgent/materials");
const root=path.resolve(__dirname,"../../..");
const hash=b=>createHash("sha256").update(b).digest("hex");
const rows=x=>Array.isArray(x)?x:[];
const read=name=>fs.readFileSync(path.join(root,name));

function prepare(id="RAD-519", question="找找还有没有其他话术") {
  const manifest=read("update.json"), catalog=read("src/clues.json");
  const {meta,clues}=validateCatalog(JSON.parse(catalog),JSON.parse(manifest));
  const seed=clues.find(c=>c.id===id);
  if(!seed || !/^[\w-]+$/.test(seed.images?.[0]) || !question.trim()) throw Error("missing public seed or question");
  const file="media/"+seed.images[0]+".jpg", picture=read(file);
  const info={id,question,revision:meta.revision,imageSha256:hash(picture),catalogSha256:hash(catalog)};
  const fetcher=async url=>{
    const name=new URL(url).pathname.slice("/janus/".length);
    if(name==="update.json")return new Response(manifest);
    if(name==="src/clues.json")return new Response(catalog);
    if(name===file)return new Response(picture);
    throw Error("Unexpected seed file");
  };
  return {info,file:path.join(root,file),image:"data:image/jpeg;base64,"+picture.toString("base64"),fetcher};
}

// Standalone blind inputs have no reference answer, catalogue, ID-dependent
// lookup or networked fixture loader. Do not silently accept extra fields.
function prepareBlind(start) {
  if (!start || typeof start!=="object" || Array.isArray(start) ||
      Object.keys(start).some(k=>!["question","images","searchUploadedImages"].includes(k)))
    throw Error("unexpected blind input");
  const {question,images=[],searchUploadedImages=false}=start;
  const request=readInput({text:question,images,searchWeb:"auto"});
  if (!request || !request.text || request.text!==question || typeof searchUploadedImages!=="boolean" ||
      (searchUploadedImages && (!request.web || !images.length))) throw Error("invalid blind input");
  const info={question,images:images.map(v=>hash(Buffer.from(v.split(",")[1],"base64"))),
    searchUploadedImages,revision:"isolated-empty-catalog"};
  return {info,images:images.slice()};
}

function referenceBody(seed,provider){
  const ds=provider.id==="deepseek";
  if(!ds && provider.id!=="grok")throw Error("Unsupported reference provider");
  return {model:provider.model,max_output_tokens:3200,
    ...(ds ? {reasoning:{effort:"none"},tools:[{type:"deepseek_web_search"},{type:"deepseek_read_url"}]} :
      {store:false,max_turns:3,tools:[{type:"web_search"},{type:"x_search",enable_image_understanding:true,enable_video_understanding:true}]}),
    input:[{role:"user",content:[{type:"input_text",text:seed.info.question},{type:"input_image",image_url:seed.image}]}]};
}

function httpURL(value){
  try{
    const u=new URL(value);
    if(!/^https?:$/.test(u.protocol)||u.username||u.password||/[?&](?:access_token|token|key|auth|password|signature)=/i.test(u.search))return;
    return u.href;
  }catch{}
}

function referenceResult(data){
  if(data?.status!=="completed"||data.error)throw Error("Reference model did not complete");
  const output=rows(data.output);
  const content=output.filter(m=>m?.type==="message"&&m.role==="assistant").flatMap(m=>rows(m.content))
    .filter(p=>p?.type==="output_text");
  const text=content.map(p=>p.text).join("").trim();
  if(!text)throw Error("Missing reference answer");
  const urls=[...rows(data.citations),...content.flatMap(p=>rows(p.annotations).filter(a=>a.type==="url_citation").map(a=>a.url))];
  return {model:data.model,text,links:[...new Set(urls.map(httpURL).filter(Boolean))],
    calls:output.filter(o=>["web_search_call","custom_tool_call"].includes(o?.type)).map(o=>({
      type:o.kind||o.name||o.type,status:o.status,sources:rows(o.action?.sources).length})),
    tools:data.usage?.server_tool_use||data.usage?.server_side_tool_usage_details};
}

// Validate the restored answer against the actual bytes available to its
// owner, not just against the source index in the generated response.
function checkHighlights(reply,images) {
  for (const h of rows(reply.highlights)) {
    const source=reply.sources[h.sourceIndex];
    if (!source || !h.text || source.highlight!==h.text || source.highlightKind!==h.kind)
      throw Error("highlight mismatch");
    if(h.kind!=="image") continue;
    const picture=[source,...rows(source.extraPictures)][h.pictureIndex];
    const data=images[picture?.evidenceIndex];
    if (source.highlightPictureIndex!==h.pictureIndex || !data || picture.evidenceRunId!==reply.runId ||
        !["partial","agreement"].includes(picture.reviewStatus) || !picture.imageText?.includes(h.text) ||
        hash(Buffer.from(data.split(",")[1],"base64"))!==picture.imageHash)
      throw Error("evidence mismatch");
  }
}

async function runAgent({seed,model,env,fetcher,inspector,mode}){
  const selected=mode==="catalog";
  const blind=mode==="blind";
  const profile=[],pages=[],withheld=new Set();
  let identicalInput=false;
  const user=randomUUID(),db=database();
  // A routing or direct-composition request can precede (or replace) loading
  // the catalog. Validate the same material at each boundary. Never pass the
  // checked catalog to the conversation router.
  async function verifyMaterial(input,signal){
    identicalInput=false;
    if(input.text!==seed.info.question || !Array.isArray(input.images) ||
       JSON.stringify(input.clueIds)!==JSON.stringify(selected?[seed.info.id]:[]) ||
       JSON.stringify(input.images)!==JSON.stringify(blind?seed.images:selected?[]:[seed.image]) ||
       Boolean(input.searchUploadedImages)!==(blind?seed.info.searchUploadedImages:!selected && model==="deepseek"))
      throw Error("non-identical input");
    if(blind){
      identicalInput=true;
      return {catalog:[],images:input.images,imageRefs:input.images.map(()=>"用户上传"),
        revision:seed.info.revision,warnings:[]};
    }
    const m=await loadCatalog(input,signal,seed.fetcher,async()=>{throw Error("use pinned manifest")});
    if(m.catalogSnapshotOnly || m.revision!==seed.info.revision || m.images.length!==1 || m.images[0]!==seed.image)
      throw Error("non-identical image input");
    identicalInput=true;
    // Other catalogue entries remain available for automatic deduplication
    // only. Never let other titles supply a query or the answer to a model.
    m.catalog=m.catalog.map(c=>selected && c.id===seed.info.id ? c :
      {id:c.id,postUrl:c.postUrl,links:c.links?.map?.(v=>typeof v==="string"?v:{href:v.href})});
    return m;
  }
  const api=service({db,env,skills:async()=>[],knowledge:{disabled:true},load:verifyMaterial,
    modelTools:args=>{
      const tools=createModelTools({...args,fetch:fetcher});
      for (const name of ["routeConversation","plan","answerQuestion","assess","search","xSearch","imageSearch","readPicture","finalize","checkSurface"]){
        const run=tools[name];
        if(!run)continue;
        tools[name]=async data=>{
          if(name==="routeConversation" || (name==="plan" && !identicalInput && data.input?.question)) {
            if(selected || data.history?.length || data.catalog?.length) throw Error("non-isolated conversation");
            await verifyMaterial(data.input,args.signal);
          }
          if(!identicalInput)throw Error("seed material not verified");
          const entry={tool:name};
          profile.push(entry);
          if(data.catalog)data={...data,catalog:data.catalog.filter(c=>selected && c.id===seed.info.id)};
          if(data.query)entry.query=data.query;
          if(Number.isSafeInteger(data.round))entry.round=data.round;
          if (name==="readPicture") entry.verify=data.verify===true;
          if(name==="imageSearch" && (blind ? (!seed.info.searchUploadedImages || !seed.images.includes(data.image)) :
              data.image!==seed.image))throw Error("unexpected search image");
          let result;
          try { result=await run(data); }
          catch(error) {
            entry.status="failed";
            if(name==="readPicture")entry.imageHash=hash(Buffer.from(data.image.split(",")[1],"base64"));
            throw error;
          }
          entry.status=result.status;
          if (name==="plan" && result.workContext) entry.workContext=result.workContext;
          if (name==="readPicture" && result.status==="ok"){
            entry.imageHash=hash(Buffer.from(data.image.split(",")[1],"base64"));
            entry.change=result.change;
          }
          if(Array.isArray(result.results))entry.candidates=result.results.filter(r=>!protectedMaterial(r))
            .map(r=>httpURL(r.url)).filter(Boolean);
          if(name==="assess")entry.comparisons=rows(result.findings).flatMap(f=>{
            const page=rows(data.pages).find(p=>p.url===f.url);
            if(!page)return [];
            const chosen=selectPageImage(page,f);
            return [{url:httpURL(page.url),surface:f.surface,relation:f.relation,matchKind:f.matchKind,
              ...(chosen.imageHash?{imageHash:chosen.imageHash,comparison:f.imageComparison?.relation,edit:f.edit}:{})}];
          });
          return result;
        };
      }
      return tools;
    },
    inspector:({signal})=>{
      const read=inspector || createInspector({signal});
      return async args=>{
        const p=await read(args,signal);
        if(p.privacy || protectedMaterial(p)){
          withheld.add(httpURL(args.url));
          pages.push({status:"restricted",privacy:true});
        }else pages.push({url:httpURL(args.url),status:p.status,title:p.title,hasImage:!!p.image,hasComments:!!p.comments,
          ...(p.dynamicOnly?{dynamicOnly:true}:{}),
          ...(p.related?.length ? {linkCounts:Object.fromEntries(["series","recommendation","comment","reference"]
            .map(k=>[k,rows(p.related).filter(r=>r.relation===k).length]))} : {}),
          imageAudit:p.imageAudit,imageHashes:[p,...rows(p.additionalImages)].map(pic=>pic.imageHash).filter(Boolean)});
        return p;
      };
    }});
  const ask=data=>api.dispatch(user,data);
  const queued=await ask({action:"submit",requestId:randomUUID(),model,text:seed.info.question,searchWeb:"auto",
    ...(blind ? {images:seed.images,...(seed.info.searchUploadedImages?{searchUploadedImages:true}:{})} :
      selected ? {clueIds:[seed.info.id]} : {images:[seed.image],...(model==="deepseek"?{searchUploadedImages:true}:{})})});
  if(!queued.ok||queued.messages.length!==1)throw Error("failed to start a clean session");
  const threadId=queued.thread.id;
  const result=await ask({action:"execute",threadId});
  const history=await ask({action:"get",threadId});
  if(!history.ok||history.messages.length!==2||JSON.stringify(history.messages)!==JSON.stringify(result.messages))
    throw Error("history mismatch");
  if(!identicalInput)throw Error("seed material not verified");
  const reply=history.messages[1];
  for(const entry of profile)if(entry.candidates)
    entry.candidates=entry.candidates.filter(url=>!withheld.has(url));
  const evidence=await ask({action:"attachments",runId:queued.messages[0].runId,evidence:true});
  if(!evidence.ok || rows(reply.sources).flatMap(s=>[s,...rows(s.extraPictures)])
      .some(s=>s.evidenceRunId && (s.evidenceRunId!==queued.messages[0].runId || !evidence.images[s.evidenceIndex])))
    throw Error("evidence mismatch");
  checkHighlights(reply,evidence.images);
  return {status:history.thread.status,historyRestored:true,reply,profile,pages,evidence:evidence.images};
}

function seal(dir,name,data){
  if(!/^[a-z0-9-]+$/.test(name))throw Error("invalid record");
  const dest=path.resolve(dir);
  fs.mkdirSync(dest,{mode:0o700,recursive:true});
  const canonical=fs.realpathSync(dest);
  if(canonical===root||canonical.startsWith(root+path.sep))throw Error("use a private directory outside the site");
  const bytes=JSON.stringify(data),digest=hash(bytes);
  fs.writeFileSync(path.join(canonical,name+".json"),bytes,{mode:0o600,flag:"wx"});
  fs.writeFileSync(path.join(canonical,name+".sha256"),digest+"\n",{mode:0o600,flag:"wx"});
  return digest;
}

async function run({mode,model="deepseek",seed,env=process.env,output,fetcher=globalThis.fetch,inspector}){
  if(!["api","upload","catalog","blind"].includes(mode)||!["deepseek","grok"].includes(model))throw Error("invalid experiment");
  if (mode==="blind") seed=prepareBlind(seed);
  else seed=seed || prepare();
  const provider=resolveProvider(model,env);
  if(!provider?.vision||!provider.web)throw Error("model unavailable for images and web");
  const start=Date.now(),slug=model+"-"+mode;
  const input={...seed.info,model:provider.model,mode,startedAt:new Date(start).toISOString()};
  const inputSha256=seal(output,slug+"-input",input);
  let result;
  if(mode==="api"){
    const res=await fetcher(provider.base+"/responses",{headers:{Authorization:"Bearer "+provider.secret,"Content-Type":"application/json"},
      method:"POST",redirect:"error",body:JSON.stringify(referenceBody(seed,provider)),signal:AbortSignal.timeout(115000)});
    if(!res.ok)throw Error("Reference HTTP "+res.status);
    result=referenceResult(await res.json());
  }else result=await runAgent({seed,model,env,fetcher,inspector,mode});
  const record={input,inputSha256,elapsedMs:Date.now()-start,result};
  if(provider.secret.length>12 && JSON.stringify(record).includes(provider.secret))throw Error("invalid result");
  const digest=seal(output,slug,record);
  return {mode,model,digest,elapsedMs:record.elapsedMs,status:result.status||"completed"};
}

module.exports={prepare,prepareBlind,seal,referenceBody,referenceResult,run,checkHighlights};
if(require.main===module){
  const [flag,mode,model,output]=process.argv.slice(2);
  if(flag!=="--live"||!output)throw Error("usage: node compare.js --live api|upload|catalog deepseek|grok PRIVATE_DIRECTORY");
  run({mode,model,output}).then(console.log,err=>{console.error("Experiment failed",err.name);process.exitCode=1;});
}
