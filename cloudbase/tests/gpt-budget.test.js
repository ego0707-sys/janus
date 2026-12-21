"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {gptUsage}=require("../functions/expandAgent/gpt-budget");
const {createModelTools}=require("../functions/expandAgent/models");

const unknown={calls:1,measured:0,inputTokens:0,outputTokens:0,cachedTokens:0,webSearches:0,estimatedMicroUsd:0};
const reply=(i,o,details)=>({status:"completed",output:[{type:"message"}],
  usage:{input_tokens:i,output_tokens:o,input_tokens_details:details,total_tokens:i+o}});

test("each GPT observation exposes only additive counts and an estimate, never text, identity or image bytes",()=>{
  const data=reply(100,30);
  data.output[0].content=[{type:"output_text",text:"private"}];
  data.usage.metadata={owner:"private"};
  data.usage.output_tokens_details={reasoning_tokens:5};
  data.input="data:image/png;base64,private";
  assert.deepEqual(gptUsage(data),{calls:1,measured:1,inputTokens:100,outputTokens:30,
    cachedTokens:0,webSearches:0,estimatedMicroUsd:100*8+30*40});
});

test("cache reads and writes replace regular input, search usage and output are not double-counted",()=>{
  const data=reply(3000,60,{cached_tokens:1001,cache_write_tokens:999});
  data.output.push({type:"web_search_call",status:"completed",action:{sources:[{},{}]}});
  data.usage.num_server_side_tools_used=1;
  const estimate=8000+401+9990+60*40+10000;
  assert.deepEqual(gptUsage(data),{calls:1,measured:1,inputTokens:3000,outputTokens:60,
    cachedTokens:1001,webSearches:1,estimatedMicroUsd:estimate});
  delete data.usage.num_server_side_tools_used;
  assert.equal(gptUsage(data).webSearches,1);
  data.output=[];
  data.usage.num_server_side_tools_used=1;
  assert.equal(gptUsage(data).estimatedMicroUsd,estimate);
});

test("estimates retain cache-write fallback and long context rates at the original thresholds",()=>{
  assert.equal(gptUsage(reply(1023,30)).estimatedMicroUsd,1023*8+30*40);
  assert.equal(gptUsage(reply(1024,30)).estimatedMicroUsd,1024*10+30*40);
  assert.equal(gptUsage(reply(272000,200,{cached_tokens:1000,cache_write_tokens:100})).estimatedMicroUsd,
    270900*8+400+100*10+200*40);
  assert.equal(gptUsage(reply(272001,200,{cached_tokens:1000,cache_write_tokens:100})).estimatedMicroUsd,
    270901*16+800+100*20+200*60);
});

test("measurement follows reported usage even when output is truncated or empty",()=>{
  const partial={...reply(100,30),status:"incomplete",incomplete_details:{reason:"max_output_tokens"}};
  assert.deepEqual(gptUsage(partial),gptUsage(reply(100,30)));
  assert.deepEqual(gptUsage(reply(100,0)),{...unknown,measured:1,inputTokens:100,estimatedMicroUsd:800});
  const noTotal=reply(100,1);
  delete noTotal.usage.total_tokens;
  assert.equal(gptUsage(noTotal).measured,1);
});

test("missing, inconsistent, negative and overflowing counts yield an unmeasured call, never a fabricated cost",()=>{
  for(const data of [undefined,{},null,{usage:{}},{usage:{input_tokens:100}},
      {usage:{output_tokens:1}},reply(0,0),reply("22",5),reply(100,-1),reply(1.5,12),
      reply(10,1,{cached_tokens:11}),reply(10,1,{cached_tokens:6,cache_write_tokens:5}),
      reply(-1,2),reply(45,NaN),reply(Number.MAX_SAFE_INTEGER,1),
      {usage:{input_tokens:10,output_tokens:1,total_tokens:10}},
      {usage:{input_tokens:10,output_tokens:1,num_server_side_tools_used:-1}},
      {get usage(){throw Error("bad report");}}])
    assert.deepEqual(gptUsage(data),unknown);
});

test("route, composition and hosted search report individually with no accounting storage or shared budget",async()=>{
  const tasks=[],observations=[];
  const env={OPENAI_ENABLED:"1",OPENAI_SCF_HMAC:"1".repeat(64),OPENAI_SCF_NAME:"janusGptService"+"2".repeat(12)};
  const tools=createModelTools({env,model:"gpt",fetch:async()=>assert.fail("no external HTTP"),
    onGPTUsage:row=>observations.push(row),
    invokeGPT:async(_,event)=>{
      const {body}=JSON.parse(event.payload);
      const task=body.text?.format?.name || body.tools?.[0]?.type;
      tasks.push(task);
      assert.equal(body.stream,false);
      assert.ok(body.max_output_tokens<=4096);
      const data=reply(100,30);
      if(task==="web_search") {
        assert.equal(body.max_tool_calls,1);
        data.output=[{type:"web_search_call",status:"completed",action:{sources:[]}}];
      } else {
        const response=task==="route_conversation"?{intent:"answer",queries:[],readLinks:false}:{text:"新展开放。"};
        data.output[0].content=[{type:"output_text",text:JSON.stringify(response)}];
      }
      return {ok:true,data};
    }});
  const message={text:"写一句展览短讯",web:true,images:[],autoSearch:true,clueIds:[],question:true};
  const chatRoute=await tools.routeConversation({input:message});
  assert.equal((await tools.plan({input:{...message,chatRoute}})).summary,"新展开放。");
  assert.equal((await tools.search({query:"新展公开时间"})).status,"ok");
  assert.deepEqual(tasks,["route_conversation","compose_reply","web_search"]);
  const regular={...unknown,measured:1,inputTokens:100,outputTokens:30,estimatedMicroUsd:2000};
  assert.deepEqual(observations,[regular,regular,{...regular,webSearches:1,estimatedMicroUsd:12000}]);
});
