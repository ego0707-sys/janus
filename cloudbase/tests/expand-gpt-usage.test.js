"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {createModelTools}=require("../functions/expandAgent/models");
const {hash}=require("../functions/expandAgent/store");
const {handler}=require("../functions/gptSingapore");

const owner="owner";
const submit={action:"submit",requestId:"question_001",model:"gpt",text:"写一句展览短讯",searchWeb:"auto"};
const env={OPENAI_ENABLED:"1",OPENAI_SCF_HMAC:"1".repeat(64),OPENAI_SCF_NAME:"janusGptService"+"a".repeat(12)};
const runtime={TENCENTCLOUD_REGION:"ap-singapore",OPENAI_API_KEY:"mock-key",OPENAI_SCF_HMAC:env.OPENAI_SCF_HMAC};
const usage={input_tokens:100,output_tokens:30,total_tokens:130};
const total={calls:2,measured:2,inputTokens:200,outputTokens:60,cachedTokens:0,webSearches:0,estimatedMicroUsd:4000};
async function observed(db,threadId,seq=1) {
  const {data}=await db.collection("expand_runs").where({threadId,seq}).get();
  assert.equal(data.length,1);
  assert.equal(data[0].reply.gptUsage,undefined);
  return data[0].gptUsage;
}
const calls=[];
function setup(db,legacy,failSecond=false) {
  const send=async (_,request)=>{
    const body=JSON.parse(request.body);
    calls.push(body);
    const route=body.text.format.name==="route_conversation";
    if (!route && failSecond) return Response.json({error:{code:"credit_balance_exhausted",message:"secret"}},{status:429});
    const text=JSON.stringify(route ? {intent:"answer",queries:[],readLinks:false} : {text:"周末展览开幕。"});
    return Response.json({usage,model:body.model,status:"completed",output:[
      {type:"message",role:"assistant",content:[{type:"output_text",text}]}
    ]});
  };
  const gateway=handler(runtime,send);
  return service({db,env:{...env,...legacy},knowledge:{disabled:true},
    modelTools:opts=>createModelTools({...opts,fetch:async()=>assert.fail("unexpected call"),
      invokeGPT:(_,event)=>gateway(event)})});
}

test("completed runs persist only per-turn usage and never read or change the legacy trial ledger",async()=>{
  calls.length=0;
  const db=database(), ledger=db.collection("expand_quota").doc(hash("gpt-trial","v1"));
  await ledger.set({usedMicroUsd:900000,pending:[{id:"legacy",amount:20000}]});
  const original=await ledger.get();
  const api=setup(db,{OPENAI_TRIAL_MICRO_USD:"1"});
  const queued=await api.dispatch(owner,{...submit,gptUsage:{...total,calls:99}});
  const threadId=queued.thread.id;
  const result=await api.dispatch(owner,{action:"execute",threadId});
  assert.equal(result.thread.status,"done");
  assert.deepEqual(await observed(db,threadId),total);
  assert.doesNotMatch(JSON.stringify(result),/gptUsage|estimatedMicroUsd/);
  assert.equal(result.messages[0].gptUsage,undefined);
  assert.equal(calls.length,2);
  const restored=setup(db);
  const query={action:"get",threadId};
  assert.doesNotMatch(JSON.stringify(await restored.dispatch(owner,query)),/gptUsage|estimatedMicroUsd/);
  assert.equal((await restored.dispatch("other",query)).ok,false);
  await restored.dispatch(owner,{action:"execute",threadId});
  assert.equal(calls.length,2);
  await restored.dispatch(owner,{...submit,requestId:"question_002",text:"再精简一点",threadId});
  await restored.tick();
  const next=await restored.dispatch(owner,query);
  assert.equal(next.thread.status,"done");
  assert.deepEqual(await observed(db,threadId),total);
  assert.doesNotMatch(JSON.stringify(next),/gptUsage|estimatedMicroUsd/);
  assert.equal((await observed(db,threadId,2)).calls,calls.length-2);
  assert.doesNotMatch(JSON.stringify(calls),/estimatedMicroUsd|gptUsage|usedMicroUsd/);
  assert.deepEqual(await ledger.get(),original);
});

test("an upstream rejection retains the billed first step and is never retried on history restore",async()=>{
  calls.length=0;
  const db=database(), api=setup(db,{},true);
  const queued=await api.dispatch(owner,submit);
  const threadId=queued.thread.id;
  const result=await api.dispatch(owner,{action:"execute",threadId});
  const reply=result.messages.at(-1);
  assert.match(reply.text,/余额已耗尽/);
  assert.doesNotMatch(reply.text,/secret/);
  assert.equal(reply.gptUsage,undefined);
  assert.deepEqual(await observed(db,threadId),{...total,measured:1,inputTokens:100,outputTokens:30,estimatedMicroUsd:2000});
  assert.deepEqual((await api.dispatch(owner,{action:"get",threadId})).messages.at(-1).gptUsage,reply.gptUsage);
  assert.equal(calls.length,2);
});
