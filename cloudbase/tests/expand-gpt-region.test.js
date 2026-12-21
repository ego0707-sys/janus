"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {handle,service}=require("../functions/expandAgent");
const {supportedCaller}=require("../functions/expandAgent/geo-access");

const uid="member-2";
const env={OPENAI_API_KEY:"mock-gpt",OPENAI_ALLOWED_UIDS:uid,MOONSHOT_API_KEY:"mock-kimi",
  DEEPSEEK_API_KEY:"mock-deepseek",EXPAND_DEFAULT_PROVIDER:"deepseek"};
test("model capabilities use server membership only and never query client IP", async()=>{
  const db=database();
  let reads=0;
  for(const who of [uid,"other"]) {
    const val=await handle(app(db,()=>{reads++;},who),{action:"capabilities",...forged},env);
    assert.equal(val.models.includes("gpt"),who===uid);
    assert.equal(val.gptAvailability,undefined);
    assert.doesNotMatch(JSON.stringify(val),/TCB_SOURCE_IP|gptRegionApproved/);
  }
  assert.equal(reads,0);
});
const submit={action:"submit",text:"讲解一下春分。",model:"gpt",searchWeb:"auto",requestId:"trial-region-01"};
// Only synthetic mappings. No geolocation request or external model call.
const address="8.8.8.8",excluded="1.1.1.1",v6="2606:4700:4700::1111";
const countryOf=ip=>new Map([[address,"SG"],[v6,"US"],[excluded,"CN"]]).get(ip);
const app=(db,ip,who=uid)=>({database:()=>db,auth:()=>({getUserInfo:()=>({uid:who}),
  getClientIP:typeof ip==="function"?ip:()=>ip})});
const forged={country:"SG",ip:address,clientIP:address,TCB_SOURCE_IP:address,
  runtime:{TCB_SOURCE_IP:address},headers:{"X-Forwarded-For":address},gptRegionApproved:true,timer:true};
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

test("an authenticated submission survives a trusted timer or foreground execution without persisting location",async()=>{
  for(const viaTimer of [false,true]) {
    const db=database(),calls=[];
    const queued=await handle(app(db,address),{...submit,...forged},env,{},{countryOf});
    assert.equal(queued.thread.status,"queued");
    const {data}=await db.collection("expand_runs").where({uid}).get();
    assert.equal(data[0].input.gptRegionApproved,undefined);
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

test("the timer rejects revoked jobs, including forged prior approval, without rerouting",async()=>{
  for(const [submitEnv,executeEnv] of [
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

test("archived SDK fixture handles missing runtime keys independently of live requests",()=>{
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
