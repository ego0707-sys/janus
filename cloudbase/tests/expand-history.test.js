"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {handle}=require("../functions/expandAgent");
const {service}=require("./archived-browser-fixture");
const {hash,read} = require("../functions/expandAgent/store");
const {database} = require("./memory-db");

const uid = "member-history", other = "another-member";
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const env = {OPENAI_API_KEY:"fixture",EXPAND_DAILY_LIMIT:"300"};
const question = {text:"查春日集市公开作品",searchWeb:"auto",model:"gpt"};
const task = {mode:"exact",query:"春日集市",urls:[]};
const vote = {index:-1,decision:"keep",reason:"互动值得参考"};
const report = {status:"restricted",results:[],candidates:[]};
const desk = "1".repeat(32);

function fixture({gate, evidence=false}={}) {
  const db = database();
  const options = {db,env,now:()=>1750000000000,modelTools:()=>({modelId:"fixture"}),skills:async()=>[],
    load:async()=>({catalog:[],warnings:[],images:[],revision:"fixture"}),
    investigate:async()=>{
      if (gate) await gate();
      return {text:"有待核查",needsSearch:true,browserTask:task,
        sources:evidence ? [{title:"现场照片",url:"https://post.example/1",evidenceImage:png}] : []};
    },
    notifyHandoff:async()=>({sent:0})};
  const api = service(options);
  const call = (action,args={},owner=uid)=>api.dispatch(owner,{action,...args});
  const ref = (table,id)=>db.collection("expand_"+table).doc(id);
  const rows = async (table,filter={})=>(await db.collection("expand_"+table).where(filter).get()).data;
  async function submit(requestId,threadId,owner=uid,extra={}) {
    const start=await call("submit",{...question,threadId,requestId,...extra},owner);
    assert.ok(start.ok,start.error);
    return {threadId:start.thread.id,runId:start.messages.at(-1).runId};
  }
  async function run(...args) {
    const ids=await submit(...args);
    assert.equal((await call("execute",ids,args[2])).thread.status,"done");
    return ids;
  }
  return {db,call,ref,rows,submit,run,restart:()=>service(options)};
}

test("标题只由本人在服务端修改，运行期间可改，后续消息与分页不重置标题",async()=>{
  let enter,release;
  const ready = new Promise(resolve=>{enter=resolve;});
  const wait = new Promise(resolve=>{release=resolve;});
  const f=fixture({gate:async()=>{enter(); await wait;}});
  const ids=await f.submit("history-0001");
  const original=(await f.call("list")).threads[0];
  const rename = (title,args={})=>f.call("renameThread",{...ids,title,...args});
  assert.equal((await f.call("renameThread",{...ids,uid,title:"我的"},other)).error,"not_found");
  for (const title of [true,null,{},"  ","标题\n另一行","字".repeat(61),"a\u0000b"])
    assert.equal((await rename(title)).error,"invalid");
  assert.equal((await f.call("deleteThread",ids)).error,"busy");
  const pending=f.call("execute",ids);
  await ready;
  try {
    assert.equal((await f.call("deleteThread",ids)).error,"busy");
    const title = "🌿".repeat(60);
    const changed = await rename("  "+title+"  ",{expectedTitle:original.title,expectedUpdatedAtMs:original.updatedAtMs});
    assert.equal(changed.thread.title,title);
    assert.equal(changed.thread.status,"running");
    assert.equal(changed.thread.updatedAtMs,original.updatedAtMs);
    assert.equal((await rename("旧页面",{expectedTitle:original.title})).error,"conflict");
  } finally { release(); }
  const done=await pending;
  assert.equal(done.thread.title,"🌿".repeat(60));
  assert.equal(done.thread.status,"done");
  const stale={expectedUpdatedAtMs:done.thread.updatedAtMs,expectedTitle:done.thread.title};
  assert.equal((await f.call("deleteThread",{...ids,...stale,expectedTitle:original.title})).error,"conflict");
  assert.equal((await f.call("deleteThread",{...ids,expectedUpdatedAtMs:"wrong"})).error,"invalid");
  await f.run("history-0002",ids.threadId);
  assert.equal((await f.call("deleteThread",{...ids,...stale})).error,"conflict");
  const reopened=await f.call("get",ids);
  assert.equal(reopened.thread.title,"🌿".repeat(60));
  assert.equal(reopened.messages.length,4);
  assert.deepEqual(reopened.messages[0].text,question.text);
});

test("完整删除本人旧轮次、上传、证据、浏览器报告、个人反馈与手机等待，保留其余记录和用量",async()=>{
  const f=fixture({evidence:true});
  const first=await f.run("history-0001",undefined,uid,{images:[png]});
  const saved=await f.call("saveBrowserReport",{...first,report});
  assert.ok(saved.ok);
  const next=await f.run("history-0002",first.threadId,uid,{images:[png]});
  const keep=await f.run("history-0003");
  const foreign=await f.run("history-0001",undefined,other,{images:[png]});
  const notebook=f.ref("quota",hash("feedback",uid)), quota=f.ref("quota",hash(uid));
  const team=f.db.collection("experience_skills").doc("published");
  await team.set({status:"published",name:"团队经验"});
  const before=await read(quota);
  for (const ids of [first,next,keep]) assert.ok((await f.call("feedback",{...ids,...vote})).ok);
  const entries=(await read(notebook)).entries;
  delete entries.find(e=>e.runId===first.runId).threadId; // existing notebook, before threadId was recorded
  await notebook.update({entries});
  const open=await f.call("handoffOpen",{...next,desktopKey:desk});
  assert.ok(open.ok);
  const app={auth:()=>({getUserInfo:()=>({uid:other})}),database:()=>f.db};
  const event={action:"deleteThread",...first,uid};
  assert.equal((await handle(app,event,env)).error,"not_found");
  assert.equal((await f.call("get",first)).messages.length,4);
  assert.equal((await f.call("handoffPeek")).handoff.id,open.handoff.id);
  for (const ids of [first,next]) for (const evidence of [true,false])
    assert.deepEqual((await f.call("attachments",{...ids,evidence})).images,[png]);
  const {thread}=await f.call("get",first);
  const del={...first,expectedTitle:thread.title,expectedUpdatedAtMs:thread.updatedAtMs};
  const expected={ok:true,threadId:first.threadId,deleted:true};
  assert.deepEqual(await Promise.all([f.call("deleteThread",del),f.call("deleteThread",del)]),[expected,expected]);
  assert.deepEqual(await f.call("deleteThread",del),expected);
  assert.equal((await f.call("deleteThread",del,other)).error,"not_found");
  assert.equal((await f.call("deleteThread",{threadId:"a".repeat(32)})).error,"not_found");
  assert.equal((await f.call("handoffPeek")).handoff,null);
  assert.equal((await f.call("handoffPoll",{desktopKey:desk,handoffId:open.handoff.id})).status,"closed");
  assert.doesNotMatch(JSON.stringify(await read(f.ref("quota",hash("handoff",uid)))),/春日|douyin|threadId|runId/);
  assert.deepEqual(await read(quota),before);
  assert.deepEqual((await read(notebook)).entries.map(e=>e.runId),[keep.runId]);
  assert.equal((await read(team)).name,"团队经验");
  assert.equal(await read(f.ref("threads",first.threadId)),null);
  for (const ids of [first,next]) {
    assert.equal(await read(f.ref("runs",ids.runId)),null);
    for (const id of [ids.runId,hash("evidence",ids.runId)]) assert.deepEqual(await f.rows("assets",{runId:id}),[]);
    for (const [action,extra] of [["get"],["execute"],["renameThread",{title:"复活"}],["feedback",vote],
      ["saveBrowserReport",{report}],["attachments"],["attachments",{evidence:true}]])
      assert.equal((await f.call(action,{...ids,...extra})).error,"not_found");
  }
  assert.equal((await f.call("submit",{...question,requestId:"history-0001",images:[png]})).error,"not_found");
  assert.equal((await f.call("submit",{...question,...first,requestId:"history-0004"})).error,"not_found");
  assert.equal((await f.call("get",keep)).messages.length,2);
  assert.deepEqual((await f.call("attachments",{...keep,evidence:true})).images,[png]);
  assert.deepEqual((await f.call("attachments",foreign,other)).images,[png]);
  assert.deepEqual(await read(quota),before);
});

test("长对话分批删除期间封锁旧 runId 和写入，列表仍满页，定时任务继续清理且正常执行新任务",async()=>{
  const f=fixture();
  // Make the hidden row occur at the first page boundary during cleanup.
  const visible=[];
  for (let n=0; n<82; n++) {
    const id=hash("existing",n);
    await f.ref("threads",id).set({id,uid,status:"done",title:"另一会话"+n,updatedAtMs:1749999999999-n});
    visible.push(id);
  }
  const first=await f.run("many-turns-01");
  let last;
  for (let n=2; n<=48; n++) last=await f.run("many-turns-"+n,first.threadId,uid,n===48?{images:[png]}:{});
  assert.equal((await f.call("get",last)).before,29);
  assert.ok((await f.call("feedback",{...last,...vote})).ok);
  const started=await f.call("deleteThread",first);
  assert.deepEqual(started,{ok:true,threadId:first.threadId,deleted:false,pending:true});
  assert.equal(await read(f.ref("quota",hash("feedback",uid))),null);
  const marker=await read(f.ref("threads",first.threadId));
  assert.equal(marker.status,"deleting");
  assert.ok(!marker.title && !marker.preview && !marker.runId);
  assert.ok(await read(f.ref("runs",last.runId)));
  assert.ok((await f.rows("assets",{runId:last.runId})).length);
  for (const [action,extra] of [["get"],["execute"],["renameThread",{title:"复活"}],["feedback",vote],
    ["saveBrowserReport",{report}],["handoffOpen",{desktopKey:desk}],["attachments"],["attachments",{evidence:true}],
    ["submit",{...question,requestId:"many-turns-after"}]])
    assert.equal((await f.call(action,{...last,...extra})).error,"not_found",action);
  const page=await f.call("list");
  assert.equal(page.threads.length,80);
  const renamed=await f.call("renameThread",{threadId:visible[81],title:"末尾会话"});
  assert.ok(renamed.ok);
  const rest=await f.call("list",{before:page.before});
  assert.equal(rest.before,0);
  assert.deepEqual([...page.threads,...rest.threads].map(t=>t.id),visible);
  assert.equal(rest.threads.at(-1).title,"末尾会话");
  const queued=await f.submit("waiting-request");
  assert.ok((await f.restart().tick()).ok);
  assert.equal((await f.call("get",queued)).thread.status,"done");
  assert.equal(await read(f.ref("threads",first.threadId)),null);
  assert.deepEqual(await f.rows("runs",{threadId:first.threadId}),[]);
  assert.deepEqual(await f.rows("assets",{uid}),[]);
  assert.ok((await f.call("deleteThread",first)).deleted);
});

test("清理中途失败时事务回滚，旧会话保持不可读，重试清完多批分片且不影响其他会话的手机接管",async()=>{
  const f=fixture({evidence:true});
  const first=await f.run("interrupted-01",undefined,uid,{images:[png]});
  const keep=await f.run("interrupted-02");
  const opened=await f.call("handoffOpen",{...keep,desktopKey:desk});
  assert.ok(opened.ok);
  const total=26;
  for (let n=1; n<total; n++) await f.ref("assets",hash(first.runId,n)).set({uid,runId:first.runId,data:"分片"+n});
  await f.ref("runs",first.runId).update({parts:total});
  const transaction=f.db.runTransaction;
  let attempts=0;
  f.db.runTransaction=fn=>transaction(tx=>fn({collection(name) {
    const current=tx.collection(name);
    if (name!=="expand_runs") return current;
    return {doc(id) {
      const row=current.doc(id);
      const remove=row.remove;
      row.remove=async()=>{
        attempts++;
        if (attempts===1) throw Error("interrupted");
        if (attempts===2) return {deleted:0};
        return {deleted:String((await remove()).deleted)};
      };
      return row;
    }};
  }}));
  await assert.rejects(f.call("deleteThread",first),/interrupted/);
  assert.equal((await f.call("get",first)).error,"not_found");
  assert.equal((await f.call("attachments",first)).error,"not_found");
  await assert.rejects(f.call("deleteThread",first),/history record changed/);
  assert.ok(await read(f.ref("runs",first.runId)));
  assert.equal((await f.rows("assets",{runId:first.runId})).length,7);
  assert.ok((await f.restart().dispatch(uid,{action:"deleteThread",...first})).deleted);
  assert.deepEqual(await f.rows("assets",{runId:first.runId}),[]);
  assert.deepEqual(await f.rows("assets",{runId:hash("evidence",first.runId)}),[]);
  assert.equal((await f.call("handoffPeek")).handoff.id,opened.handoff.id);
  assert.deepEqual((await f.call("attachments",{...keep,evidence:true})).images,[png]);
});
