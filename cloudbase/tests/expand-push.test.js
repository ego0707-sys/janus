"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {randomBytes} = require("node:crypto");
const {createRequire} = require("node:module");
const {database} = require("./memory-db");
const {createPush} = require("../functions/expandAgent/push");
const {hash} = require("../functions/expandAgent/store");
const webPush = createRequire(require.resolve("../functions/expandAgent/push"))("web-push");

const start = 1800000000000;
const id = () => randomBytes(16).toString("hex");
const apple = "https://web.push.apple.com/";
const chrome = "https://fcm.googleapis.com/fcm/send/";
const firefox = "https://updates.push.services.mozilla.com/wpush/v2/";
const device = (host=apple) => ({
  deviceId:id(), subscription:{endpoint:host + id(),expirationTime:null,
    keys:{auth:randomBytes(16).toString("base64url"),p256dh:webPush.generateVAPIDKeys().publicKey}}
});
const ticket = () => ({id:id(),expiresAtMs:start+9500,threadId:id(),runId:id(),
  url:"https://www.douyin.com/search/private",platform:"douyin",text:"personal",qr:"private"});

function setup(options={}) {
  const db = options.db || database(), calls = [];
  const push = createPush({db,env:{},now:()=>start,sendNotification:async (...args) => {
    calls.push(args);
    return {statusCode:201};
  },...options});
  const info = (uid,deviceId) => push.dispatch(uid,{action:"pushInfo",deviceId});
  const add = async (uid,data) => push.dispatch(uid,{action:"pushSubscribe",
    publicKey:(await info(uid)).publicKey,...data});
  const remove = (uid,deviceId) => push.dispatch(uid,{action:"pushUnsubscribe",deviceId});
  return {db,calls,...push,info,add,remove};
}

test("first-use transactions share one VAPID pair, isolated from quotas and private feedback", async () => {
  const db = database({missing:() => { throw Object.assign(new Error(),{code:"DOCUMENT_NOT_FOUND"}); }});
  const collection = db.collection("expand_quota");
  await collection.doc(hash("a")).set({count:5});
  await collection.doc(hash("feedback","a")).set({private:"note"});
  const a = setup({db}), b = setup({db}), data = device();
  const results = await Promise.all([a.info("a"),b.info("b"),a.info("a",data.deviceId)]);
  const {publicKey} = results[0];
  assert.equal(publicKey.length,87);
  for (const result of results) assert.deepEqual(result,{ok:true,available:true,enabled:false,publicKey});
  assert.deepEqual(await a.add("a",data),{ok:true,available:true,enabled:true,publicKey});
  assert.equal((await b.info("b",data.deviceId)).enabled,false);
  assert.equal((await b.info("a",data.deviceId)).enabled,true);
  assert.equal((await b.info("a",id())).enabled,false);
  assert.equal((await b.info("a")).enabled,false);
  assert.deepEqual(await b.remove("a",data.deviceId),results[0]);
  const {data:rows} = await collection.where({}).get();
  const keys = rows.filter(row => row.privateKey);
  assert.equal(keys.length,1);
  assert.equal(keys[0].publicKey,publicKey);
  assert.equal(JSON.stringify(rows).includes(data.subscription.endpoint),false);
  assert.deepEqual(rows.filter(row => !row._id.startsWith("push_")),
    [{_id:hash("a"),count:5},{_id:hash("feedback","a"),private:"note"}]);
});

test("VAPID overrides require a valid matched pair, can rotate, and never block revocation", async () => {
  const pair = webPush.generateVAPIDKeys();
  const env = {EXPAND_VAPID_PUBLIC_KEY:pair.publicKey,EXPAND_VAPID_PRIVATE_KEY:pair.privateKey};
  const {info,add,db,remove,notify} = setup({env}), data = device();
  assert.deepEqual(await add("a",data),{ok:true,available:true,enabled:true,publicKey:pair.publicKey});
  assert.equal(JSON.stringify(await db.collection("expand_quota").where({}).get()).includes(pair.privateKey),false);
  const other = webPush.generateVAPIDKeys();
  env.EXPAND_VAPID_PUBLIC_KEY = other.publicKey;
  assert.deepEqual(await info("a"),{ok:false,error:"unavailable",available:false,enabled:false});
  env.EXPAND_VAPID_PRIVATE_KEY = other.privateKey;
  assert.equal((await info("a",data.deviceId)).enabled,false);
  assert.deepEqual(await notify("a",ticket()),{sent:0});
  assert.equal((await add("a",{...data,publicKey:pair.publicKey})).ok,false);
  assert.equal((await add("a",data)).enabled,true);
  delete env.EXPAND_VAPID_PRIVATE_KEY;
  assert.equal((await info("a")).available,false);
  assert.equal((await remove("a",data.deviceId)).ok,true);
  env.EXPAND_VAPID_PRIVATE_KEY = other.privateKey;
  assert.equal((await info("a",data.deviceId)).enabled,false);
});

test("reject non-provider endpoints, normalized path tricks, malformed keys and invalid identities", async () => {
  const {add,info,remove,dispatch,notify,calls} = setup(), data = device(), sub = data.subscription;
  const invalid = {ok:false,error:"invalid"};
  assert.deepEqual(await info(""),{ok:false,error:"auth"});
  assert.deepEqual(await info("a","bad"),invalid);
  assert.deepEqual(await remove("a"),invalid);
  assert.deepEqual(await dispatch("a",{action:"pushSend"}),invalid);
  assert.deepEqual(await dispatch("a",{action:"pushSubscribe",...data}),invalid);
  for (const endpoint of [
    "https://127.0.0.1/"+id(),"https://[::1]/"+id(),"http://web.push.apple.com/"+id(),
    "https://web.push.apple.com.evil.test/"+id(),"https://web.push.apple.com@localhost/"+id(),
    "https://web.push.apple.com:443/"+id(),"https://fcm.googleapis.com/admin/"+id(),
    "https://updates.push.services.mozilla.com/wpush/v3/"+id(),apple+"a/../"+id(),apple+"%2f"+id(),
    apple+"foo/"+id(),chrome+id()+"?a=b",firefox+id()+"#frag",chrome+id()+"\n",chrome+"A".repeat(1100)
  ]) assert.deepEqual(await add("a",{...data,subscription:{...sub,endpoint}}),invalid);
  const notOnCurve = Buffer.alloc(65);
  notOnCurve[0] = 4;
  for (const update of [{expirationTime:start},{expirationTime:"forever"},{keys:null},
    {keys:{...sub.keys,auth:"abc"}},{keys:{...sub.keys,p256dh:notOnCurve.toString("base64url")}}]) {
    assert.deepEqual(await add("a",{...data,subscription:{...sub,...update}}),invalid);
  }
  assert.deepEqual(await notify("a",ticket()),{sent:0});
  assert.equal(calls.length,0);
});

test("three recent devices, deduplicated and encrypted with no ticket details or untrusted options", async () => {
  const {add,notify,calls,info} = setup();
  const devices = [device(),device(chrome),device(firefox),device()];
  devices[1].subscription.endpoint += ":"+id();
  devices[2].subscription.endpoint += "==";
  devices[3].subscription.proxy = "https://example.invalid/";
  devices[3].subscription.keys.private = "secret";
  await Promise.all(devices.map(data => add("a",data)));
  assert.equal((await info("a",devices[0].deviceId)).enabled,false);
  await add("a",devices[1]);
  const login = ticket();
  for (const t of [{...login,id:"bad"},{...login,expiresAtMs:start},{...login,expiresAtMs:start+3600000}]) {
    assert.deepEqual(await notify("a",t),{sent:0});
  }
  assert.deepEqual(await notify("b",login),{sent:0});
  assert.deepEqual(await notify("a",login),{sent:3});
  assert.equal(calls.length,3);
  for (const [sub,payload,options] of calls) {
    const data = devices.find(item => item.subscription.endpoint === sub.endpoint);
    assert.deepEqual(JSON.parse(payload),{type:"expandLogin",id:login.id,
      expiresAtMs:login.expiresAtMs,deviceId:data.deviceId});
    assert.equal(sub.proxy,undefined);
    assert.equal(sub.keys.private,undefined);
    assert.equal(options.vapidDetails.subject,"https://ego0707-sys.github.io/janus/");
    assert.equal(options.TTL,9);
    assert.equal(options.timeout,2000);
    // Exercise the real library's encryption and signature without any HTTP request.
    const request = webPush.generateRequestDetails(sub,payload,options);
    assert.equal(request.headers["Content-Encoding"],"aes128gcm");
    assert.equal(request.body.includes(login.id),false);
  }
});

test("changing account transfers endpoint or device, a stale sign-out cannot remove a new owner's device", async () => {
  const {add,remove,notify,info} = setup();
  const a = device(), b = device(chrome);
  await add("a",a);
  await add("b",b);
  const c = {deviceId:a.deviceId,subscription:b.subscription};
  await add("c",c);
  assert.equal((await info("b",b.deviceId)).enabled,false);
  for (const uid of ["a","b"]) {
    await remove(uid,c.deviceId);
    assert.deepEqual(await notify(uid,ticket()),{sent:0});
  }
  assert.deepEqual(await notify("c",ticket()),{sent:1});
  await remove("c",c.deviceId);
  assert.deepEqual(await notify("c",ticket()),{sent:0});
});

test("clean expired subscriptions, keep transient failures, bound stalled sends and isolate provider errors", async () => {
  let time = start, count = 0;
  const {add,notify,info} = setup({now:()=>time,timeoutMs:20,sendNotification:async sub => {
    count++;
    if (sub.endpoint.startsWith(apple)) return new Promise(() => {});
    throw Object.assign(new Error(sub.endpoint),{statusCode:sub.endpoint.startsWith(chrome) ? 410 : 503});
  }});
  const a = device(), b = device(chrome), c = device(firefox);
  c.subscription.expirationTime = start+1;
  for (const data of [a,b,c]) await add("a",data);
  assert.deepEqual(await notify("a",ticket()),{sent:0});
  assert.equal(count,3);
  assert.equal((await info("a",b.deviceId)).enabled,false);
  assert.equal((await info("a",c.deviceId)).enabled,true);
  time++;
  assert.deepEqual(await notify("a",ticket()),{sent:0});
  assert.equal(count,4);
  assert.equal((await info("a",c.deviceId)).enabled,false);
  assert.equal((await info("a",a.deviceId)).enabled,true);
});

test("a late provider response cannot erase a refreshed binding", async () => {
  const data = device();
  let refreshed;
  const {add,notify,info} = setup({sendNotification:async () => {
    refreshed = await add("a",data);
    throw {statusCode:404};
  }});
  await add("a",data);
  assert.deepEqual(await notify("a",ticket()),{sent:0});
  assert.equal(refreshed.enabled,true);
  assert.equal((await info("a",data.deviceId)).enabled,true);
});

test("revalidate stored endpoints before sending and contain database errors", async () => {
  const {db,add,notify,calls,info} = setup(), data = device();
  await add("a",data);
  const row = db.collection("expand_quota").doc("push_" + hash("push-owner","a"));
  const {devices} = (await row.get()).data[0];
  devices[0].subscription.endpoint = "https://127.0.0.1/" + id();
  await row.set({devices});
  assert.deepEqual(await notify("a",ticket()),{sent:0});
  assert.equal(calls.length,0);
  assert.equal((await info("a",data.deviceId)).enabled,false);
  assert.equal((await row.get()).data[0].devices.length,0);
  db.collection = () => { throw new Error(data.subscription.endpoint); };
  assert.deepEqual(await info("a"),{ok:false,error:"unavailable",available:false,enabled:false});
  assert.deepEqual(await notify("a",ticket()),{sent:0});
});
