"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {prepare,referenceBody,referenceResult,run,seal,checkHighlights}=require("../experiments/expansion-benchmark/compare");
const {resolveProvider}=require("../functions/expandAgent/providers");
const env={DEEPSEEK_API_KEY:"fixture-key-for-testing",XAI_API_KEY:"fixture-grok"};
const seed=prepare();
const reference={status:"completed",model:"deepseek-flash",output:[
  {type:"web_search_call",kind:"image_search",status:"completed",action:{sources:[{},{}]}},
  {type:"message",role:"assistant",content:[{type:"output_text",text:"原回答",annotations:[
    {type:"url_citation",url:"https://example.org/a"},{type:"url_citation",url:"javascript:alert(1)"}]}]}
],citations:["https://example.org/a","https://u:s@example.net/b"]};
function dir(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"janus-comparison-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  return tmp;
}

test("comparison sends one identical public seed image and the exact question, without catalogue hints",()=>{
  assert.equal(seed.info.id,"RAD-519");
  assert.equal(seed.info.imageSha256,crypto.createHash("sha256").update(fs.readFileSync(seed.file)).digest("hex"));
  for(const name of ["deepseek","grok"]){
    const body=referenceBody(seed,resolveProvider(name,env));
    assert.deepEqual(body.input,[{role:"user",content:[
      {type:"input_text",text:"找找还有没有其他话术"},{type:"input_image",image_url:seed.image}]}]);
    assert.equal(body.instructions,undefined);
    assert.ok(body.tools.some(t=>t.type===(name==="grok"?"x_search":"deepseek_web_search")));
  }
});

test("图文重点须能回指历史来源和实际取回的对应附件，不能换图或串用旧轮次",()=>{
  const text="纸飞机沿河流飞到南岸",pic={imageText:text,imageHash:seed.info.imageSha256,
    reviewStatus:"partial",evidenceIndex:1,evidenceRunId:"current"};
  const source={highlightKind:"image",highlight:text,highlightPictureIndex:1,extraPictures:[pic]};
  const reply={runId:"current",sources:[{},source],highlights:[{kind:"image",text,sourceIndex:1,pictureIndex:1}]};
  const another="data:image/jpeg;base64,QUJD";
  checkHighlights(reply,[another,seed.image]);
  assert.throws(()=>checkHighlights(reply,[seed.image,another]),/evidence mismatch/);
  assert.throws(()=>checkHighlights({...reply,runId:"next"},[another,seed.image]),/evidence mismatch/);
  assert.throws(()=>checkHighlights({...reply,sources:[source,{}]},[another,seed.image]),/highlight mismatch/);
});

test("direct API trials are sealed separately, retain citations and reject accidental reuse",async t=>{
  const output=dir(t);
  let requests=0;
  const fetcher=async (url,options)=>{
    assert.equal(url,"https://api.deepseek.com/responses");
    assert.equal(JSON.parse(options.body).input[0].content[1].image_url,seed.image);
    requests++;
    return Response.json(reference);
  };
  const trial=()=>run({mode:"api",env,output,fetcher,seed});
  const verdict=await trial();
  const bytes=fs.readFileSync(path.join(output,"deepseek-api.json"));
  assert.equal(verdict.digest,crypto.createHash("sha256").update(bytes).digest("hex"));
  assert.ok(!bytes.includes(env.DEEPSEEK_API_KEY));
  const record=JSON.parse(bytes);
  assert.deepEqual(record.result.links,["https://example.org/a"]);
  assert.equal(record.result.calls[0].sources,2);
  assert.throws(()=>referenceResult({...reference,status:"incomplete"}));
  await assert.rejects(trial(),/EEXIST/);
  assert.equal(requests,1);
  assert.throws(()=>seal(__dirname,"disallowed",{}),/private directory/);
});

test("both Agent entry points restore history even when a real model is unavailable",async t=>{
  const output=dir(t);
  for(const mode of ["upload","catalog"]){
    const prompts=[];
    await run({mode,env,output,seed,fetcher:async(url,options)=>{
      prompts.push(JSON.parse(options.body).input[0].content);
      return new Response(null,{status:400});
    }});
    assert.equal(prompts[0].filter(c=>c.type==="input_image").length,1);
    assert.equal(prompts[0].find(c=>c.type==="input_image").image_url,seed.image);
    const {result}=JSON.parse(fs.readFileSync(path.join(output,"deepseek-"+mode+".json")));
    assert.equal(result.historyRestored,true);
    assert.equal(result.status,"failed");
    assert.deepEqual(result.evidence,[]);
  }
});

test("独立盲测只认起点，拒绝提示和答案字段，上传图默认不外发搜图",async t=>{
  const output=dir(t), calls=[];
  const start={question:"请查同场景的新配文",images:[seed.image]};
  const trial=extra=>run({mode:"blind",seed:{...start,...extra},env,output,fetcher:async(url,options)=>{
    calls.push(JSON.parse(options.body));
    return new Response(null,{status:400});
  }});
  for(const extra of [{answer:"不可注入"},{id:"RAD-075"},{history:[]},{query:"暗示"},{images:["invalid"]},{searchUploadedImages:1}]){
    await assert.rejects(trial(extra),/blind input/);
  }
  assert.equal(calls.length,0);
  const meta=await trial({});
  assert.equal(calls.length,1);
  const data=JSON.parse(calls[0].input[0].content[0].text);
  assert.equal(calls[0].text.format.name,"route_conversation");
  assert.equal(Object.hasOwn(data,"catalog"),false);
  assert.equal(Object.hasOwn(data,"answer"),false);
  assert.equal(data.text,start.question);
  assert.deepEqual(data.history,[]);
  assert.equal(calls[0].input[0].content[1].image_url,seed.image);
  const record=fs.readFileSync(path.join(output,"deepseek-blind.json"));
  assert.equal(meta.digest,crypto.createHash("sha256").update(record).digest("hex"));
  const archived=JSON.parse(record);
  assert.deepEqual(archived.input.images,[seed.info.imageSha256]);
  assert.equal(archived.input.searchUploadedImages,false);
  assert.equal(archived.result.historyRestored,true);
  await assert.rejects(trial({}),/EEXIST/);
  assert.equal(calls.length,1);
});

test("盲测先判断意图，再按空目录调查，两个边界的原题和原图完全相同",async t=>{
  const output=dir(t),calls=[];
  const start={question:"看看这幅图还有哪些相关用法",images:[seed.image]};
  await run({mode:"blind",seed:start,env,output,fetcher:async(_,opts)=>{
    const request=JSON.parse(opts.body);
    calls.push(request);
    if (request.text?.format?.name!=="route_conversation")return new Response(null,{status:400});
    return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",
      text:JSON.stringify({intent:"investigate",queries:[],readLinks:false})}]}]});
  }});
  assert.deepEqual(calls.map(c=>c.text.format.name),["route_conversation","plan"]);
  for (const [i,call] of calls.entries()){
    const [text,picture]=call.input[0].content;
    assert.equal(picture.image_url,seed.image);
    const data=JSON.parse(text.text);
    assert.equal(data.text,start.question);
    assert.deepEqual(data.history,[]);
    assert.equal("answer" in data,false);
    if(i===0)assert.equal("catalog" in data,false);
    else assert.deepEqual(data.catalog,[]);
  }
});

test("分流前校验过起点不能替代后续目录读取校验",async t=>{
  const output=dir(t);
  let requests=0;
  const pinned={...seed,fetcher:async url=>{
    if(requests)throw Error("fixture changed");
    return seed.fetcher(url);
  }};
  await assert.rejects(run({mode:"upload",seed:pinned,env,output,fetcher:async()=>{
    requests++;
    return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",
      text:JSON.stringify({intent:"investigate",queries:[],readLinks:false})}]}]});
  }}),/seed material not verified/);
  assert.equal(requests,1);
  assert.equal(fs.existsSync(path.join(output,"deepseek-upload.json")),false);
});

test("空白目录下的纯文字起点也能提交、执行和封存，不回退到默认案例",async t=>{
  const output=dir(t);
  const {status}=await run({mode:"blind",env,output,seed:{question:"找一找同款手作市集"},fetcher:async(url,options)=>{
    const req=JSON.parse(options.body);
    assert.deepEqual(req.input[0].content.map(x=>x.type),["input_text"]);
    return new Response(null,{status:400});
  }});
  assert.equal(status,"failed");
  const input=fs.readFileSync(path.join(output,"deepseek-blind-input.json"),"utf8");
  assert.doesNotMatch(input,/RAD-519|catalogSha256/);
  assert.deepEqual(JSON.parse(input).images,[]);
});
