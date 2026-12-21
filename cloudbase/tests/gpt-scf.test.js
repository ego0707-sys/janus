"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {handler}=require("../functions/gptSingapore");
const {requestGPT,activeWorker,dispatchEnvelope}=require("../functions/expandAgent/gpt-scf");
const {invoke}=require("../functions/expandAgent/scf-invoke");
const {responses}=require("../functions/expandAgent/protocols");

// Neither endpoint is contacted. All identity, credential and provider data
// in these fixtures are synthetic, including the TC3 interoperability vector.
const env={OPENAI_SCF_NAME:"janusGptService0123456789ab",OPENAI_SCF_HMAC:"a".repeat(64),
  OPENAI_ENABLED:"1"};
const runtime={TENCENTCLOUD_REGION:"ap-singapore",OPENAI_API_KEY:"fixture-only-model-key",
  OPENAI_SCF_HMAC:env.OPENAI_SCF_HMAC};
const role={TENCENTCLOUD_SECRETID:"fixture-role-id",TENCENTCLOUD_SECRETKEY:"fixture-role-key",
  TENCENTCLOUD_SESSIONTOKEN:"fixture-session"};
const model="gpt-6.3-astra";
const schema={type:"object",properties:{text:{type:"string"}},required:["text"],additionalProperties:false};
const input=(...extra)=>[{role:"user",content:[{type:"input_text",text:'{"query":"公开资料"}'},...extra]}];
const body={model,store:false,stream:false,instructions:"只回答问题",max_output_tokens:128,
  reasoning:{effort:"low"},input:input(),text:{format:{name:"compose_reply",type:"json_schema",strict:true,schema}}};
const web={...body,text:undefined,tools:[{type:"web_search"}],max_tool_calls:1,tool_choice:"required",
  include:["web_search_call.action.sources"]};
const envelope=(value=body)=>dispatchEnvelope(value,env);
const answer={model,status:"completed",output:[{type:"message",role:"assistant",content:[
  {type:"output_text",text:'{"text":"答案"}'}]}],usage:{input_tokens:21,output_tokens:9,total_tokens:30}};
const send=value=>async()=>Response.json(value);
const reject={ok:false,status:403,code:"permission_denied"};

test("Singapore worker accepts the exact model and its date snapshots only",async()=>{
  for(const actual of [model,model+"-2026-12-01","gpt-other",model+"-preview",model+"-2026-12-01-x",[model]]) {
    const result=await handler(runtime,send({...answer,model:actual}))(envelope());
    if(actual===model || actual===model+"-2026-12-01")assert.equal(result.data.model,actual);
    else assert.deepEqual(result,{ok:false,status:502,code:"provider_error"});
  }
});

test("only a fresh signed private event in Singapore may dispatch, including for clock skew",async()=>{
  const original=envelope(),at=JSON.parse(original.payload).at;
  let calls=0;
  const provider=async()=>{calls++;return Response.json(answer);};
  for(const change of [{TENCENTCLOUD_REGION:"ap-shanghai"},{TENCENTCLOUD_REGION:undefined},
    {OPENAI_API_KEY:" "},{OPENAI_SCF_HMAC:""},{OPENAI_SCF_HMAC:"b".repeat(64)}])
    assert.deepEqual(await handler({...runtime,...change},provider)(original),reject);
  const main=handler(runtime,provider);
  for(const event of [null,{},body,{...original,httpMethod:"POST"},{...original,uid:"member"},
    {...original,signature:"?"},{...original,signature:"0".repeat(64)},
    {...original,payload:original.payload+" "},{...original,payload:"大".repeat(1900001)}])
    assert.deepEqual(await main(event),reject);
  for(const skew of [60001,-60001])assert.deepEqual(await handler(runtime,provider,()=>at+skew)(original),reject);
  assert.equal(calls,0);
  for(const skew of [60000,-60000]) {
    const event=envelope(),start=JSON.parse(event.payload).at;
    assert.equal((await handler(runtime,provider,()=>start+skew)(event)).ok,true);
  }
  assert.equal(calls,2);
});

const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const picture=image_url=>({type:"input_image",image_url,detail:"high"});
test("even signed input cannot change the model, destination, image source, tools or output policy",async()=>{
  let calls=0;
  const main=handler(runtime,async()=>{calls++;return Response.json(answer);});
  const changes=[
    {model:"other"},{store:true},{stream:true},{instructions:null},{max_output_tokens:15},
    {max_output_tokens:4097},{max_output_tokens:50.5},{url:"https://example.org"},{api_key:"user-key"},
    {reasoning:{effort:"low",summary:"auto"}},{text:{format:{...body.text.format,strict:false}}},
    {text:{...body.text,extra:true}},{input:[]},{input:[{...input()[0],role:"system"}]},
    {input:input({type:"input_text",text:"extra"})},{input:input({...picture(png),detail:"auto"})},
    {input:input({...picture(png),file_id:"unknown"})},{input:input(...Array(12).fill(picture(png)))},
    {tools:null},{tools:[]},{include:["reasoning.encrypted_content"]},{max_tool_calls:0}
  ];
  for(const url of ["https://example.org/image.png","file:///photo","data:image/svg+xml;base64,PHN2Zz4=",
    png.replace("png","jpeg"),png.replace("png","webp"),png+"====",png.slice(0,-1),
    "data:image/png;base64,"+Buffer.from("non-image data").toString("base64")])
    changes.push({input:input(picture(url))});
  for(const patch of changes)assert.deepEqual(await main(envelope({...body,...patch})),reject);
  for(const patch of [{input:input(picture(png))},{tools:[{type:"function"}]},
    {tools:[{type:"web_search",user_location:{country:"US"}}]},{tools:[...web.tools,...web.tools]},
    {max_tool_calls:2},{tool_choice:"auto"},{include:["web_search_call.results"]},{text:body.text}])
    assert.deepEqual(await main(envelope({...web,...patch})),reject);
  assert.equal(calls,0);
});

test("requestGPT delivers validated images to the official endpoint and strips all nested diagnostics",async()=>{
  const sent=[],events=[],usageEvents=[];
  const signal=new AbortController().signal;
  const usage={...answer.usage,input_tokens_details:{cached_tokens:9,cache_write_tokens:2}};
  const main=handler(runtime,async(url,options)=>{
    sent.push({url,options});
    return Response.json({...answer,id:"internal-id",instructions:"private",metadata:{owner:"private"},
      usage:{...usage,metadata:"private",input_tokens_details:{...usage.input_tokens_details,extra:"private"}},
      output:[{type:"reasoning",summary:["private"]},{type:"function_call",arguments:"private"},
        {type:"message",id:"internal-id",metadata:"private",role:"assistant",content:[
          {...answer.output[0].content[0],logprobs:["private"]},{type:"reasoning_text",text:"private"}]}]});
  });
  const jpeg="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2Q==";
  const webp="data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";
  const images=input(...[png,jpeg,webp].map(picture));
  const data=await requestGPT({env,credentials:role,signal,onGPTUsage:record=>usageEvents.push(record),
    body:{...body,input:images,stream:true,max_output_tokens:8000},
    call:async(name,event,identity,controller)=>{
      events.push({name,event,identity,controller});
      return main(event);
    }});
  assert.deepEqual(data,{...answer,usage});
  assert.deepEqual(usageEvents,[{calls:1,measured:1,inputTokens:21,outputTokens:9,cachedTokens:9,
    webSearches:0,estimatedMicroUsd:10*8+4+2*10+9*40}]);
  assert.equal(events.length,1);
  assert.equal(events[0].identity,role);
  assert.equal(events[0].controller,signal);
  assert.equal(events[0].name,env.OPENAI_SCF_NAME);
  assert.doesNotMatch(JSON.stringify(events[0].event),/fixture-|private/);
  assert.equal(sent.length,1);
  assert.equal(sent[0].url,"https://api.openai.com/v1/responses");
  const opts=sent[0].options;
  assert.equal(opts.method,"POST");
  assert.equal(opts.redirect,"error");
  assert.ok(opts.signal instanceof AbortSignal);
  assert.deepEqual(opts.headers,{"Content-Type":"application/json",Authorization:"Bearer "+runtime.OPENAI_API_KEY});
  assert.deepEqual(JSON.parse(opts.body),{...body,input:images,max_output_tokens:4096});
});

test("mocked hosted search retains matching sources and annotations without generated prose or queries",async()=>{
  const requests=[],results=[];
  const first="https://example.org/source",second="https://example.org/citation";
  const main=handler(runtime,async(url,options)=>{
    requests.push(JSON.parse(options.body));
    return Response.json({...answer,output:[
      {type:"web_search_call",id:"private",status:"completed",action:{type:"search",queries:["private"],sources:[
        {type:"url",url:first,title:"文献",tracking:"private"},{type:"url",url:"javascript:private"}]}},
      {type:"message",content:[{type:"output_text",text:"private",annotations:[
        {type:"url_citation",url:second,title:"原文",start_index:2,end_index:3,extra:"private"},
        {type:"file_citation",url:"https://example.org/private"}]}]}
    ],usage:{...answer.usage,num_server_side_tools_used:1}});
  });
  const adapter=responses({tool_choice:"required",include:web.include,max_tool_calls:2});
  const search=await adapter.search({model,tokens:512,instructions:"查公开信息",query:"天气",useLowEffort:true,
    post:(_,payload)=>requestGPT({env,body:payload,credentials:role,call:async(_,event)=>{
      const reply=await main(event);results.push(reply);return reply;
    }})});
  assert.equal(requests.length,1);
  assert.equal(requests[0].max_tool_calls,1);
  assert.deepEqual(requests[0].tools,web.tools);
  assert.equal(results[0].data.usage.num_server_side_tools_used,1);
  assert.doesNotMatch(JSON.stringify(results),/private/);
  assert.deepEqual(search,{status:"ok",results:[{type:"url_citation",url:second,title:"原文"},
    {type:"url",url:first,title:"文献"}]});
});

test("provider failures, echoed secrets and oversized output never escape or retry",async()=>{
  const message=text=>({...answer,output:[{type:"message",content:[{type:"output_text",text}]}]});
  for(const [provide,status=502,code="provider_error"] of [
    [async()=>{throw Error("private");}],[async()=>new Response("private")],[send({output:"private"})],
    [send(message(runtime.OPENAI_API_KEY))],[send(message(runtime.OPENAI_SCF_HMAC))],
    [send(message("大".repeat(1000001)))],
    [async()=>Response.json({error:{code:runtime.OPENAI_SCF_HMAC,message:"private"}},{status:401}),401],
    [async()=>Response.json({error:{code:"private",message:"private"}},{status:400}),400],
    [async()=>Response.json({error:{code:"insufficient_quota",message:"private"}},{status:429}),429,"insufficient_quota"]
  ]) {
    let count=0;
    const result=await handler(runtime,async()=>{count++;return provide();})(envelope());
    assert.equal(count,1);
    assert.deepEqual(result,{ok:false,status,code});
  }
  const refused=await handler(runtime,send({...answer,status:"incomplete",
    incomplete_details:{reason:"content_filter",log:"private"},
    output:[{type:"message",content:[{type:"refusal",refusal:"private"}]}]}))(envelope());
  assert.deepEqual(refused.data.incomplete_details,{reason:"content_filter"});
  assert.deepEqual(refused.data.output[0].content,[{type:"refusal"}]);
});

test("service settings, cancellation, size and remote denials stop dispatch without switching providers",async()=>{
  const records=[];
  let count=0;
  const args={env,body,credentials:role,onGPTUsage:r=>records.push(r),call:async()=>{
    count++;return {ok:false,status:403,code:"unsupported_country_region_territory",message:"private"};
  }};
  assert.equal(activeWorker(env),true);
  for(const patch of [{OPENAI_SCF_NAME:"external"},{OPENAI_SCF_HMAC:"bad"},{OPENAI_ENABLED:"0"}]) {
    const config={...env,...patch};
    assert.equal(activeWorker(config),false);
    await assert.rejects(requestGPT({...args,env:config}),{code:"MODEL_PERMISSION",noFallback:true});
  }
  for(const patch of [{body:{...body,model:"other"}},{body:{...body,store:true}}])
    await assert.rejects(requestGPT({...args,...patch}),{code:"MODEL_PERMISSION",noFallback:true});
  await assert.rejects(requestGPT({...args,signal:AbortSignal.abort()}),{name:"AbortError"});
  await assert.rejects(requestGPT({...args,body:{...body,instructions:"大".repeat(1900001)}}),{code:"MODEL_PARAMETERS"});
  assert.equal(count,0);
  assert.deepEqual(records,[]);
  await assert.rejects(requestGPT(args),{code:"MODEL_REGION",noFallback:true});
  assert.equal(count,1);
  assert.deepEqual(records,[unknown]);
});

const unknown={calls:1,measured:0,inputTokens:0,outputTokens:0,cachedTokens:0,webSearches:0,estimatedMicroUsd:0};
test("legacy settings and unavailable accounting storage cannot stop signed calls",async()=>{
  let requests=0,reads=0;
  const db=new Proxy({},{get(){reads++;throw Error("old ledger unavailable");}});
  for(const old of [undefined,"0","1","invalid"]) {
    const config={...env,OPENAI_TRIAL_MICRO_USD:old};
    assert.equal(activeWorker(config),true);
    const records=[];
    const data=await requestGPT({env:config,db,body,onGPTUsage:r=>records.push(r),
      call:async()=>{requests++;return {ok:true,data:{...answer,usage:undefined}};}});
    assert.deepEqual(records,[unknown]);
    assert.deepEqual(data.output,answer.output);
  }
  assert.equal(requests,4);
  assert.equal(reads,0);
});

test("one safe usage observation per failed dispatch, preserving upstream errors and gateway failures separately",async()=>{
  for(const [result,code] of [
    [null,"MODEL_GATEWAY"],[{failure:"call"},"MODEL_GATEWAY"],[{failure:"noRole"},"MODEL_GATEWAY"],
    [{ok:true,data:"private"},"MODEL_GATEWAY"],[{ok:false},"MODEL_GATEWAY"],
    [new Error("private"),"MODEL_GATEWAY"],[Object.assign(new Error("private"),{code:"ETIMEDOUT"}),"MODEL_TIMEOUT"],
    [{ok:false,status:429,code:"credit_balance_exhausted"},"MODEL_BALANCE"],
    [{ok:false,status:429,code:"insufficient_quota"},"MODEL_QUOTA"],
    [{ok:false,status:429,code:"project_spend_limit_exceeded"},"MODEL_USAGE_LIMIT"],
    [{ok:false,status:429,code:"rate_limit_exceeded"},"MODEL_BUSY"]
  ]) {
    let calls=0;
    const records=[];
    await assert.rejects(requestGPT({env,body,onGPTUsage:r=>{records.push(r);throw Error("observer");},
      call:async()=>{calls++;if(result instanceof Error)throw result;return result;}}),{code,noFallback:true});
    assert.equal(calls,1);
    assert.deepEqual(records,[unknown]);
  }
});

test("usage callback exceptions, rejections and missing acknowledgements never affect the response",async()=>{
  for(const onGPTUsage of [undefined,()=>{throw Error("private");},async()=>{throw Error("private");},()=>new Promise(()=>{})]) {
    let calls=0;
    const data=await requestGPT({env,body,onGPTUsage,call:async()=>{calls++;return {ok:true,data:answer};}});
    assert.equal(data,answer);
    assert.equal(calls,1);
  }
});

const event={payload:"fixture",signature:"test-only"};
test("TC3 fixture binds a role-authenticated synchronous call to the fixed Singapore service",async t=>{
  // Independently calculated with the fixed body and 2024-01-01 UTC timestamp.
  t.mock.method(Date,"now",()=>1704067200000);
  const signal=new AbortController().signal, requests=[];
  const result=await invoke(env.OPENAI_SCF_NAME,event,role,signal,async(url,options)=>{
    requests.push({url,options});
    return Response.json({Response:{RequestId:"private",Result:{InvokeResult:0,ErrMsg:"",
      Log:"private",RetMsg:JSON.stringify({ok:true,data:answer})}}});
  });
  assert.deepEqual(result,{ok:true,data:answer});
  assert.equal(requests.length,1);
  const {url,options}=requests[0];
  assert.equal(url,"https://scf.tencentcloudapi.com/");
  assert.equal(options.method,"POST");
  assert.equal(options.redirect,"error");
  assert.equal(options.signal,signal);
  assert.deepEqual(options.headers,{
    "Content-Type":"application/json; charset=utf-8","X-TC-Action":"Invoke","X-TC-Version":"2018-04-16",
    "X-TC-Region":"ap-singapore","X-TC-Timestamp":"1704067200","X-TC-Token":role.TENCENTCLOUD_SESSIONTOKEN,
    Authorization:"TC3-HMAC-SHA256 Credential=fixture-role-id/2024-01-01/scf/tc3_request, "+
      "SignedHeaders=content-type;host;x-tc-action, Signature=55ee7bdec77333590c5bf450f2c494b26e8c000321ebddeb5f092d809dfb4399"
  });
  assert.deepEqual(JSON.parse(options.body),{FunctionName:env.OPENAI_SCF_NAME,Namespace:"default",
    InvocationType:"RequestResponse",ClientContext:JSON.stringify(event),LogType:"None"});
});

test("TC3 requires all temporary role fields and discards raw diagnostics and malformed replies",async()=>{
  let count=0;
  const noNetwork=async()=>{count++;throw Error("private");};
  for(const identity of [undefined,{},...Object.keys(role).map(k=>({...role,[k]:""}))])
    assert.deepEqual(await invoke(env.OPENAI_SCF_NAME,event,identity,undefined,noNetwork),{failure:"noRole"});
  assert.deepEqual(await invoke("other",event,role,undefined,noNetwork),{failure:"noRole"});
  assert.deepEqual(await invoke(env.OPENAI_SCF_NAME,event,role,AbortSignal.abort(),noNetwork),{failure:"call"});
  assert.equal(count,0);
  for(const provide of [noNetwork,async()=>new Response("private"),
    send({Response:{Error:{Code:"private",Message:"private"}}}),
    send({Response:{Result:{InvokeResult:1,ErrMsg:"private"}}}),
    send({Response:{Result:{RetMsg:"private"}}}),send({Response:{Result:{RetMsg:'{"log":"private"}'}}})])
    assert.deepEqual(await invoke(env.OPENAI_SCF_NAME,event,role,undefined,provide),{failure:"call"});
  const denied=send({Response:{Result:{InvokeResult:0,RetMsg:JSON.stringify({...reject,message:"private"})}}});
  assert.deepEqual(await invoke(env.OPENAI_SCF_NAME,event,role,undefined,denied),reject);
});
