"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {handler}=require("../experiments/gpt-pilot");
const {stagePilot}=require("../scripts/stage-gpt-pilot");
const sg={TENCENTCLOUD_REGION:"ap-singapore"};
const configured={...sg,OPENAI_API_KEY:"not-a-real-api-key"};
const complete=text=>({ok:true,status:200,json:async()=>({status:"completed",model:"gpt-fixture",
  output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({text})}]}]})});

test("SG acceptance runs as a private fixed function, with no external calls for status, simulation or absent key",async()=>{
  let calls=0;
  const deny=()=>{calls++;throw Error()};
  const dry=handler(sg,deny),ready=handler(configured,deny);
  assert.deepEqual(await dry({}),{ok:true,status:"key_not_configured",live:false});
  assert.equal((await ready({})).status,"configured_unverified");
  assert.equal((await dry({action:"acceptance"})).ok,false);
  for(const main of [dry,ready]) {
    assert.deepEqual(await main({action:"selftest"}),{ok:true,status:"simulation_passed",live:false,adapter:"gpt",history:true});
    for(const extra of [{input:"hello"},{url:"https://other.example"},{key:"x"},{httpMethod:"POST"},
      {requestContext:{}},{model:"something"},{uid:"trial"},{messages:[]}])
      assert.equal((await main({action:"acceptance",...extra})).status,"invalid_event");
  }
  for(const loc of ["ap-shanghai","",undefined]) {
    const main=handler({...configured,TENCENTCLOUD_REGION:loc},deny);
    assert.equal((await main({action:"acceptance"})).status,"wrong_runtime");
  }
  assert.equal(calls,0);
});
test("the optional live check allows only one bounded text call to official Responses and reopens the reply",async()=>{
  const calls=[];
  const main=handler(configured,async (url,opts)=>{
    calls.push({url,body:JSON.parse(opts.body),auth:opts.headers.Authorization});
    return complete("活动取消不能证明影片撤档。");
  });
  const r=await main({action:"acceptance"});
  assert.equal(calls.length,1);
  const {url,body,auth}=calls[0];
  assert.equal(url,"https://api.openai.com/v1/responses");
  assert.equal(auth,"Bearer "+configured.OPENAI_API_KEY);
  assert.equal(body.store,false);
  assert.equal(body.tools,undefined);
  assert.equal(body.max_output_tokens,1024);
  assert.equal(body.text.format.name,"compose_reply");
  assert.equal(body.input[0].content.length,1);
  assert.deepEqual(r,{ok:true,status:"completed",live:true,model:"gpt-fixture",answer:"活动取消不能证明影片撤档。",history:true});
});
test("pilot never retries a rejection, discloses diagnostics or returns an echoed credential",async()=>{
  for(const response of [complete(configured.OPENAI_API_KEY),
    {ok:false,status:401,json:async()=>({error:{message:configured.OPENAI_API_KEY}})},
    {ok:true,status:200,json:async()=>({status:"incomplete",incomplete_details:{reason:"max_output_tokens"}})}]){
    let calls=0;
    const r=await handler(configured,async()=>{calls++;return response})({action:"acceptance"});
    assert.equal(calls,1);assert.equal(r.ok,false);
    assert.equal(JSON.stringify(r).includes(configured.OPENAI_API_KEY),false);
  }
});
test("isolated package omits catalog, production configuration, private sources, user DB SDK and live CloudBase entry",async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"gpt-pilot-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const dest=path.join(temp,"function");
  stagePilot(dest);
  assert.throws(()=>stagePilot(dest));
  const files=fs.readdirSync(dest,{recursive:true});
  assert.equal(files.filter(s=>/private-knowledge|approved-domains|snapshot|cloudbaserc|node_modules\/@cloudbase|\.env$|\.pem$/.test(s)).length,0);
  assert.deepEqual(Object.keys(require(dest)),["main"]);
  const run=require(path.join(dest,"experiments/gpt-pilot")).handler(sg,async()=>assert.fail());
  assert.equal((await run({action:"selftest"})).status,"simulation_passed");
});

function events(records) {
  const wire=Buffer.from(records.map(r=>"event: "+r.type+"\r\ndata: "+JSON.stringify(r)+"\r\n\r\n").join(""));
  // Deliberately split SSE framing and Chinese UTF-8 sequences.
  const body=new ReadableStream({start(controller){
    for(let i=0;i<wire.length;i+=7)controller.enqueue(wire.subarray(i,i+7));
    controller.close();
  }});
  return new Response(body,{headers:{"Content-Type":"text/event-stream; charset=utf-8"}});
}
test("a complete Responses stream and an ordinary JSON response produce the same stored answer",async()=>{
  const text="不能。应核实片方与院线的公映安排。";
  const response=await complete(text).json();
  response.output.unshift({type:"reasoning",summary:[]});
  const delta=response.output[1].content[0].text;
  for (const reply of [Response.json(response),events([
    {type:"response.created",response:{status:"in_progress"}},
    {type:"response.output_text.delta",delta:delta.slice(0,14)},
    {type:"response.output_text.delta",delta:delta.slice(14)},
    {type:"response.output_text.done",text:delta},{type:"response.completed",response}
  ])]) {
    const calls=[];
    const result=await handler(configured,async(_,opts)=>{calls.push(JSON.parse(opts.body));return reply;})({action:"acceptance"});
    assert.equal(calls.length,1);
    assert.equal(calls[0].stream,true);
    assert.equal(calls[0].max_output_tokens,1024);
    assert.equal(calls[0].text.format.strict,true);
    assert.deepEqual(result,{ok:true,status:"completed",live:true,model:"gpt-fixture",answer:text,history:true});
  }
});
test("empty, overlong, invalid and truncated replies cannot pass with a fallback, leak a partial secret or issue a second request",async()=>{
  const delta={type:"response.output_text.delta",delta:"未完整输出的内容"};
  for(const [response,reason] of [
    [complete("  ")],[complete("a".repeat(592)+configured.OPENAI_API_KEY)],
    [Response.json({...await complete("坏格式").json(),output:[{type:"message",content:[{type:"output_text",text:"{}"}]}]})],
    [events([delta]),/完整响应/],
    [events([delta,{type:"response.incomplete",response:{incomplete_details:{reason:"max_output_tokens"}}}]),/输出达到上限/],
    [events([{type:"response.failed",response:{error:{code:"insufficient_quota",message:"private diagnostic"}}}]),/额度/],
    [Response.json({error:{code:"unsupported_country_region_territory",message:"private diagnostic"}},{status:403}),/地区/]
  ]) {
    let calls=0;
    const result=await handler(configured,async()=>{calls++;return response;})({action:"acceptance"});
    assert.equal(calls,1);
    assert.equal(result.ok,false);
    assert.equal(result.answer,undefined);
    assert.doesNotMatch(JSON.stringify(result),/not-a-real|未完整输出的内容|private diagnostic/);
    if(reason)assert.match(result.reason,reason);
  }
});
