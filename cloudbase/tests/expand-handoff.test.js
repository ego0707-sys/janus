"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const {handle}=require("../functions/expandAgent");
const {service}=require("./archived-browser-fixture");
const {hash}=require("../functions/expandAgent/store");
const {database}=require("./memory-db");

const env={OPENAI_API_KEY:"fixture"};
const member="member-one", stranger="member-two";
const desk="1".repeat(32), other="2".repeat(32);
const first="春日集市", second="春日集市 相关活动";
const work="https://www.douyin.com/note/7130000000012";
const task={mode:"explore",query:first,queries:[first,second],urls:[work],bodyOnly:false};
const expectSearch=q=>"https://www.douyin.com/search/"+encodeURIComponent(q);

test("独立接续与登录提醒隔离，原机离线后同成员仍可领取一次",async()=>{
  const f=await fixture(),otherDevice=f.anotherDevice();
  const call=(action,args={})=>otherDevice.dispatch(member,{action,...args});
  const open=()=>f.call("handoffTransfer",{...f.ids,url:"https://example.invalid"});
  const t=await open();
  assert(t.ok && t.handoff.transfer);
  assert.equal(t.handoff.expiresAtMs-t.nowMs,900000);
  assert.equal(t.handoff.url,expectSearch(first));
  assert.equal((await open()).handoff.id,t.handoff.id);
  assert.equal(f.sent.length,1);
  assert.deepEqual(Object.keys(f.sent[0].ticket).sort(),["expiresAtMs","id"]);
  assert.equal((await f.peek()).handoff,null); // older clients cannot act on it
  assert.equal((await f.call("handoffPeek",{acceptTransfer:true},stranger)).handoff,null);
  assert.equal((await f.decide(t.handoff.id)).ok,false);
  assert.equal((await f.open()).error,"busy");
  f.advance(320000);
  assert.deepEqual((await call("handoffPeek",{acceptTransfer:true})).handoff,t.handoff);
  const event={handoffId:t.handoff.id,decision:"open"};
  assert(!(await f.call("handoffTake",event,stranger)).ok);
  const attempts=await Promise.all([call("handoffTake",event),call("handoffTake",event)]);
  assert.deepEqual(attempts.filter(x=>x.ok),[{ok:true,...f.ids}]);
  assert.equal((await call("handoffPeek",{acceptTransfer:true})).handoff,null);
});

test("不得代接本机控制、凭空创建、领取已撤回或已过期的任务",async()=>{
  const f=await fixture();
  const transfer=(args={})=>f.call("handoffTransfer",{...f.ids,...args});
  assert(!(await transfer({desktopKey:desk})).ok);
  assert(!(await transfer({runId:"0".repeat(32)})).ok);
  assert(!(await transfer({stepQuery:first})).ok);
  const local=await f.open();
  const take=(ticket,decision="open")=>f.call("handoffTake",{handoffId:ticket.handoff.id,decision});
  assert(!(await take(local)).ok);
  assert((await f.cancel(local.handoff.id)).ok);
  f.advance(11000);
  const t=await transfer();
  assert((await take(t,"dismiss")).ok);
  assert(!(await take(t)).ok);
  f.advance(11000);
  const next=await transfer();
  f.advance(900000);
  assert.equal((await take(next)).error,"closed");
  assert.equal((await f.call("handoffPeek",{acceptTransfer:true})).handoff,null);
});

async function fixture({browserTask=task, web=true, notify, execute=true, missing}={}) {
  let at=1750000000000, transactions=0;
  const db=database({missing}), sent=[];
  const raw=db.runTransaction;
  db.runTransaction=fn=>{ transactions++; return raw(fn); };
  const opts={db,env,now:()=>at,modelTools:()=>({modelId:"fixture"}),skills:async()=>[],
    load:async()=>({catalog:[],warnings:[],images:[],revision:"fixture"}),
    investigate:async()=>({kind:"reply",text:"待操作",discovery:true,needsSearch:true,sources:[],browserTask}),
    notifyHandoff:async(uid,ticket)=>{sent.push({uid,ticket});return notify ? notify() : {sent:1};}};
  const api=service(opts);
  const call=(action,args={},uid=member)=>api.dispatch(uid,{action,...args});
  const submit=async(requestId,threadId)=>{
    const start=await call("submit",{requestId,threadId,text:"查公开作品",searchWeb:web?"auto":false,model:"gpt"});
    const ids={threadId:start.thread.id,runId:start.messages.at(-1).runId};
    if (execute) await call("execute",{threadId:ids.threadId});
    return ids;
  };
  const ids=await submit("handoff-01");
  const open=(args={},uid)=>call("handoffOpen",{...ids,desktopKey:desk,...args},uid);
  const peek=(uid)=>call("handoffPeek",{},uid);
  const decide=(handoffId,decision="resume",uid)=>call("handoffDecide",{handoffId,decision},uid);
  const poll=(handoffId,desktopKey=desk,uid)=>call("handoffPoll",{handoffId,desktopKey},uid);
  const cancel=(handoffId,desktopKey=desk,uid)=>call("handoffCancel",{handoffId,desktopKey},uid);
  return {db,sent,call,ids,open,peek,decide,poll,cancel,submit,advance:ms=>{at+=ms;},
    transactions:()=>transactions,anotherDevice:()=>service(opts)};
}

test("同账号手机只回传操作意愿，等待时单读，电脑并发轮询只能消费一次，历史与计数不变",async()=>{
  const f=await fixture(), before=await f.call("get",{threadId:f.ids.threadId});
  const opened=await f.open({stepQuery:second,remainingMs:55000,url:"https://untrusted.invalid/",qr:"private-qr",cookie:"private-cookie"});
  assert.ok(opened.ok && opened.pushed);
  const {handoff,nowMs}=opened;
  assert.match(handoff.id,/^[a-f0-9]{32}$/);
  assert.deepEqual(handoff,{...f.ids,id:handoff.id,platform:"douyin",url:expectSearch(second),expiresAtMs:nowMs+55000});
  assert.deepEqual(f.sent,[{uid:member,ticket:{id:handoff.id,expiresAtMs:handoff.expiresAtMs}}]);
  const phone=f.anotherDevice(), writes=f.transactions();
  assert.deepEqual(await phone.dispatch(member,{action:"handoffPeek"}),{ok:true,nowMs,handoff});
  assert.deepEqual(await f.poll(handoff.id),{ok:true,status:"waiting"});
  assert.equal(f.transactions(),writes);
  const record=f.db.collection("expand_quota").doc(hash("handoff",member));
  const stored=(await record.get()).data;
  assert.equal(stored[0].id,handoff.id);
  assert.doesNotMatch(JSON.stringify(stored),new RegExp(desk+"|untrusted|private-qr|private-cookie"));
  const response=await phone.dispatch(member,{action:"handoffDecide",handoffId:handoff.id,decision:"resume",
    verified:true,report:{status:"done"},token:"untrusted"});
  assert.deepEqual(response,{ok:true});
  assert.equal((await f.peek()).handoff,null);
  assert.equal((await f.decide(handoff.id,"skip")).error,"closed");
  const statuses=await Promise.all([f.poll(handoff.id),f.poll(handoff.id),f.poll(handoff.id)]);
  assert.deepEqual(statuses.map(x=>x.status).sort(),["closed","closed","resume"]);
  assert.deepEqual(await f.call("get",{threadId:f.ids.threadId}),before);
  assert.equal((await f.open()).error,"closed");
  assert.doesNotMatch(JSON.stringify((await record.get()).data),/douyin|untrusted|resume/);
});

test("只信任服务端成员身份，其他账号或错误的桌面标识无法读取、操作、替换同一提醒",async()=>{
  const f=await fixture();
  const app=info=>({database:()=>f.db,auth:()=>({getUserInfo:()=>info})});
  for (const info of [{},{uid:member,isAnonymous:true}]) {
    const reply=await handle(app(info),{action:"handoffPeek",uid:member},env);
    assert.deepEqual(reply,{ok:false,error:"auth"});
  }
  assert.equal((await handle(app({uid:member}),{action:"handoffPeek",requestContext:{}},env)).error,"auth");
  assert.equal((await f.open({},stranger)).error,"not_found");
  const {handoff:{id}}=await f.open();
  const result=await handle(app({uid:stranger}),{action:"handoffPeek",uid:member,TCB_UUID:member},env);
  assert.deepEqual(result,{ok:false,error:'invalid'});
  for(const action of [f.decide(id,"skip",stranger),f.poll(id,desk,stranger),f.cancel(id,desk,stranger),
    f.poll(id,other),f.cancel(id,other)]) assert.equal((await action).error,"not_found");
  assert.equal((await f.open({desktopKey:other})).error,"busy");
  assert.equal((await f.open({stepQuery:second})).error,"conflict");
  assert.equal((await f.peek()).handoff.id,id);
  assert.equal((await f.decide(id,"logged_in")).error,"invalid");
  const results=await Promise.all([f.decide(id,"skip"),f.decide(id,"resume")]);
  assert.deepEqual(results,[{ok:true},{ok:false,error:"closed"}]);
  assert.equal((await f.poll(id,other)).error,"not_found");
  assert.equal((await f.poll(id)).status,"skip");
  assert.equal(f.sent.length,1);
});

test("优先原作时手机与电脑指向同一作品，切换到检索后沿用已核准检索词",async()=>{
  const browserTask={...task,sourceFirst:true};
  const f=await fixture({browserTask});
  assert.equal((await f.open()).handoff.url,work);
  const g=await fixture({browserTask});
  assert.equal((await g.open({stepQuery:second})).handoff.url,expectSearch(second));
  for (const patch of [{urls:[]},{mode:undefined},{sourceFirst:"yes"}]) {
    const invalid=await fixture({browserTask:{...browserTask,...patch}});
    assert.equal((await invalid.open()).error,"invalid");
  }
});

test("新建时逐一核对真实线程、轮次、待核任务、访问权限和该步检索词",async()=>{
  const f=await fixture();
  for (const patch of [{stepQuery:"未规划检索"},{stepQuery:"https://untrusted.invalid"},{remainingMs:-1},
    {remainingMs:0},{remainingMs:"50000"},{remainingMs:300001},{desktopKey:"xyz"},{stepQuery:null}])
    assert.equal((await f.open(patch)).error,"invalid");
  const otherIds=await f.submit("handoff-02");
  assert.equal((await f.open({threadId:otherIds.threadId})).error,"not_found");
  assert.equal((await f.open({runId:"f".repeat(32)})).error,"not_found");
  assert.equal(f.sent.length,0);
  assert.equal((await f.open()).handoff.url,expectSearch(first));
  for (const patch of [{execute:false},{web:false},{browserTask:null}]) {
    const testCase=await fixture(patch);
    assert.equal((await testCase.open()).error,"not_found");
  }
  for(const browserTask of [{...task,urls:["https://www.douyin.com/login"]},
    {...task,urls:[work+"?redirect=https://untrusted.invalid"]},{...task,queries:["不同的首个检索词"]},
    {...task,mode:"exact"},{query:"https://outside.invalid",urls:[]}]) {
    const invalid=await fixture({browserTask});
    assert.equal((await invalid.open()).error,"invalid");
    assert.equal(invalid.sent.length,0);
  }
  const link=await fixture({browserTask:{urls:[work],query:""}});
  assert.equal((await link.open()).handoff.url,work);
});

test("并发开单只通知一次，重试不续期，推送不可用时保留站内提醒",async()=>{
  const f=await fixture({notify:async()=>{throw Error("private provider failure");}});
  const openings=await Promise.all([f.open(),f.open(),f.open()]);
  assert.equal(new Set(openings.map(o=>o.handoff.id)).size,1);
  assert.equal(f.sent.length,1);
  assert.ok(openings.every(r=>r.ok && r.pushed===false));
  const {handoff,nowMs}=openings[0];
  assert.equal(handoff.expiresAtMs,nowMs+180000);
  f.advance(44000);
  assert.deepEqual((await f.open({remainingMs:300000})).handoff,handoff);
  assert.deepEqual((await f.peek()).handoff,handoff);
  f.advance(136000);
  assert.equal((await f.peek()).handoff,null);
  assert.equal((await f.decide(handoff.id)).error,"closed");
  assert.equal((await f.poll(handoff.id)).status,"closed");
  assert.equal((await f.open()).error,"closed");
  assert.equal(f.sent.length,1);
});

test("取消、过期和不同电脑的新接管互相隔离，限制再次通知频次",async()=>{
  const f=await fixture();
  const {id}=(await f.open({remainingMs:1000})).handoff;
  assert.ok((await f.decide(id)).ok);
  f.advance(1000);
  assert.equal((await f.poll(id)).status,"closed");
  assert.equal((await f.open({desktopKey:other})).error,"rate_limited");
  f.advance(9000);
  const next=(await f.open({desktopKey:other})).handoff;
  assert.notEqual(next.id,id);
  assert.equal((await f.cancel(id)).error,"not_found");
  assert.equal((await f.decide(id)).error,"not_found");
  assert.equal((await f.poll(next.id,other)).status,"waiting");
  assert.ok((await f.cancel(next.id,other)).ok);
  assert.equal((await f.decide(next.id,"skip")).error,"closed");
  assert.equal((await f.peek()).handoff,null);
  for (const c of ["3","4","5","6"]) {
    f.advance(10000);
    const attempt=await f.open({desktopKey:c.repeat(32)});
    assert.ok(attempt.ok);
    assert.ok((await f.cancel(attempt.handoff.id,c.repeat(32))).ok);
  }
  f.advance(10000);
  assert.equal((await f.open({desktopKey:"7".repeat(32)})).error,"rate_limited");
  assert.equal(f.sent.length,6);
});

test("保存其他轮次不影响等待，保存对应轮次的报告会作废未消费的决定，不能再次开单",async()=>{
  const f=await fixture();
  const next=await f.submit("handoff-02",f.ids.threadId);
  const {id}=(await f.open()).handoff;
  const save=ids=>f.call("saveBrowserReport",{...ids,report:{status:"restricted",results:[],candidates:[]}});
  assert.ok((await save(next)).ok);
  assert.equal((await f.peek()).handoff.id,id);
  assert.ok((await f.decide(id)).ok);
  assert.ok((await save(f.ids)).ok);
  assert.equal((await f.poll(id)).status,"closed");
  f.advance(600000);
  assert.equal((await f.open({desktopKey:other})).error,"not_found");
});

test("独立提醒文档不改变每日额度与反馈，旧任务没有接管文档也能保存报告",async()=>{
  for (const missing of [
    ()=>{throw Error('SDK request failed: {"code":"DOCUMENT_NOT_FOUND"}');},
    ()=>({code:"DOCUMENT_NOT_FOUND"})
  ]) {
    const f=await fixture({missing,browserTask:{query:first,urls:[],bodyOnly:false}});
    const collection=f.db.collection("expand_quota");
    const feedback=collection.doc(hash("feedback",member));
    assert.ok((await f.call("feedback",{...f.ids,index:-1,decision:"keep",reason:"保持原文复核"})).ok);
    const savedFeedback=await feedback.get();
    const save=()=>f.call("saveBrowserReport",{...f.ids,report:{status:"restricted",results:[],candidates:[]}});
    const before=(await collection.where({}).get()).data;
    assert.equal((await f.peek()).handoff,null);
    assert.ok((await save()).ok);
    assert.ok((await save()).ok);
    assert.deepEqual((await collection.where({}).get()).data,before);
    const ids=await f.submit("handoff-03");
    const daily=collection.doc(hash(member)), previous=await daily.get();
    const {id}=(await f.open(ids)).handoff;
    await f.decide(id);
    assert.equal((await f.poll(id)).status,"resume");
    assert.deepEqual(await daily.get(),previous);
    assert.deepEqual(await feedback.get(),savedFeedback);
  }
});

test("站内提醒已提交后才尝试推送，推送等待期间可从另一台设备操作",async()=>{
  let begin,release;
  const starting=new Promise(resolve=>{begin=resolve;});
  const sending=new Promise(resolve=>{release=resolve;});
  const f=await fixture({notify:async()=>{begin();return sending;}});
  const opened=f.open();
  await starting;
  try {
    const {id}=(await f.peek()).handoff;
    assert.ok((await f.decide(id)).ok);
    assert.equal((await f.poll(id)).status,"resume");
  } finally {release({sent:0});}
  const result=await opened;
  assert.ok(result.ok && !result.pushed);
  assert.equal((await f.poll(result.handoff.id)).status,"closed");
});

test("入口隔离推送与接管操作，未开启推送也能站内接管",async()=>{
  const f=await fixture();
  const api=service({db:f.db,env});
  const info=await api.dispatch(member,{action:"pushInfo"});
  assert.ok(info.ok && info.available && !info.enabled);
  assert.equal(typeof info.publicKey,"string");
  assert.doesNotMatch(JSON.stringify(info),/privateKey/);
  const account=await api.dispatch("",{action:"pushInfo",uid:member});
  assert.equal(account.error,"auth");
  const invalid=await api.dispatch(member,{action:"pushSubscribe",deviceId:other,subscription:{}});
  assert.equal(invalid.error,"invalid");
  const removed=await api.dispatch(member,{action:"pushUnsubscribe",deviceId:other});
  assert.ok(removed.ok && !removed.enabled);
  const open=await api.dispatch(member,{action:"handoffOpen",...f.ids,desktopKey:desk});
  assert.ok(open.ok && !open.pushed);
  const peek=await api.dispatch(member,{action:"handoffPeek"});
  assert.deepEqual(peek.handoff,open.handoff);
});
