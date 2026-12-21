"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {handle,service}=require("../functions/expandAgent");
const {supportedCaller}=require("../functions/expandAgent/geo-access");

const uid="member-2";
const env={OPENAI_API_KEY:"mock-gpt",OPENAI_ALLOWED_UIDS:uid,MOONSHOT_API_KEY:"mock-kimi",
  DEEPSEEK_API_KEY:"mock-deepseek",EXPAND_DEFAULT_PROVIDER:"deepseek",EXPAND_GPT_REGION_GATE:"1"};
const cap={action:"capabilities"};
const submit={action:"submit",text:"讲解一下春分。",model:"gpt",searchWeb:"auto",requestId:"trial-region-01"};
// Only synthetic mappings. No geolocation request or external model call.
const address="8.8.8.8",excluded="1.1.1.1",v6="2606:4700:4700::1111";
const countryOf=ip=>new Map([[address,"SG"],[v6,"US"],[excluded,"CN"]]).get(ip);
const app=(db,ip,who=uid)=>({database:()=>db,auth:()=>({getUserInfo:()=>({uid:who}),
  getClientIP:typeof ip==="function"?ip:()=>ip})});
const forged={country:"SG",ip:address,clientIP:address,TCB_SOURCE_IP:address,
  runtime:{TCB_SOURCE_IP:address},headers:{"X-Forwarded-For":address},gptRegionApproved:true,timer:true};
function hidden(result) {
  assert.deepEqual(result.models,["deepseek","kimi"]);
  assert.ok(!result.modelOptions.some(m=>m.id==="gpt"));
}
function worker(db,ip,calls,settings=env) {
  return service({db,env:settings,countryOf,getClientIP:()=>ip,knowledge:{disabled:true},skills:async()=>[],
    load:async()=>({catalog:[],images:[],warnings:[]}),modelTools:({model})=>({
      modelId:"fixture-"+model,routeConversation:async()=>({intent:"answer"}),
      answerQuestion:async()=>assert.fail("no web lookup"),
      plan:async({input})=>{
        calls.push({model,input});
        return {question:true,summary:"春分时昼夜接近等长。",queries:[],needsSearch:false,matches:[]};
      }
    })});
}
test("GPT membership and supported country are cumulative, only invocation context and auth supply an IP",async()=>{
  const db=database();
  const check=(ip,ctx,who=uid,settings=env)=>handle(app(db,ip,who),{...cap,...forged},settings,
    ctx===undefined?{}:{TCB_SOURCE_IP:ctx},{countryOf});
  for(const [ip,ctx] of [[address,undefined],["",address],[address,"::ffff:8.8.8.8"],
    [undefined,"0:0:0:0:0:ffff:0808:0808"],[v6,"2606:4700:4700:0:0:0:0:1111"]]) {
    const result=await check(ip,ctx);
    assert.deepEqual(result.models,["deepseek","gpt","kimi"]);
    assert.ok(result.modelOptions.find(p=>p.id==="gpt")?.enabled);
    assert.ok(!JSON.stringify(result).includes(address));
  }
  for(const [ip,ctx] of [[undefined,undefined],[address,excluded],[v6,address],[excluded,undefined],
    ["8.8.4.4",undefined],[()=>{throw Error("lookup failed");},undefined],[address,"not-an-ip"]]) {
    hidden(await check(ip,ctx));
  }
  hidden(await check(address,undefined,"other"));
  hidden(await check(address,undefined,uid,{...env,OPENAI_ALLOWED_UIDS:""}));
  hidden(await check(address,undefined,uid,{...env,OPENAI_ENABLED:"0"}));
  hidden(await check(address,undefined,uid,{...env,EXPAND_GPT_REGION_GATE:"invalid"}));
  assert.equal((await check(address,undefined,uid,{...env,EXPAND_ALLOWED_UIDS:"other"})).error,"auth");
});

test("malformed, local, reserved and unknown addresses fail closed, with no lookup for nonpublic input",()=>{
  for(const ip of ["",null,42,"8.8.8.8, 1.1.1.1","8.8.8.8:443","127.0.0.1","::ffff:127.0.0.1",
    "100.100.100.100","169.254.169.254","10.0.0.2","192.0.2.1","192.168.1.2","172.16.1.1",
    "198.18.0.1","224.0.0.1","::1","::","fe80::1","2001:db8::2","fd00::1",v6+"%local"]) {
    let lookups=0;
    assert.equal(supportedCaller(()=>ip,()=>{lookups++;return "SG"}),false);
    assert.equal(lookups,0);
  }
  for(const code of ["CN","HK","MO","UA","ZZ","SG,US",undefined,{country:"SG"}])
    assert.equal(supportedCaller(()=>address,()=>code),false);
  assert.equal(supportedCaller(()=>address,()=>{throw Error(address);}),false);
});

test("a copied model revision, forged IP and timer flag cannot queue GPT or affect another provider",async()=>{
  const db=database(),calls=[];
  const options=await handle(app(db,address),cap,env,{},{countryOf});
  const modelRevision=options.modelOptions.find(m=>m.id==="gpt").revision;
  for(const trial of [{},{modelRevision}]) {
    const result=await handle(app(db,excluded),{...submit,...forged,...trial},env,{},{countryOf});
    assert.ok(["model_changed","unavailable"].includes(result.error));
  }
  const api=worker(db,undefined,calls);
  assert.deepEqual((await api.dispatch(uid,{action:"list"})).threads,[]);
  const job=await api.dispatch(uid,{...submit,model:"deepseek"});
  const done=await api.dispatch(uid,{action:"execute",threadId:job.thread.id});
  assert.equal(done.thread.status,"done");
  assert.deepEqual(calls.map(c=>c.model),["deepseek"]);
});

test("foreground execution rechecks location; timer and membership cannot be supplied in a client event",async()=>{
  for(const ip of [undefined,excluded]) {
    const db=database(),calls=[];
    const queued=await worker(db,address,calls).dispatch(uid,submit);
    const result=await worker(db,ip,calls).dispatch(uid,{action:"execute",threadId:queued.thread.id,...forged});
    assert.equal(result.thread.status,"failed");
    assert.match(result.messages.at(-1).text,/未转交/);
    assert.deepEqual(calls,[]);
  }
});

test("a supported submission survives a trusted timer or foreground execution without persisting location",async()=>{
  for(const viaTimer of [false,true]) {
    const db=database(),calls=[];
    const queued=await handle(app(db,address),{...submit,...forged},env,{},{countryOf});
    assert.equal(queued.thread.status,"queued");
    const {data}=await db.collection("expand_runs").where({uid}).get();
    assert.equal(data[0].input.gptRegionApproved,true);
    assert.ok(!JSON.stringify(data).includes(address));
    assert.ok(!JSON.stringify(data).includes('"SG"'));
    const api=worker(db,viaTimer?undefined:v6,calls);
    const threadId=queued.thread.id;
    if(viaTimer) await api.tick();
    else await api.dispatch(uid,{action:"execute",threadId});
    await api.tick();
    const reopened=await api.dispatch(uid,{action:"get",threadId});
    assert.equal(reopened.thread.status,"done");
    assert.equal(reopened.messages.at(-1).text,"春分时昼夜接近等长。");
    assert.deepEqual(calls.map(x=>x.model),["gpt"]);
    const visible=JSON.stringify([queued,reopened,calls]);
    assert.doesNotMatch(visible,/gptRegionApproved|TCB_SOURCE_IP/);
    assert.ok(!visible.includes(address) && !visible.includes(v6));
  }
});

test("the timer rejects legacy or revoked jobs, including forged prior approval, without rerouting",async()=>{
  for(const [submitEnv,executeEnv] of [[{...env,EXPAND_GPT_REGION_GATE:"0"},env],
    [env,{...env,OPENAI_ALLOWED_UIDS:"other"}],[env,{...env,OPENAI_ENABLED:"0"}],
    [env,{...env,OPENAI_MODEL:"another-model"}]]) {
    const db=database(),calls=[];
    const queued=await worker(db,address,calls,submitEnv).dispatch(uid,{...submit,...forged});
    assert.equal(queued.thread.status,"queued");
    const api=worker(db,undefined,calls,executeEnv);
    await api.tick();
    const saved=await api.dispatch(uid,{action:"get",threadId:queued.thread.id});
    assert.equal(saved.thread.status,"failed");
    assert.deepEqual(calls,[]);
  }
});
