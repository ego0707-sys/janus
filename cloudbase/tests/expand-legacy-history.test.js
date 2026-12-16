"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {database} = require("./memory-db");
const {deleteLegacyGroup} = require("../functions/expandAgent/legacyHistory");
const {handle} = require("../functions/expandAgent");

const uid = "member-a";
const canonical = user => "exu_" + createHash("sha256").update("expand-conversation:" + user)
  .digest("hex").slice(0,24);
const threadId = canonical(uid);
const ids = Array.from({length:8},(_,i) => "em_" + String(i+1).padStart(12,"0"));
const conversation = (extra={}) => ({authorUid:uid,status:"replied",submittedAtMs:100,updatedAtMs:900,...extra});
const data = (i,extra={}) => ({threadId,createdAtMs:100 + i,seq:i+1,
  role:i%2 ? "reply" : "member",authorUid:i%2 ? "" : uid,body:"文本"+i,
  images:i%2 ? [] : [{fileId:"cloud://test/private-"+i,url:"temporary-"+i}],...extra});
const get = async (db,table,key) => (await db.collection(table).doc(key).get()).data[0];
const snapshot = async db => Promise.all(["expand_threads","expand_messages","expand_runs","expand_assets"]
  .map(async table => (await db.collection(table).where({}).limit(1000).get()).data));
const request = (extra={}) => ({action:"legacyDelete",threadId,updatedAtMs:900,allMessageIds:ids,
  groupStarts:[ids[0],ids[2],ids[6]],messageIds:ids.slice(2,6),...extra});

async function fixture() {
  const db = database();
  const threads = db.collection("expand_threads"), messages = db.collection("expand_messages");
  await threads.doc(threadId).set(conversation({text:data(0).body,images:data(0).images,
    lastMemberMessageId:ids[6],lastSubmittedAtMs:106,messageCount:7}));
  // Physical insertion order differs from the old API's chronological merge.
  for (let i=ids.length-1;i>=0;i--) await messages.doc(ids[i]).set(data(i));
  const remove = (params={},user=uid) => deleteLegacyGroup(db,user,request(params));
  const unchanged = async (params,error,user=uid) => {
    const before = await snapshot(db);
    assert.deepEqual(await remove(params,user),{ok:false,error});
    assert.deepEqual(await snapshot(db),before);
  };
  return {db,threads,messages,remove,unchanged,
    thread:(key=threadId)=>get(db,"expand_threads",key),
    row:i=>get(db,"expand_messages",ids[i])};
}

test("只删共享记录的中间一组，保留其余消息、原序号、图片和后续索引，不触碰新版或其他成员", async () => {
  const {db,threads,messages,thread,row,remove,unchanged} = await fixture();
  const modern = "b".repeat(32), other = canonical("b");
  await threads.doc(modern).set({uid,status:"done",runId:modern});
  await threads.doc(other).set(conversation({authorUid:"b"}));
  await messages.doc("other").set(data(0,{threadId:other,authorUid:"b"}));
  await db.collection("expand_runs").doc(modern).set({uid,threadId:modern});
  await db.collection("expand_assets").doc(modern).set({uid,runId:modern});
  const before = await snapshot(db);
  assert.deepEqual(await remove(),{ok:true,deleted:4});
  const after = await snapshot(db);
  assert.deepEqual(after[0].filter(t=>t._id!==threadId),before[0].filter(t=>t._id!==threadId));
  assert.deepEqual(after[1],before[1].filter(m=>!ids.slice(2,6).includes(m._id)));
  assert.deepEqual(after.slice(2),before.slice(2));
  assert.deepEqual(await row(6),{_id:ids[6],...data(6)});
  assert.deepEqual(await thread(),{...before[0][0],messageCount:4});
  await unchanged({},"conflict");
});

test("删首组同步替换旧标题和附图，删末组修复末次提交索引，全部删除后旧记录才移除", async () => {
  const {remove,thread,messages,row} = await fixture();
  const images = [{fileId:"",data:"data:image/png;base64,test"}];
  await messages.doc(ids[2]).update({body:"",images});
  assert.deepEqual(await remove({messageIds:ids.slice(0,2)}),{ok:true,deleted:2});
  assert.equal((await thread()).text,"");
  assert.deepEqual((await thread()).images,images);
  assert.equal((await thread()).messageCount,6);
  assert.equal((await row(2)).seq,3);
  assert.deepEqual(await remove({allMessageIds:ids.slice(2),groupStarts:[ids[2],ids[6]],
    messageIds:ids.slice(6)}),{ok:true,deleted:2});
  assert.equal((await thread()).lastMemberMessageId,ids[4]);
  assert.equal((await thread()).lastSubmittedAtMs,104);
  assert.equal((await thread()).messageCount,4);
  assert.deepEqual(await remove({allMessageIds:ids.slice(2,6),groupStarts:[ids[2]]}),{ok:true,deleted:4});
  assert.equal(await thread(),undefined);
  assert.deepEqual((await messages.where({threadId}).get()).data,[]);
});

test("同一组可以横跨旧独立记录和合并记录，不删除合并记录中的其他轮次", async () => {
  const {threads,messages,remove,thread,row} = await fixture();
  const old = "ex_previous";
  await threads.doc(old).set(conversation({submittedAtMs:10,text:data(2).body,
    images:[{fileId:data(2).images[0].fileId,url:"renewed"}]}));
  await messages.doc(ids[2]).update({threadId:old});
  await messages.doc(ids[3]).update({threadId:old});
  assert.deepEqual(await remove(),{ok:true,deleted:4});
  assert.equal(await thread(old),undefined);
  assert.equal((await thread()).messageCount,4);
  assert.equal((await row(1)).body,data(1).body);
  assert.deepEqual((await row(6)).images,data(6).images);
});

test("没有合并主记录时仍以旧服务返回的虚拟 id 校验，允许旧时间为 0", async () => {
  const {threads,messages,remove,thread,unchanged} = await fixture();
  const old = "ex_previous";
  await threads.doc(threadId).remove();
  await threads.doc(old).set(conversation({updatedAtMs:0}));
  for (const id of ids) await messages.doc(id).update({threadId:old});
  await unchanged({threadId:old,updatedAtMs:0},"not_found");
  assert.deepEqual(await remove({updatedAtMs:0}),{ok:true,deleted:4});
  assert.equal((await thread(old)).messageCount,4);
  assert.equal(await thread(),undefined);
});

test("拒绝缺失、重复、乱序、越界、跨组、多组和半轮选择，旧快照不能授权新删除", async () => {
  const {unchanged,messages} = await fixture();
  for (const params of [
    {allMessageIds:undefined},{allMessageIds:[...ids,ids[4]]},{messageIds:[]},{messageIds:[ids[2],ids[2]]},
    {messageIds:ids.slice(2,4)},{messageIds:ids.slice(2,5)},{messageIds:ids.slice(2)},
    {messageIds:ids.slice(0,6)},{messageIds:ids.slice(2,6).reverse()},{messageIds:[ids[3],ids[4]]},
    {groupStarts:[ids[2],ids[6]]},{groupStarts:[ids[0],ids[3],ids[6]]},
    {groupStarts:[ids[0],ids[6],ids[2]]},{groupStarts:[ids[0],ids[2],ids[6],"unknown"]},
    {groupStarts:[ids[0],ids[2],ids[2]]},{updatedAtMs:undefined},{updatedAtMs:-1}
  ]) await unchanged(params,"invalid");
  for (const params of [{allMessageIds:ids.slice(0,6)},{allMessageIds:ids.slice().reverse()},
    {allMessageIds:[...ids,"unknown"]},{updatedAtMs:899}]) await unchanged(params,"conflict");
  await messages.doc("newer").set(data(8));
  await unchanged({},"busy");
  await messages.doc("newerReply").set(data(9));
  await unchanged({},"conflict");
});

test("拒绝跨成员请求、身份不明的成员消息、混入新版字段和进行中的旧线程", async () => {
  const {threads,messages,unchanged} = await fixture();
  await unchanged({},"auth","");
  await unchanged({uid},"not_found","someone");
  await unchanged({threadId:canonical("someone")},"not_found");
  for (const update of [{authorUid:"someone"},{authorUid:""},{uid},{runId:"x"}]) {
    await messages.doc(ids[4]).set(data(4,update));
    await unchanged({},"not_found");
  }
  await messages.doc(ids[4]).set(data(4));
  for (const status of ["pending","queued","running"]) {
    await threads.doc(threadId).update({status});
    await unchanged({},"busy");
  }
  for (const update of [{authorUid:"someone"},{uid},{runId:"x"}]) {
    await threads.doc(threadId).set(conversation(update));
    await unchanged({},"not_found");
  }
});

test("排序有歧义、存在孤立图片或不可见消息时停止删除", async () => {
  const {threads,messages,unchanged} = await fixture();
  for (const change of [{role:"unknown"},{role:"member",authorUid:uid},
    {createdAtMs:data(2).createdAtMs,seq:data(2).seq}]) {
    await messages.doc(ids[3]).set(data(3,change));
    await unchanged({},"conflict");
  }
  await messages.doc(ids[3]).set(data(3));
  await threads.doc(threadId).update({images:[{fileId:"cloud://test/unmatched"}]});
  await unchanged({messageIds:ids.slice(0,2)},"conflict");
  await threads.doc(threadId).update({images:[],text:"没有对应消息的标题"});
  await unchanged({messageIds:ids.slice(0,2)},"conflict");
});

test("读取上限之外还有行时拒绝，避免将截断的旧列表视为完整记录", async () => {
  const {messages,threads,unchanged} = await fixture();
  const allMessageIds = ids.slice();
  for (let i=ids.length;i<=200;i++) {
    const key = "older_"+i;
    await messages.doc(key).set(data(i));
    if (i<200) allMessageIds.push(key);
  }
  await unchanged({allMessageIds},"conflict");
  await messages.doc("older_200").remove();
  for (let i=0;i<100;i++) await threads.doc("older_"+i).set(conversation());
  await unchanged({allMessageIds},"conflict");
});

test("事务内任意删除步骤失败，已移除的消息与图片一并回滚", async () => {
  const {db,unchanged} = await fixture(), run = db.runTransaction;
  let attempted = 0;
  db.runTransaction = fn => run(tx => fn({collection(name) {
    const table = tx.collection(name);
    if (name !== "expand_messages") return table;
    return {...table,doc(key) {
      const doc = table.doc(key);
      return {...doc,async remove() {
        attempted++;
        if (attempted === 2) return {deleted:0};
        return doc.remove();
      }};
    }};
  }}));
  await unchanged({},"unavailable");
  assert.equal(attempted,2);
});

test("云函数只按当前账号删除，双击和过期另一组请求不能重复执行", async () => {
  const {db,row} = await fixture();
  const call = (user,params={}) => handle({database:()=>db,auth:()=>({getUserInfo:async()=>({uid:user})})},
    request({uid,...params}),{});
  assert.deepEqual(await call("someone"),{ok:false,error:"not_found"});
  assert.deepEqual(await call(uid,{httpMethod:"POST"}),{ok:false,error:"auth"});
  const results = await Promise.all([call(uid),call(uid)]);
  assert.deepEqual(results,[{ok:true,deleted:4},{ok:false,error:"conflict"}]);
  assert.deepEqual(await call(uid,{messageIds:ids.slice(6)}),{ok:false,error:"conflict"});
  assert.deepEqual(await row(6),{_id:ids[6],...data(6)});
});
