"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createModelTools,openAIErrorMessage}=require("../functions/expandAgent/models");
const {investigate}=require("../functions/expandAgent/investigate");

const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAN+kcWQAAAAASUVORK5CYII=";
const question={text:"怎么写展览通知？",images:[],clueIds:[],autoSearch:true,web:true,question:true,chatRoute:{intent:"answer"}};
const input={text:"查找同类作品",images:[],clueIds:[],autoSearch:true,web:true};
const page={status:"ok",url:"https://news.example.org/show",title:"展览公告",text:"城北新展本周开放。"};
const plan={needsSearch:false,summary:"已有题材",focus:"作品",criteria:[],exclusions:[],queries:[],requireComments:false,requireImages:false,targetPlatforms:[],matches:[]};
const route={intent:"answer",queries:[],readLinks:false};
const completed=obj=>({model:"mock-gpt-snapshot",status:"completed",output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(obj)}]}]});
const json=(data,status=200)=>({ok:status===200,status,json:async()=>data});
const rejected=(status,code)=>json({error:{code,message:"sensitive diagnostic",type:"invalid_request_error"}},status);
const sse=body=>({ok:true,status:200,headers:{get:()=>"text/event-stream; charset=utf-8"},body});
const packet=event=>Buffer.from("data: "+JSON.stringify(event)+"\n\n");

function setup(respond,{env,...options}={}) {
  const calls=[];
  const tools=createModelTools({model:"gpt",env:{OPENAI_API_KEY:"mock-key",...env},...options,
    fetch:async(url,opts)=>{
      const body=JSON.parse(opts.body);
      calls.push({url,redirect:opts.redirect,body});
      return respond(body,opts.signal);
    }});
  return {tools,calls};
}

function strictSchema(schema,depth=0) {
  assert.ok(depth<=10);
  if (schema.type==="object") {
    assert.equal(schema.additionalProperties,false);
    assert.deepEqual([...schema.required].sort(),Object.keys(schema.properties).sort());
    Object.values(schema.properties).forEach(c=>strictSchema(c,depth+1));
  } else if(schema.type==="array") strictSchema(schema.items,depth+1);
}

test("GPT uses one Responses model for vision, strict nested formats and bounded hosted search",async()=>{
  const replies={route_conversation:route,compose_reply:{text:"欢迎参观。"},plan,
    assess:{findings:[],queries:[],leads:[]},answer_question:{text:page.text,citations:[{ref:1,quote:page.text}]}};
  const {tools,calls}=setup(body=>body.tools ?
    json({status:"completed",output:[{type:"web_search_call",status:"completed",action:{sources:[{type:"url",url:page.url,title:page.title}]}}]}) :
    json(completed(replies[body.text.format.name])));
  assert.equal((await tools.routeConversation({input:{...question,images:[image]}})).intent,"answer");
  assert.equal((await tools.plan({input:question})).summary,"欢迎参观。");
  await tools.plan({input:{...input,discovery:true}});
  await tools.assess({input:{...input,discovery:true},pages:[page]});
  assert.deepEqual((await tools.answerQuestion({input:question,pages:[page]})).refs,[1]);
  assert.equal((await tools.search({query:"展览公告"})).results[0].url,page.url);
  assert.equal(calls.length,6);
  for(const {url,body,redirect} of calls) {
    assert.equal(url,"https://api.openai.com/v1/responses");
    assert.equal(redirect,"error");
    assert.equal(body.model,"gpt-6.3-astra");
    assert.equal(body.store,false);
    assert.equal(body.reasoning.effort,"low");
    if(body.tools) continue;
    assert.equal(body.text.format.strict,true);
    assert.equal(body.text.format.type,"json_schema");
    strictSchema(body.text.format.schema);
  }
  const first=calls[0].body,last=calls.at(-1).body;
  assert.equal(first.max_output_tokens,2048);
  assert.deepEqual(first.input[0].content[1],{type:"input_image",image_url:image,detail:"high"});
  assert.deepEqual(last.tools,[{type:"web_search"}]);
  assert.equal(last.max_tool_calls,2);
  assert.deepEqual(last.include,["web_search_call.action.sources"]);
});

test("GPT maps documented API errors safely and stops further requests on persistent failures",async()=>{
  for(const [status,code,expected] of [
    [401,"invalid_api_key","AUTH"],[403,"insufficient_permissions","PERMISSION"],
    [403,"unsupported_country_region_territory","REGION"],[404,"model_not_found","UNAVAILABLE"],
    [429,"insufficient_quota","QUOTA"],[429,"credit_balance_exhausted","QUOTA"],
    [429,"project_spend_limit_exceeded","QUOTA"],[429,"rate_limit_exceeded","BUSY"],
    [400,"invalid_request_error","PARAMETERS"]]) {
    const {tools,calls}=setup(()=>rejected(status,code));
    await assert.rejects(tools.routeConversation({input:question}),e=>{
      assert.equal(e.code,"MODEL_"+expected);
      assert.equal(e.noFallback,true);
      assert.equal(openAIErrorMessage(e),e.message);
      assert.doesNotMatch(e.stack+JSON.stringify(e),/sensitive diagnostic|mock-key/);
      return true;
    });
    if(status!==400) {
      const next=await tools.search({query:"展览公告"});
      assert.equal(next.code,"MODEL_"+expected);
      assert.equal(next.status,expected==="BUSY"?"failed":"restricted");
      assert.equal(calls.length,1);
    }
  }
  const {tools}=setup(()=>rejected(403,"unsupported_country_region_territory"),{model:"grok",env:{XAI_API_KEY:"mock-x"}});
  await assert.rejects(tools.routeConversation({input:question}),e=>!openAIErrorMessage(e)&&e.code==="MODEL_HTTP");
  assert.equal(openAIErrorMessage({code:"MODEL_REGION"}),"");
});

test("GPT incomplete, blocked or failed responses never become a partial answer or a format retry",async()=>{
  const failed={status:"incomplete",incomplete_details:{reason:"max_output_tokens"},output:completed({text:"partial"}).output};
  for(const [response,code] of [
    [json(failed),"MODEL_OUTPUT_LIMIT"],
    [sse([packet({type:"response.incomplete",response:failed})]),"MODEL_OUTPUT_LIMIT"],
    [sse([packet({type:"response.failed",response:{error:{code:"insufficient_quota",message:"sensitive diagnostic"}}})]),"MODEL_QUOTA"],
    [sse([packet({type:"response.refusal.delta",delta:"sensitive diagnostic"})]),"MODEL_REFUSAL"]]) {
    const {tools,calls}=setup(()=>response);
    await assert.rejects(tools.plan({input:question}),e=>e.code===code&&!e.message.includes("sensitive"));
    assert.equal(calls.length,1);
  }
});

test("GPT route tolerates short reasoning while honoring configured and remaining time",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  for(const [delay,images,limit,env,ok] of [
    [18000,[],50000,{},true],[31000,[image],50000,{},true],[26000,[],50000,{},false],
    [15000,[],50000,{EXPAND_MODEL_TIMEOUT_MS:"12000"},false],[6000,[image],5000,{},false]]) {
    const {tools,calls}=setup(()=>{t.mock.timers.tick(delay);return json(completed(route));},{env,deadlineMs:Date.now()+limit});
    const result=tools.routeConversation({input:{...question,images}});
    if(ok) assert.equal((await result).intent,"answer");
    else await assert.rejects(result,{code:"MODEL_TIMEOUT"});
    assert.equal(calls.length,1);
  }
});

test("GPT streaming refreshes only on visible deltas within a bounded stage and keeps citations private",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  for(const [task,delay,packets,deadline,ok] of [
    ["compose",24000,2,205000,true],["answer",24000,2,205000,true],["plan",24000,2,205000,true],
    ["compose",20000,0,205000,false],["answer",24000,3,205000,false],["plan",23000,2,90000,false]]) {
    const previews=[];
    const result=task==="plan"?plan:task==="answer"?{text:page.text,citations:[{ref:1,quote:page.text}]}:{text:"邀请大家参观。"};
    const {tools,calls}=setup(()=>sse((async function*(){
      for(let i=0;i<(packets||1);i++) {
        t.mock.timers.tick(delay);
        yield packet(packets?{type:"response.output_text.delta",delta:JSON.stringify(result).slice(i,i+1)}:
          {type:"response.in_progress"});
      }
      t.mock.timers.tick(delay);
      yield packet({type:"response.completed",response:completed(result)});
    })()),{deadlineMs:Date.now()+deadline,onPreview:x=>previews.push(x)});
    const request=task==="answer"?tools.answerQuestion({input:question,pages:[page]}):tools.plan({input:task==="plan"?input:question});
    if(ok) assert.ok(await request);
    else await assert.rejects(request,{code:"MODEL_TIMEOUT"});
    assert.equal(calls.length,1);
    assert.equal(calls[0].body.stream,true);
    assert.deepEqual(previews,[]);
  }
});

test("GPT web failures reach the chat unchanged, without fabricating evidence or silently switching providers",async()=>{
  const {tools,calls}=setup(()=>rejected(429,"insufficient_quota"));
  const result=await investigate({input:{...question,chatRoute:{intent:"lookup",queries:["展览公告","展览时间"]}},tools});
  assert.match(result.text,/OpenAI.*额度/);
  assert.doesNotMatch(result.text,/sensitive diagnostic/);
  assert.equal(result.citations?.length||0,0);
  assert.ok(calls.length<=2);
});

test("GPT service persists only sanitized errors on routing, normal reply and citation stages",async()=>{
  const {database}=require("./memory-db");
  const {service}=require("../functions/expandAgent");
  for(const [stage,pattern,n] of [["route",/地区/,1],["compose",/型号/,2],["answer",/项目权限/,3]]) {
    let requests=0;
    const env={OPENAI_API_KEY:"mock-key",DEEPSEEK_API_KEY:"mock-other-key"};
    const api=service({db:database(),env,knowledge:{disabled:true},skills:async()=>[],
      load:async()=>assert.fail("No catalog lookup is needed"),
      inspector:()=>async()=>page,
      modelTools:opts=>createModelTools({...opts,fetch:async(url,options)=>{
        assert.equal(url,"https://api.openai.com/v1/responses");
        requests++;
        const name=JSON.parse(options.body).text?.format?.name;
        if(stage==="route") return json({error:{message:"Country, region, or territory not supported"}},403);
        if(name==="route_conversation") return json(completed(stage==="compose"?route:
          {intent:"lookup",queries:["展览公告"],readLinks:false}));
        if(name==="compose_reply") return rejected(404,"model_not_found");
        if(name==="answer_question") return rejected(403,"insufficient_permissions");
        return json({status:"completed",output:[{type:"web_search_call",status:"completed",
          action:{sources:[{type:"url",url:page.url,title:page.title}]}}]});
      }})});
    const send=event=>api.dispatch("owner",event);
    const submitted=await send({action:"submit",requestId:"api-routing-"+stage,model:"gpt",
      text:"城北新展是否开放？",searchWeb:"auto"});
    assert.ok(submitted.ok,submitted.error);
    const threadId=submitted.thread.id;
    const saved=await send({action:"execute",threadId});
    const restored=await send({action:"get",threadId});
    assert.equal(requests,n);
    assert.deepEqual(saved.messages,restored.messages);
    const answer=restored.messages.at(-1);
    assert.equal(answer.kind,"error");
    assert.match(answer.text,pattern);
    assert.doesNotMatch(JSON.stringify(saved),/diagnostic|mock-key|Country, region|mock-other/);
  }
});
