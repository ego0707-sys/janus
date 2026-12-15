"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter,once } = require("node:events");
const { createReader,createServer,ORIGIN,safePage } = require("../browser/server");
const { browserTask,cleanReport } = require("../functions/expandAgent/browser");
const {service} = require("../functions/expandAgent");
const {database}=require("./memory-db");
const url="https://www.douyin.com/video/1234567890123456789";
const task={query:"人民大会堂前起舞",urls:[url],bodyOnly:false};
const identity={threadId:"a".repeat(32),runId:"b".repeat(32),clientId:"c".repeat(32)};
const report={status:"done",reason:"只核对可见内容",results:[{url,title:"标题",text:"作品文案",time:"昨日",
  comments:[{text:"一条可见回复",time:"今天"}]}],candidates:[]};
const pause=()=>new Promise(resolve=>setImmediate(resolve));

test("the helper uses one isolated session and the same page on takeover, with no background scan", async t=>{
  let opened=0, reads=0, closed=0;
  const page=Object.assign(new EventEmitter(),{url:()=>url});
  const reader=createReader({
    async open(){opened++;return {page,close:async()=>{closed++;}};},
    async read(p,args){
      reads++;assert.equal(p,page);
      if(!args.resume) return {status:"login",reason:"需要登录",results:[],candidates:[]};
      return report;
    }
  });
  t.after(()=>reader.close());
  const post=action=>reader.request(action,{...task,...identity});
  assert.equal((await post("start")).status,"running");
  await pause();
  assert.equal((await post("start")).status,"login");
  assert.equal((await post("status")).status,"login");
  assert.equal((await reader.request("resume",{...identity,clientId:"e".repeat(32)})).error,"not_found");
  assert.equal((await reader.request("start",{...task,...identity,runId:"f".repeat(32)})).error,"busy");
  assert.deepEqual([opened,reads,closed],[1,1,0]);
  await Promise.all([post("resume"),post("resume")]);await pause();
  assert.deepEqual(await post("status"),{ok:true,...report});
  assert.deepEqual([opened,reads,closed],[1,2,1]);
  await post("cancel");
  assert.equal((await post("status")).error,"not_found");
});
test("manual handoff after empty loading page pauses, expires and cannot be replayed",async t=>{
  let closed=0;
  const reader=createReader({ttl:50,open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{closed++;}}),
    read:async()=>({status:"restricted",handoff:true,results:[],candidates:[]})});
  t.after(()=>reader.close());
  await reader.request("start",{...identity,...task});await pause();
  const waiting=await reader.request("status",identity);
  assert.equal(waiting.status,"login");
  assert.doesNotMatch(waiting.reason,/需要登录/);
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(closed,1);
  assert.equal((await reader.request("resume",identity)).error,"not_found");
});
test("cancel while Chrome is opening also destroys late sessions",async()=>{
  let done,closed=0;
  const reader=createReader({open:()=>new Promise(resolve=>{done=resolve;})});
  await reader.request("start",{...identity,...task});
  await reader.request("cancel",identity);
  done({close:async()=>{closed++;}});await pause();
  assert.equal(closed,1);
});
test("a second loading page ends the handoff and never requests action in a closed window",async()=>{
  let closed=0;
  const reader=createReader({open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{closed++;}}),
    read:async()=>({status:"restricted",handoff:true,reason:"请等待页面加载",results:[],candidates:[]})});
  await reader.request("start",{...identity,...task});await pause();
  await reader.request("resume",identity);await pause();
  const end=await reader.request("status",identity);
  assert.equal(closed,1);
  assert.equal(end.status,"restricted");
  assert.match(end.reason,/窗口已关闭/);
  assert.doesNotMatch(end.reason,/请等待/);
  await reader.close();
});
test("loopback helper checks path, origin, host, MIME and task shape before any reading",async t=>{
  const reader=createReader({open:async()=>{throw Error("unexpected");}});
  const server=createServer(reader,0);
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{server.close();return reader.close();});
  const root="http://127.0.0.1:"+server.address().port;
  const send=(origin,method="POST",type="application/json")=>fetch(root+"/janus/start",{method,headers:{Origin:origin,"Content-Type":type}});
  assert.equal((await send(ORIGIN+".invalid")).status,403);
  assert.equal((await send(ORIGIN,"OPTIONS")).status,204);
  assert.equal((await send(ORIGIN,"POST","text/plain")).status,415);
  for(const v of ["http://www.douyin.com/video/12345678901","https://www.douyin.com.evil.com/video/12345678901",
      "https://a@www.douyin.com/video/12345678901","https://www.douyin.com/user/12345678901","http://127.0.0.1/"]) {
    assert.equal(safePage(v),false);
    assert.equal((await reader.request("start",{...identity,...task,urls:[v]})).error,"invalid");
  }
  assert.equal((await reader.request("start",{...identity,...task,query:"我的手机13800000000"})).error,"invalid");
  assert.equal(safePage(url),true);
});
test("the offline, platform, body-only and rejected URL boundaries all apply to browser tasks",()=>{
  const input={text:"只看正文",web:true,autoSearch:true,discovery:true};
  const data={input,site:"douyin.com",checks:[{stage:"inspect",query:url+"?from=post"},{stage:"search",query:"site:douyin.com 场景"}],rejected:()=>true};
  assert.deepEqual(browserTask(data),{query:"场景",urls:[],bodyOnly:true});
  assert.equal(browserTask({...data,site:"x.com"}),undefined);
  assert.equal(browserTask({...data,input:{...input,web:false}}),undefined);
  assert.equal(browserTask({...data,input:{...input,text:"不用浏览器"}}),undefined);
  assert.equal(cleanReport(report,true),undefined);
  assert.equal(cleanReport({...report,reason:"cookie=bad"}),undefined);
  assert.equal(cleanReport({...report,candidates:[{url:url+"?secret=1"}]}),undefined);
});
test("only owner can explicitly save one report; restoration keeps original verification and billing untouched",async()=>{
  const db=database();
  const api=service({db,env:{DEEPSEEK_API_KEY:"fixture",EXPAND_DAILY_LIMIT:"1"},load:async()=>({images:[],catalog:[],warnings:[]}),
    investigate:async()=>({needsSearch:true,discovery:true,web:true,text:"待核对",sources:[],stats:{verified:0},browserTask:task})});
  const ask=(event,uid="a")=>api.dispatch(uid,event);
  const queued=await ask({action:"submit",model:"deepseek",text:"查抖音",searchWeb:"auto",requestId:"manual-519"});
  const threadId=queued.thread.id,runId=queued.messages[0].runId;
  const save={action:"saveBrowserReport",threadId,runId,report};
  assert.equal((await ask(save)).error,"invalid");
  await ask({action:"execute",threadId});
  assert.equal((await ask(save,"b")).error,"not_found");
  assert.equal((await ask({...save,threadId:"f".repeat(32)})).error,"not_found");
  const saved=await ask({...save,report:{...report,cookie:"private",verified:true,stats:{verified:7}}});
  assert.equal(saved.ok,true);
  assert.deepEqual(await ask(save),saved);
  assert.equal((await ask({...save,report:{...report,reason:"改动"}})).error,"conflict");
  const message=(await ask({action:"get",threadId})).messages.at(-1);
  assert.deepEqual(message.browserReport,saved.report);
  assert.equal(message.stats.verified,0);
  assert.equal(message.sources.length,0);
  assert.doesNotMatch(JSON.stringify(message),/private|cookie/);
});
