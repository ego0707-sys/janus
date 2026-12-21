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

test("only a configured GPT member sees a diagnostic, with an ISO code only for an identified unsupported region",async()=>{
  const config={...env,OPENAI_API_KEY:undefined,OPENAI_ENABLED:"1",OPENAI_SCF_NAME:"janusGptService"+"a".repeat(12),
    OPENAI_SCF_HMAC:"b".repeat(64),OPENAI_TRIAL_MICRO_USD:"900000"};
  const db=database();
  const check=(ip,ctx,lookup=countryOf,settings=config,who=uid)=>
    handle(app(db,ip,who),{...cap,...forged},settings,{TCB_SOURCE_IP:ctx},{countryOf:lookup});
  const unknown={model:"gpt-6.3-astra",reason:"region_unknown"};
  const unsupported=region=>({...unknown,reason:"region_unsupported",region});
  for(const [ip,ctx,lookup,expected] of [
    [undefined,undefined,undefined,unknown],[address,excluded,undefined,unknown],
    [address,undefined,()=>"XX",unknown],[address,undefined,()=>"ZZ",unknown],
    [address,undefined,()=>undefined,unknown],[address,undefined,()=>{throw Error(address);},unknown],
    [address,undefined,()=>({country:"SG"}),unknown],[[address],undefined,undefined,unknown],
    [address,undefined,()=>"EU",unknown],[address,undefined,()=>"CN,SG",unknown],
    [address+","+excluded,undefined,undefined,unknown],[excluded,undefined,undefined,unsupported("CN")],
    [address,undefined,()=>"HK",unsupported("HK")],[address,undefined,()=>"mo",unsupported("MO")]
  ]) {
    const result=await check(ip,ctx,lookup);
    hidden(result);
    assert.deepEqual(result.gptAvailability,expected);
    const data=JSON.stringify(result);
    assert.ok(!data.includes(address) && !data.includes(excluded));
    assert.doesNotMatch(data,/"SG"|TCB_SOURCE_IP|janusGptService|bbbbbbbb/);
  }
  const supported=await check(address);
  assert.equal(supported.gptAvailability,undefined);
  assert.deepEqual(supported.models,["deepseek","gpt","kimi"]);
  for(const settings of [{...config,OPENAI_ENABLED:"0"},{...config,OPENAI_ALLOWED_UIDS:"other"},
    {...config,OPENAI_SCF_HMAC:undefined},{...config,OPENAI_TRIAL_MICRO_USD:"0"},
    {...env,OPENAI_API_KEY:undefined},{...env,EXPAND_GPT_REGION_GATE:"invalid"}]){
    let lookups=0;
    const result=await check(excluded,undefined,()=>{lookups++;return "CN";},settings);
    hidden(result);
    assert.equal(result.gptAvailability,undefined);
    assert.equal(lookups,0);
  }
  assert.equal((await check(excluded,undefined,countryOf,config,"other")).gptAvailability,undefined);
  assert.equal((await check(excluded,undefined,countryOf,{...env,EXPAND_GPT_REGION_GATE:"0"})).gptAvailability,undefined);
});

test("trusted invocation and process source values must agree, and getClientIP is read before yielding",async()=>{
  const db=database(),settings={...env,TCB_SOURCE_IP:address};
  const result=await handle(app(db,""),cap,settings,{},{countryOf});
  assert.ok(result.models.includes("gpt"));
  for(const ip of [excluded,"127.0.0.1",[address]]) {
    const blocked=await handle(app(db,ip),cap,settings,{},{countryOf});
    hidden(blocked);
    assert.equal(blocked.gptAvailability.reason,"region_unknown");
  }
  let source=address;
  const sdk={getClientIP:()=>source,getUserInfo:async()=>{await Promise.resolve();source=excluded;return {uid};}};
  const snapshot=await handle({auth:()=>sdk,database:()=>db},cap,env,{},{countryOf});
  assert.ok(snapshot.models.includes("gpt"));
  const blocked=await handle({auth:()=>sdk,database:()=>db},cap,env,{},{countryOf});
  assert.equal(blocked.gptAvailability.reason,"region_unsupported");
  const denied=await handle(app(db,""),{...submit,...forged},{...env,TCB_SOURCE_IP:excluded},{},{countryOf});
  assert.equal(denied.error,"unavailable");
  assert.equal(denied.gptAvailability,undefined);
});

test("installed CloudBase SDK can omit a runtime source key; the function still compares the trusted raw field",()=>{
  const {execFileSync}=require("node:child_process");
  const {join}=require("node:path");
  // No credentials, network activity or real caller data. Exit before SDK timers start.
  const probe=[
    'const sdk=require("@cloudbase/node-sdk"), {callerAddress}=require("./geo-access");',
    'const app=sdk.init({env:"fixture"}),auth=app.auth();',
    'const parse=o=>sdk.getCloudbaseContext({environment:JSON.stringify(o)});',
    'const empty=parse({TCB_CONTEXT_KEYS:["TCB_SOURCE_IP"]});',
    'const current=parse({TCB_SOURCE_IP:"1.1.1.1"});',
    'const result=[typeof auth.getClientIP()==="string",!auth.getClientIP(),!empty.TCB_SOURCE_IP,',
    'callerAddress(empty,auth,process.env)==="8.8.8.8",current.TCB_SOURCE_IP==="1.1.1.1",',
    'callerAddress(current,auth,process.env)===undefined];',
    'process.stdout.write(JSON.stringify(result),()=>process.exit(0));'
  ].join("\n");
  const output=execFileSync(process.execPath,["-e",probe],{cwd:join(__dirname,"../functions/expandAgent"),encoding:"utf8",timeout:8000,
    env:{TCB_ENV:"fixture",TCB_CONTEXT_KEYS:"TCB_ENV",SCF_NAMESPACE:"fixture",TCB_SOURCE_IP:address}});
  assert.deepEqual(JSON.parse(output),[true,true,true,true,true,true]);
});
