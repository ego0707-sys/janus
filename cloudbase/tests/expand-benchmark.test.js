"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {prepare,referenceBody,referenceResult,run,seal}=require("../experiments/expansion-benchmark/compare");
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
