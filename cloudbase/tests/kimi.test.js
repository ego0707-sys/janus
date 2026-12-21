"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {capabilities,createModelTools}=require("../functions/expandAgent/models");
const {service}=require("../functions/expandAgent");
const {database}=require("./memory-db");

const env={MOONSHOT_API_KEY:"synthetic-token"};
const base="https://api.moonshot.cn/v1";
const model="kimi-k3.1-pro";
const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAN+kcWQAAAAASUVORK5CYII=";
const prompt={text:"图片里是什么颜色？",web:true,question:true,autoSearch:true,images:[image],clueIds:[]};
const input={text:"请核对相同手法",images:[],clueIds:[],web:true,autoSearch:true};
const plan={needsSearch:false,summary:"按相似手法区分。",focus:"公开作品",criteria:[],exclusions:[],
  queries:[],requireComments:false,requireImages:false,targetPlatforms:[],matches:[]};
const result=value=>({ok:true,json:async()=>value});
const completion=(value,finish_reason="stop",extras={})=>result({
  model:model+"-2026-11-02",choices:[{finish_reason,message:{role:"assistant",reasoning_content:"ignored-thought",
    content:typeof value==="string" ? value:JSON.stringify(value),...extras}}]
});
const output=(content,finish_reason=null)=>({model,choices:[{index:0,delta:{content},finish_reason}]});
function stream(records) {
  const text=records.map(record=>"data: "+(typeof record==="string" ? record:JSON.stringify(record))+"\r\n\r\n").join("");
  const bytes=Buffer.from(": heartbeat\n\n"+text);
  return {ok:true,headers:new Headers({"content-type":"text/event-stream; charset=utf-8"}),
    body:(async function*(){for(let i=0;i<bytes.length;i+=3)yield bytes.subarray(i,i+3);})()};
}
function fixture(responses=[],overrides={}) {
  const calls=[],previews=[];
  async function fetch(url,{body,headers,redirect}) {
    calls.push({url,body:JSON.parse(body),authorization:headers.Authorization,redirect});
    if (!responses.length) throw new Error("unexpected request");
    return responses.shift();
  }
  const tools=createModelTools({model:"kimi",env:{...env,...overrides},fetch,onPreview:value=>previews.push(value)});
  return {tools,calls,previews,fetch};
}
test("Kimi is opt-in, keeps current defaults, uses aliases with restrictive flags and no client secrets",()=>{
  const options=source=>capabilities(source).modelOptions.find(p=>p.id==="kimi");
  assert.equal(options({}),undefined);
  assert.equal(options({...env,KIMI_ENABLED:"0"}),undefined);
  assert.equal(options({KIMI_API_KEY:"test",MOONSHOT_ENABLED:"0"}),undefined);
  const cap=capabilities({...env,DEEPSEEK_API_KEY:"fixture",OPENAI_API_KEY:"fixture",XAI_API_KEY:"fixture"});
  assert.deepEqual(cap.models,["gpt","grok","deepseek","kimi"]);
  assert.doesNotMatch(JSON.stringify(cap),/MOONSHOT|synthetic-token|moonshot.cn/);
  const {revision,...other}=options(env);
  assert.equal(options({KIMI_API_KEY:"secondary"}).revision,revision);
  assert.deepEqual(other,{id:"kimi",label:"Kimi",displayModel:"Kimi K3.1 Pro",model,enabled:true,vision:true,web:true});
  assert.equal(options({...env,KIMI_MODEL:"kimi-k3"}).displayModel,"Kimi K3");
  assert.equal(options({...env,KIMI_MODEL:"kimi-k2.6",MOONSHOT_MODEL:"kimi-k3.1-pro-highspeed"}).model,"kimi-k3.1-pro-highspeed");
  assert.equal(options({...env,KIMI_MODEL:"unknown"}).vision,false);
  assert.notEqual(options({...env,MOONSHOT_VISION:"0"}).revision,revision);
  for(const flag of ["MOONSHOT_WEB","KIMI_WEB","EXPAND_WEB"])assert.equal(options({...env,[flag]:"0"}).web,false);
});
test("Kimi domestic chat understands current images and streams only prose after a strict route",async()=>{
  const {tools,calls,previews}=fixture([
    completion({intent:"answer",queries:[],readLinks:false}),
    stream([{model,choices:[{index:0,delta:{role:"assistant",reasoning_content:"ignored"}}]},
      output("浅"),output("白色"),output("。","stop"),{choices:[],usage:{}}, "[DONE]"])
  ],{KIMI_API_KEY:"secondary"});
  const route=await tools.routeConversation({input:prompt,history:[]});
  const answer=await tools.plan({input:{...prompt,chatRoute:route},history:[]});
  assert.equal(answer.summary,"浅白色。");
  assert.deepEqual(previews,["浅","浅白色","浅白色。"]);
  assert.equal(calls.length,2);
  for (const call of calls) {
    const {body}=call;
    assert.equal(call.url,base+"/chat/completions");
    assert.equal(call.redirect,"error");
    assert.equal(call.authorization,"Bearer synthetic-token");
    assert.equal(body.model,model);
    assert.equal(body.reasoning_effort,"low");
    assert.ok(body.max_tokens>=2048);
    assert.deepEqual(body.messages[1].content[1],{type:"image_url",image_url:{url:image}});
    assert.doesNotMatch(JSON.stringify(body),/reasoning_content|thinking|temperature|top_p|synthetic-token/);
  }
  const {response_format:format}=calls[0].body;
  assert.equal(format.type,"json_schema");
  assert.equal(format.json_schema.strict,true);
  assert.equal(format.json_schema.name,"route_conversation");
  assert.equal(format.json_schema.schema.additionalProperties,false);
  assert.equal(calls[0].body.stream,undefined);
  assert.equal(calls[1].body.stream,true);
  assert.equal(calls[1].body.response_format,undefined);
  assert.equal(tools.modelId,model);
});
test("Kimi plans reveal only direct summaries, not search reasoning or provisional claims",async()=>{
  for (const needsSearch of [true,false]) {
    const record={...plan,needsSearch,queries:needsSearch?["作品"]:[]};
    const data=JSON.stringify(record);
    const {tools,previews,calls}=fixture([stream([output(data.slice(0,30)),output(data.slice(30)),output("","stop"),"[DONE]"])]);
    const response=await tools.plan({input});
    assert.equal(response.needsSearch,needsSearch);
    assert.equal(previews.at(-1),needsSearch?undefined:plan.summary);
    assert.equal(calls[0].body.response_format.json_schema.name,"plan");
    assert.equal(calls[0].body.stream,true);
  }
});
test("Kimi rejects incomplete, refused and malformed streams without accepting partial answers",async()=>{
  for(const data of [
    [output("partial"),"[DONE]"],[output("partial","length"),"[DONE]"],[output("partial","stop")],
    [output("partial"),{error:{message:"untrusted"}}, "[DONE]"],
    [{choices:[{delta:{refusal:"cannot"},finish_reason:"stop"}]},"[DONE]"],
    [{choices:[{delta:{tool_calls:[{}]},finish_reason:"stop"}]},"[DONE]"]
  ]) {
    const {tools,calls}=fixture([stream(data)]);
    await assert.rejects(tools.plan({input:{...prompt,web:false,chatRoute:{intent:"answer"}}}),{code:"MODEL_TRANSPORT"});
    assert.equal(calls.length,1);
  }
  for (const response of [completion(plan,"length"),completion(plan,"stop",{refusal:"private"}),
    completion(plan,"stop",{tool_calls:[{}]}),completion("untrusted")]) {
    const {tools,calls}=fixture([response]);
    await assert.rejects(tools.plan({input}),error=>!/private|untrusted/.test(error.message));
    assert.equal(calls.length,1);
  }
});
test("Kimi Basic search uses only the query and official navigation metadata",async()=>{
  const {tools,calls}=fixture([result({search_results:[
    {url:"https://example.org/one#x",title:"文献",snippet:"公开摘要",text:"uncited body"},
    {url:"https://example.org/one"},{url:"data:text/plain,bad"}
  ]})]);
  assert.equal(tools.imageSearch,undefined);
  assert.equal(tools.deepResearch,undefined);
  const data=await tools.search({query:"公开作品",focus:"private-material",images:[image]});
  assert.deepEqual(data,{status:"ok",results:[{url:"https://example.org/one",title:"文献",source:"example.org",snippet:"公开摘要"}]});
  assert.deepEqual(calls,[{url:base+"/tools/search",authorization:"Bearer synthetic-token",redirect:"error",
    body:{text_query:"公开作品",limit:8,include_content:false,timeout_seconds:20}}]);
  assert.equal((await tools.search({query:"test@example.org"})).status,"restricted");
  assert.equal(calls.length,1);
  for (const [response,status] of [[result({search_results:[]}),"ok"],[result({search_results:[{}]}),"failed"],
    [result({choices:[]}),"failed"],[{ok:false,status:403},"restricted"],[{ok:false,status:503},"failed"]]) {
    const next=await fixture([response]).tools.search({query:"公开作品"});
    assert.equal(next.status,status);
    assert.deepEqual(next.results,[]);
  }
});
test("Kimi web and vision guards prevent dispatch, and older model overrides use guarded JSON mode",async()=>{
  const {tools,calls}=fixture([completion(plan)],{MOONSHOT_WEB:"0",MOONSHOT_VISION:"0",MOONSHOT_MODEL:"kimi-k2.6",EXPAND_STREAM:"0"});
  assert.equal((await tools.search({query:"公开作品"})).status,"restricted");
  await assert.rejects(tools.plan({input:{...input,images:[image]}}),/不支持图片/);
  assert.equal(calls.length,0);
  await tools.plan({input:{...input,web:false}});
  const body=calls[0].body;
  assert.equal(body.response_format.type,"json_object");
  assert.match(body.messages[0].content,/JSON Schema/);
  assert.equal(body.reasoning_effort,undefined);
  assert.equal(body.stream,undefined);
  await assert.rejects(fixture().tools.plan({input:{...input,images:["https://example.org/new.png"]}}),/已读取的图片/);
});

test("Kimi chat, public lookup, saved labels and history survive a new worker, without sharing prior images",async()=>{
  const url="https://example.org/museum",quote="周四上午九点开馆";
  const {fetch,calls}=fixture([
    completion({intent:"answer",queries:[],readLinks:false}),completion("白色。"),
    completion({intent:"lookup",queries:["博物馆 开馆时间"],readLinks:false}),
    result({search_results:[{url,title:"博物馆公告",snippet:"时间表"}]}),
    completion({text:quote+"。",citations:[{ref:1,quote}]})
  ]);
  const db=database(),examined=[];
  function dispatch(event) {
    const api=service({db,env:{KIMI_API_KEY:"synthetic-token"},knowledge:{disabled:true},
      modelTools:options=>createModelTools({...options,fetch}),
      inspector:()=>async({url})=>{
        examined.push(url);
        return {status:"ok",url,title:"博物馆公告",text:"参观提示，"+quote+"。"};
      },
      load:async()=>{throw new Error("unexpected catalog request");},skills:async()=>[]});
    return api.dispatch("synthetic-reader",event);
  }
  const request={action:"submit",searchWeb:"auto",model:"kimi",requestId:"chat-original",text:prompt.text,images:[image]};
  const start=await dispatch(request);
  assert.equal(start.ok,true);
  const threadId=start.thread.id;
  const answer=await dispatch({action:"execute",threadId});
  assert.equal(answer.messages.at(-1).text,"白色。");
  await dispatch({...request,requestId:"chat-followup",text:"帮我查一下这家博物馆周四几点开馆？",threadId,images:[]});
  const response=await dispatch({action:"execute",threadId});
  const history=await dispatch({action:"get",threadId});
  assert.deepEqual(history.messages,response.messages);
  const last=history.messages.at(-1);
  assert.equal(last.text,quote+"。");
  assert.equal(last.question,true);
  assert.equal(last.searchUsed,true);
  assert.equal(last.model,model+"-2026-11-02");
  assert.equal(last.displayModel,"Kimi K3.1 Pro");
  assert.equal(last.requestedModel,"kimi");
  assert.equal(last.citations[0].url,url);
  assert.deepEqual(examined,[url]);
  assert.equal(calls.length,5);
  assert.equal(calls[3].url,base+"/tools/search");
  assert.doesNotMatch(JSON.stringify(calls.slice(2)),/data:image|ignored-thought/);
  assert.doesNotMatch(JSON.stringify(history),/synthetic-token|ignored-thought|data:image/);
});

test("A changed Kimi deployment cannot silently reroute queued work to another provider",async()=>{
  const db=database();
  const settings={...env,DEEPSEEK_API_KEY:"synthetic-alternate"};
  const {fetch,calls}=fixture([]);
  const dispatch=event=>service({db,env:settings,knowledge:{disabled:true},modelTools:options=>createModelTools({...options,fetch})})
    .dispatch("synthetic-reader",event);
  const start=await dispatch({action:"submit",requestId:"check-model",model:"kimi",text:"你好",searchWeb:"auto"});
  settings.KIMI_ENABLED="0";
  const response=await dispatch({action:"execute",threadId:start.thread.id});
  assert.match(response.messages.at(-1).text,/所选模型已停用/);
  assert.equal(calls.length,0);
});

test("Kimi assessments keep the original image and page distinct and reject invented links",async()=>{
  const url="https://example.org/works/1",evidence="河边书会",commentEvidence="我们下周再来";
  const finding={url,evidence,commentEvidence,relation:"same_method",isOriginal:true,originalUrl:"",
    eventKey:"书会",imageMatch:true,reason:"作品和留言都可读",catalogIds:[],title:"书会邀请"};
  const {tools,calls}=fixture([completion({findings:[finding,{...finding,url:"https://invented.example"}],queries:[]}),
    completion({findings:[finding],queries:[]})]);
  const args={input:{...input,images:[image]},requireImages:true,pages:[{url,text:evidence,comments:commentEvidence}]};
  const missing=await tools.assess(args);
  assert.deepEqual(missing.findings,[{...finding,imageMatch:false}]);
  const visual=await tools.assess({...args,pages:[{...args.pages[0],image}]});
  assert.deepEqual(visual.findings,[finding]);
  assert.equal(calls[0].body.messages[1].content.length,2);
  assert.equal(calls[1].body.messages[1].content.length,3);
  const schema=calls[1].body.response_format.json_schema;
  assert.equal(schema.name,"assess");
  assert.equal(schema.schema.properties.findings.items.properties.commentEvidence.type,"string");
  assert.equal(calls[1].body.stream,undefined);
});

// Advance simulated wall time while reading complete SSE frames, with no sleep
// or network access. A stale timer also aborts the in-flight fetch signal.
const prose={...prompt,images:[],web:false,text:"请写一篇说明文",chatRoute:{intent:"answer"}};
function timed(t,frames,{config={},remaining=205000,signal,reply}={}) {
  const calls=[],previews=[];
  function advance(ms,request) {
    t.mock.timers.tick(ms);
    if (request.signal.aborted) throw new Error("cancelled");
  }
  const tools=createModelTools({model:"kimi",env:{...env,...config},deadlineMs:Date.now()+remaining,signal,
    onPreview:value=>previews.push(value),fetch:async(_,req)=>{
      calls.push(req);
      if (!JSON.parse(req.body).stream) {
        advance(frames[0][0],req);
        return completion(reply||"完成。");
      }
      const body=(async function*() {
        for(const [ms,frame] of frames) {
          advance(ms,req);
          if(typeof frame==="function"){frame();continue;}
          const payload=typeof frame==="string"?frame:"data: "+JSON.stringify(frame);
          yield Buffer.from(payload+"\n\n");
        }
      })();
      return {ok:true,body,headers:new Headers({"content-type":"text/event-stream"})};
    }});
  return {tools,calls,previews};
}
const thinking={choices:[{index:0,delta:{reasoning_content:"not-for-preview"}}]};
const finish=[0,"data: [DONE]"];
test("Kimi direct answers keep streaming past 35s on actual progress only",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const {tools,calls,previews}=timed(t,[[30000,thinking],[30000,output("开头。")],[30000,output("结尾。","stop")],finish]);
  assert.equal((await tools.plan({input:prose})).summary,"开头。结尾。");
  assert.deepEqual(previews,["开头。","开头。结尾。"]);
  assert.equal(calls.length,1);
  t.mock.timers.tick(120001);
  assert.equal(calls[0].signal.aborted,false);
});
test("Kimi first content, idle, absolute, run deadline and cancellation limits cannot be renewed by heartbeats",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const cancel=new AbortController();
  const role={choices:[{delta:{role:"assistant"}}]};
  for(const [steps,options] of [
    [[[20000,": heartbeat"],[12500,role],[3000,output("迟到","stop")]]],
    [[[30000,thinking],[10000,output("前半段")],[30000,": heartbeat"],[5000,output("迟到","stop")]]],
    [[[30000,thinking],[30000,thinking],[30000,thinking],[30000,output("超总时长","stop")]]],
    [[[20000,thinking],[10001,output("迟到","stop")]],{remaining:30000}],
    [[[500,thinking],[1001,output("超配置","stop")]],{config:{EXPAND_MODEL_TIMEOUT_MS:"1000"}}],
    [[[5,thinking],[10,()=>cancel.abort()],[1,output("已取消","stop")]],{signal:cancel.signal}]
  ]) {
    const {tools,calls}=timed(t,[...steps,finish],options);
    await assert.rejects(tools.plan({input:prose}),{code:"MODEL_TIMEOUT"});
    assert.equal(calls.length,1);
    assert.equal(calls[0].signal.aborted,true);
  }
  const expired=timed(t,[],{remaining:0});
  await assert.rejects(expired.tools.plan({input:prose}),{code:"MODEL_TIMEOUT"});
  assert.equal(expired.calls.length,0);
});
test("Kimi nonstream direct answers allow 120s by default, without extending configured or routing limits",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const config={EXPAND_STREAM:"0"};
  const plain=timed(t,[[50000]],{config});
  assert.equal((await plain.tools.plan({input:prose})).summary,"完成。");
  const short=timed(t,[[9000]],{config:{...config,EXPAND_MODEL_TIMEOUT_MS:"8500"}});
  await assert.rejects(short.tools.plan({input:prose}),{code:"MODEL_TIMEOUT"});
  const over=timed(t,[[120001]],{config});
  await assert.rejects(over.tools.plan({input:prose}),{code:"MODEL_TIMEOUT"});
  const route=timed(t,[[12001]],{reply:{intent:"answer",queries:[],readLinks:false}});
  await assert.rejects(route.tools.routeConversation({input:{...prose,web:true}}),{code:"MODEL_TIMEOUT"});
  const planning=timed(t,[[25000,thinking],[13000,output(JSON.stringify(plan),"stop")],finish]);
  await assert.rejects(planning.tools.plan({input}),{code:"MODEL_TIMEOUT"});
});
