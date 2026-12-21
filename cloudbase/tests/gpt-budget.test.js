"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {reserveGPT}=require("../functions/expandAgent/gpt-budget");
const {createModelTools}=require("../functions/expandAgent/models");
const {hash,read}=require("../functions/expandAgent/store");

const input={type:"input_text",text:"private-message"};
const body={model:"gpt-6.3-astra",input:[{role:"user",content:[input]}],
  instructions:"server-only",store:false,stream:false,max_output_tokens:4096};
const web={...body,tools:[{type:"web_search"}],max_tool_calls:1};
const env={OPENAI_TRIAL_MICRO_USD:"900000"};
const denied={provider:"gpt",code:"MODEL_QUOTA",status:429,noFallback:true};
const ledger=db=>db.collection("expand_quota").doc(hash("gpt-trial","v1"));
const state=db=>read(ledger(db));
const usage=(i,o,details={})=>({status:"completed",output:[{type:"message"}],
  usage:{input_tokens:i,output_tokens:o,input_tokens_details:details,total_tokens:i+o}});

test("trial rejects invalid budgets, unsafe payloads and a broken transaction before any spend",async()=>{
  const db=database();
  for(const limit of [undefined,"","NaN","0","-5","0.01","1e9","999999999999999999","100"])
    await assert.rejects(reserveGPT(db,body,{OPENAI_TRIAL_MICRO_USD:limit}),denied);
  for(const request of [{...body,max_output_tokens:4097},{...body,max_output_tokens:0},{...body,stream:true},
    {...web,max_tool_calls:2},{...web,tools:[{type:"image_generation"}]},{...body,model:"unsupported"}])
    await assert.rejects(reserveGPT(db,request,env),denied);
  assert.equal(await state(db),null);
  await assert.rejects(reserveGPT({runTransaction:async()=>{throw Error("private-message");}},body,env),denied);
  for(const response of [undefined,{}, {code:"DATABASE_BUSY",data:null}]) {
    let writes=0;
    const broken={runTransaction:fn=>fn({collection:()=>({doc:()=>({
      get:async()=>response,set:async()=>{writes++;}
    })})})};
    await assert.rejects(reserveGPT(broken,body,env),denied);
    assert.equal(writes,0);
  }
  await ledger(db).set({usedMicroUsd:-1,pending:[]});
  await assert.rejects(reserveGPT(db,body,env),denied);
});

test("the PG missing-document error is the only exceptional empty-ledger response",async()=>{
  const db=database({missing:()=>{throw Object.assign(new Error("missing"),{code:"DOCUMENT_NOT_FOUND"});}});
  const settle=await reserveGPT(db,body,env);
  await settle(usage(2000,30));
  assert.deepEqual(await state(db),{usedMicroUsd:2000*10+30*40,pending:[]});
});

test("concurrent reservations share a cumulative cap and settling twice cannot refund twice",async()=>{
  const db=database();
  await db.collection("expand_quota").doc("ordinary-quota").set({count:7});
  const trial={OPENAI_TRIAL_MICRO_USD:"200000"};
  const requests=await Promise.allSettled(Array.from({length:5},()=>reserveGPT(db,body,trial)));
  const approved=requests.filter(x=>x.status==="fulfilled");
  assert.equal(approved.length,1);
  assert.equal(requests.filter(x=>x.reason?.code==="MODEL_QUOTA").length,4);
  const held=await state(db);
  assert.ok(held.usedMicroUsd>4096*40);
  assert.equal(held.pending.length,1);
  assert.doesNotMatch(JSON.stringify(held),/server-only|private-message|gpt-6|member|uid/);
  const settle=approved[0].value;
  await Promise.all([settle(usage(100,20)),settle(usage(1,1))]);
  assert.deepEqual(await state(db),{usedMicroUsd:1600,pending:[]});
  const next=await reserveGPT(db,body,trial);
  await next(usage(200,10));
  assert.equal((await state(db)).usedMicroUsd,3600);
  assert.deepEqual(await read(db.collection("expand_quota").doc("ordinary-quota")),{count:7});
});

test("cache reads and writes replace regular input, web tools bill once, and an overrun blocks new work",async()=>{
  const db=database(),settle=await reserveGPT(db,web,env);
  const result=usage(3000,60,{cached_tokens:1001,cache_write_tokens:999});
  result.output.push({type:"web_search_call",status:"completed"});
  result.usage.num_server_side_tools_used=1;
  result.usage.output_tokens_details={reasoning_tokens:20};
  await settle(result);
  const first=8000+401+9990+60*40+10000;
  assert.equal((await state(db)).usedMicroUsd,first);
  const extended=await reserveGPT(db,body,env);
  await extended(usage(272001,200,{cached_tokens:1000,cache_write_tokens:100}));
  assert.equal((await state(db)).usedMicroUsd,first+270901*16+800+100*20+200*60);
  await assert.rejects(reserveGPT(db,body,env),denied);
});

test("high-detail image costs use a patch allowance instead of charging the raw data URL as text",async()=>{
  const estimate=async payload=>{
    const db=database();
    await reserveGPT(db,payload,env);
    return (await state(db)).usedMicroUsd;
  };
  const ordinary=await estimate(body);
  const photo=n=>({...body,input:[{role:"user",content:[input,{type:"input_image",detail:"high",
    image_url:"data:image/png;base64,"+"A".repeat(n)}]}]});
  const large=await estimate(photo(1000000));
  assert.equal(large,await estimate(photo(5000)));
  assert.ok(large-ordinary>=30000 && large-ordinary<32000);
  assert.ok((await estimate(web))>ordinary+10000);
  await assert.rejects(estimate({...body,instructions:"示".repeat(100000)}),denied);
});

test("absent or corrupt usage, failed settlement and ambiguous model outcomes retain the reservation",async()=>{
  for(const result of [null,{status:"completed",output:[]},{...usage(80,10),status:"incomplete"},
    usage(10,1,{cached_tokens:12}),usage(-1,2),usage(45,NaN),usage(45,0)]) {
    const db=database(),settle=await reserveGPT(db,body,env),before=await state(db);
    await settle(result);
    await settle(usage(10,1));
    assert.deepEqual(await state(db),before);
  }
  const db=database(),settle=await reserveGPT(db,body,env),before=await state(db);
  db.runTransaction=async()=>{throw Error("settlement interrupted");};
  await settle(usage(20,1));
  assert.deepEqual(await state(db),before);
});

test("real GPT route, composition and hosted search requests debit a single ledger through the private worker",async()=>{
  const db=database(),tasks=[];
  const config={...env,EXPAND_GPT_REGION_GATE:"1",OPENAI_ENABLED:"1",OPENAI_SCF_HMAC:"1".repeat(64),
    OPENAI_SCF_NAME:"janusGptService"+"2".repeat(12)};
  const tools=createModelTools({db,env:config,model:"gpt",fetch:async()=>assert.fail("no external HTTP"),
    invokeGPT:async(_,event)=>{
      const {body}=JSON.parse(event.payload);
      const task=body.text?.format?.name || body.tools?.[0]?.type;
      tasks.push(task);
      assert.equal(body.stream,false);
      assert.ok(body.max_output_tokens<=4096);
      const data=usage(100,30);
      if(task==="web_search") {
        assert.equal(body.max_tool_calls,1);
        data.output=[{type:"web_search_call",status:"completed",action:{sources:[]}}];
      } else {
        const reply=task==="route_conversation"?{intent:"answer",queries:[],readLinks:false}:{text:"新展开放。"};
        data.output[0].content=[{type:"output_text",text:JSON.stringify(reply)}];
      }
      return {ok:true,data};
    }});
  const message={text:"写一句展览短讯",web:true,images:[],autoSearch:true,clueIds:[],question:true};
  const chatRoute=await tools.routeConversation({input:message});
  assert.equal((await tools.plan({input:{...message,chatRoute}})).summary,"新展开放。");
  assert.equal((await tools.search({query:"新展公开时间"})).status,"ok");
  assert.deepEqual(tasks,["route_conversation","compose_reply","web_search"]);
  assert.deepEqual(await state(db),{usedMicroUsd:3*(100*8+30*40)+10000,pending:[]});
});
