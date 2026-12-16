"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const asset = file => fs.readFileSync(path.resolve(__dirname, "../..", file));
const script = asset("expand-notify-sw.js").toString();
const root = "https://example.test/a/subsite/";
const deviceId = "a".repeat(32), other = "b".repeat(32), id = "c".repeat(32);
const payload = {type:"expandLogin",id,deviceId,expiresAtMs:90000};
const plain = value => JSON.parse(JSON.stringify(value));

function mock() {
  const handlers = {}, storage = new Map(), active = [], shown = [], opened = [], windows = [];
  let now=50000;
  const caches = {
    async open(name) {
      if (!storage.has(name)) storage.set(name, new Map());
      const rows = storage.get(name);
      return {
        match: async key => rows.get(key)?.clone(),
        put: async (key,value) => rows.set(key,value),
        delete: async key => rows.delete(key)
      };
    }
  };
  const clients = {
    async matchAll(options) {
      assert.deepEqual(plain(options), {type:"window",includeUncontrolled:true});
      return windows;
    },
    async openWindow(url) { opened.push(url); }
  };
  const registration = {
    scope:root,
    async getNotifications({tag}) { return active.filter(n=>n.tag===tag && !n.closed); },
    async showNotification(title,options) {
      shown.push({title,...plain(options)});
      active.push({...plain(options),close(){this.closed=true;}});
    }
  };
  const page = (url=root+"?v=release#expand") => ({
    url,type:"window",focused:0,messages:[],
    async focus() { this.focused++;return this; },
    postMessage(data) { this.messages.push(plain(data)); }
  });
  const boot = () => {
    const self = {clients,registration,location:new URL("expand-notify-sw.js",root),
      addEventListener(type,handler){handlers[type]=handler;}};
    vm.runInNewContext(script,{self,caches,Date:{now:()=>now},URL,Response});
  };
  boot();
  async function send(type,event) {
    const wait = [];
    handlers[type]({...event,waitUntil(action){wait.push(action);}});
    await Promise.all(wait);
  }
  async function message(data,source=page()) {
    let reply;
    await send("message",{source,data,ports:[{postMessage(value){reply=plain(value);}}]});
    return reply;
  }
  return {active,shown,opened,windows,page,storage,handlers,caches,boot,message,
    setTime:value=>{now=value;},
    bind:(target=deviceId)=>message({type:"expand-bind",deviceId:target}),
    clear:(target=deviceId)=>message({type:"expand-clear",deviceId:target}),
    push:(data=payload)=>send("push",{data:{json(){if(data==="broken") throw Error("malformed");return data;}}}),
    click:(notification=active.at(-1))=>send("notificationclick",{notification})};
}

test("manifest and PNG icons are local and portable to a project subdirectory",()=>{
  const manifest=JSON.parse(asset("expand.webmanifest"));
  assert.equal(new URL(manifest.start_url,root).href,root+"#expand");
  assert.equal(new URL(manifest.scope,root).href,root);
  assert.equal(manifest.display,"standalone");
  for (const size of [192,512]) {
    const icon=manifest.icons.find(i=>i.sizes===size+"x"+size);
    assert.equal(icon.type,"image/png");
    assert.equal(new URL(icon.src,root).href,root+"expand-icon-"+size+".png");
    const bytes=asset(icon.src);
    assert.equal(bytes.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
    assert.equal(bytes.readUInt32BE(16),size);
    assert.equal(bytes.readUInt32BE(20),size);
  }
});

test("only a same-page application window can bind, and only its opaque device ID survives a worker restart",async()=>{
  const p=mock(),message={type:"expand-bind",deviceId};
  assert.deepEqual(Object.keys(p.handlers).sort(),["message","notificationclick","push"]);
  for (const source of [null,p.page("https://other.example/a/subsite/"),p.page(root+"another/"),
    p.page(root+"index.html.bak"),{...p.page(),frameType:"nested"},{...p.page(),type:"worker"}])
    await p.message(message,source);
  await p.message({...message,url:root});
  await p.message({...message,deviceId:"A".repeat(32)});
  await p.message({...message,type:"unknown"});
  assert.equal(p.storage.size,0);
  await p.push();
  assert.equal(p.shown.length,0);
  assert.deepEqual(await p.message(message,p.page(root+"index.html")), {ok:true});
  p.boot();
  await p.push();
  const notice=p.shown[0];
  assert.equal(notice.title,"站内核查等你确认");
  assert.equal(notice.body,"在红孩子查看登录请求，可继续或跳过");
  assert.equal(notice.icon,root+"expand-icon-192.png");
  assert.equal(notice.renotify,false);
  assert.deepEqual(notice.data,payload);
  assert.doesNotMatch([notice.title,notice.body,notice.tag,notice.icon].join(" "),/[a-f0-9]{32}/);
  const records=[...p.storage.values()].flatMap(cache=>[...cache.values()]);
  assert.equal(records.length,1);
  assert.equal(await records[0].clone().text(),deviceId);
});

test("reject malformed, stale, unexpected or misaddressed push data and fail closed on missing storage",async()=>{
  const p=mock();
  await p.bind();
  for (const value of ["broken",null,[],{},42,...[
    {id:"../index.html"},{id:id+"0"},{id:"C".repeat(32)},{deviceId:other},{type:"unknown"},
    {expiresAtMs:50000},{expiresAtMs:0},{expiresAtMs:"90000"},{expiresAtMs:999999999},
    {url:"https://other.example/"},{text:"用户原话"},{threadId:id},{body:"替换内容"}
  ].map(patch=>({...payload,...patch}))]) await p.push(value);
  p.caches.open=async()=>{throw Error("unavailable");};
  await p.push();
  assert.deepEqual(p.shown,[]);
  assert.deepEqual(p.opened,[]);
});

test("device changes close just these notifications, ignore stale logouts and reject previous push and click events",async()=>{
  const p=mock();
  const unrelated={tag:"other",close(){this.closed=true;}};
  p.active.push(unrelated);
  await p.bind();await p.push();
  const previous=p.active.at(-1);
  await p.bind();
  assert.ok(!previous.closed);
  assert.deepEqual(await p.bind(other),{ok:true});
  assert.equal(previous.closed,true);
  await p.click(previous);await p.push();
  assert.equal(p.shown.length,1);
  assert.deepEqual(await p.clear(deviceId),{ok:false});
  await p.push({...payload,deviceId:other});
  const current=p.active.at(-1);
  assert.equal(p.shown.length,2);
  assert.ok(!current.closed);
  await p.clear(other);
  assert.equal(current.closed,true);
  assert.ok(!unrelated.closed);
  p.boot();
  await p.click(current);
  await p.push({...payload,deviceId:other});
  assert.equal(p.shown.length,2);
  assert.deepEqual(p.opened,[]);
});

test("click focuses only an application window and posts the random ID without changing its URL",async()=>{
  const p=mock();
  await p.bind();await p.push();
  const target=p.page(root+"index.html?v=1#share");
  p.windows.push(p.page(root+"files/"),p.page("https://other.example/a/subsite/"),
    {...p.page(),frameType:"nested"},target);
  await p.click();
  assert.equal(p.active[0].closed,true);
  assert.deepEqual(p.windows.map(c=>c.focused),[0,0,0,1]);
  assert.deepEqual(target.messages,[{type:"expand-open",id}]);
  assert.equal(target.url,root+"index.html?v=1#share");
  assert.deepEqual(p.opened,[]);
});

test("click opens a local fragment only, rechecking expiration, ownership and redirected tabs",async()=>{
  const p=mock();
  p.windows.push(p.page(root+"files/"));
  await p.bind();await p.push();
  await p.click();
  const expected=[root+"#expand?handoff="+id];
  assert.deepEqual(p.opened,expected);
  await p.click({...p.active[0],data:{...payload,url:"https://other.example"}});
  await p.click({...p.active[0],tag:"unrelated"});
  const moved=p.page();
  moved.focus=async()=>{moved.url=root+"elsewhere/";return moved;};
  p.windows.push(moved);
  await p.click();
  assert.deepEqual(moved.messages,[]);
  p.windows.pop();
  p.setTime(payload.expiresAtMs);
  await p.click();
  assert.deepEqual(p.opened,expected);
});

test("concurrent clear and delivery leave the device unbound with no visible reminder",async()=>{
  const p=mock();
  await p.bind();
  await Promise.all([p.push(),p.clear(),p.push()]);
  assert.equal(p.shown.length,1);
  assert.ok(p.active.every(n=>n.closed));
  assert.equal([...p.storage.values()][0].size,0);
});
