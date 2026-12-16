"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const path=require("node:path");
const fs=require("node:fs");
const {randomUUID}=require("node:crypto");
const {MessageChannel}=require("node:worker_threads");
const script=fs.readFileSync(path.resolve(__dirname,"../../expand-notify.js"),"utf8");
const id="1".repeat(32), runId="2".repeat(32), threadId="3".repeat(32);
const url="https://www.douyin.com/search/%E6%B5%8B%E8%AF%95";
const task={id,threadId,runId,platform:"douyin",url,expiresAtMs:95000};
const packet={ok:true,nowMs:5000,handoff:task};
const tick=async()=>{ for(let i=0;i<4;i++) await new Promise(resolve=>setImmediate(resolve)); };
function page({phone=false,hash="#expand",reply=()=>({ok:true}),ios=false}={}) {
  const events={},store=new Map(),elements=new Map(),timers=new Map();
  const calls=[],writes=[],grants=[];
  const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  function el(name) {
    if (!elements.has(name)) elements.set(name,{nodes:[],dataset:{},
      addEventListener(type,fn){events[name+type]=fn;},append(x){this.nodes.push(x);},
      prepend(x){this.nodes.unshift(x);},replaceChildren(){this.nodes=[];},
      showModal(){this.open=true;},close(){this.open=false;},
      querySelectorAll(){return this.nodes.filter(x=>x.type==="button");}});
    return elements.get(name);
  }
  const doc={hidden:false,getElementById:el,createElement:()=>el(randomUUID()),
    addEventListener:(k,fn)=>{events[k]=fn;}};
  const location=new URL("https://example.test/janus/"+hash);
  const win={addEventListener:(k,fn)=>{events[k]=fn;},isSecureContext:true,PushManager:{},Notification:{}};
  const dest="https://example.test/janus/expand-notify-sw.js";
  let sub=null;
  const reg={active:{scriptURL:dest,postMessage(data,ports){
    writes.push(data);ports[0].postMessage({ok:true});ports[0].close();
  }},pushManager:{getSubscription:async()=>sub,async subscribe(options) {
    assert.equal(options.userVisibleOnly,true);
    return sub={toJSON:()=>({endpoint:"synthetic"}),async unsubscribe(){sub=null;}};
  }}};
  const navigator={platform:ios?"iPhone":"",userAgent:ios?"iPhone":"Chrome",serviceWorker:{
    addEventListener:(k,fn)=>{events[k]=fn;},register:async()=>reg,ready:Promise.resolve(reg),getRegistration:async()=>reg}};
  const Notification={permission:"default",async requestPermission(){grants.push(true);return this.permission="granted";}};
  const ctx={window:win,document:doc,navigator,location,Notification,MessageChannel,URL,atob,crypto:{randomUUID},
    sessionStorage:storage,localStorage:storage,history:{replaceState(_state,_label,next){location.href=new URL(next,location).href;}},
    matchMedia:q=>({matches:phone && !q.includes("standalone")}),
    setTimeout(fn,ms){ timers.set(fn,ms);return fn; },clearTimeout(fn){timers.delete(fn);},
    setInterval(){return 1;},clearInterval(){}};
  vm.runInNewContext(script,ctx);
  const api=win.createExpandNotify({call:data=>{calls.push(JSON.parse(JSON.stringify(data)));return reply(data);},
    openLogin(){events.login=true;},closeInbox(){}});
  const press=action=>events["expand-alertsclick"]({target:{closest:()=>({dataset:{alert:action}})}});
  return {api,calls,writes,events,grants,store,timers,press,doc,actions:()=>el("expand-alerts-actions").nodes,
    title:()=>el("expand-alerts-title").textContent,dialog:()=>el("expand-alerts").open,
    async fire(delay){
      const fn=[...timers.keys()].find(key=>timers.get(key)===delay); assert.ok(fn);
      timers.delete(fn);await fn();await tick();
    }};
}

test("login handoff forwards no reader token or report and the original tab rechecks only once",async()=>{
  const answers=[];
  const p=page({reply:d=>d.action==="handoffOpen"?packet:{ok:true,status:"resume"}});
  p.api.setUser("one");
  const stop=p.api.desktop({threadId,runId,remainingMs:55000,clientId:"private",report:{text:"private"},
    update(){},decide:x=>answers.push(x)});
  await tick();
  const [msg]=p.calls;
  assert.deepEqual(Object.keys(msg).sort(),["action","desktopKey","remainingMs","runId","threadId"]);
  assert.match(msg.desktopKey,/^[a-f0-9]{32}$/);
  assert.ok(msg.remainingMs<=55000);
  await p.fire(2800);
  stop();
  assert.deepEqual(answers,["resume"]);
  assert.equal(p.timers.size,0);
  assert.equal(p.store.size,0);
  assert.equal(p.calls[1].desktopKey,msg.desktopKey);
  assert.doesNotMatch(JSON.stringify(p.calls),/private/);
});

test("cancel while opening closes a late ticket and prevents remote decisions",async()=>{
  let done;
  const p=page({reply:d=>d.action==="handoffOpen"?new Promise(r=>{done=r;}):{ok:true}});
  p.api.setUser("one");
  p.api.desktop({threadId,runId,update(){},decide(){assert.fail();}})();
  done(packet);await tick();
  assert.deepEqual(p.calls.map(c=>c.action),["handoffOpen","handoffCancel"]);
  assert.equal(p.timers.size,0);
});

test("foreground mobile checks the account, official URL and expiration before showing a task",async()=>{
  for (const change of [{},{url:"https://www.douyin.com.invalid/search/t"},{expiresAtMs:4000},{platform:"x"}]) {
    const p=page({phone:true,reply:()=>({...packet,handoff:{...task,...change}})});
    p.api.setUser("phone");await tick();
    if (Object.keys(change).length) { assert.ok(!p.dialog()); continue; }
    assert.equal(p.actions()[0].href,url);
    assert.deepEqual(p.grants,[]);
    p.press("skip");p.press("resume");await tick();
    assert.deepEqual(p.calls[1],{action:"handoffDecide",handoffId:id,decision:"skip"});
    assert.equal(p.calls.length,2);
  }
});

test("a stale alert cannot approve a different request or reappear after changing account",async()=>{
  const p=page({phone:true,hash:"#expand?handoff="+"4".repeat(32),reply:()=>packet});
  p.api.setUser("mobile");await tick();
  assert.match(p.title(),/已结束/);
  assert.ok(!p.actions().some(a=>a.href));
  let deliver;
  const q=page({phone:true,reply:()=>new Promise(r=>{deliver=r;})});
  q.api.setUser("mobile");q.api.setUser("");deliver(packet);await tick();
  assert.ok(!q.dialog());
});

test("iOS tab gives installation instructions without requesting notification permission",async()=>{
  const p=page({phone:true,ios:true,hash:"#expand?alerts"});
  p.api.setUser("one");await tick();
  assert.match(p.title(),/添加到主屏幕/);
  assert.deepEqual(p.grants,[]);
});

test("push setup requires an explicit gesture and logout revokes the same device",async()=>{
  const publicKey=Buffer.alloc(65,1).toString("base64url");
  const p=page({phone:true,hash:"#expand?alerts",reply:d=>({ok:true,available:true,enabled:d.action==="pushSubscribe",publicKey})});
  p.api.setUser("one");await tick();
  assert.deepEqual(p.grants,[]);
  p.press("enable");await tick();
  const msg=p.calls.find(c=>c.action==="pushSubscribe");
  assert.equal(msg.publicKey,publicKey);
  assert.equal(msg.subscription.endpoint,"synthetic");
  assert.match(msg.deviceId,/^[a-f0-9]{32}$/);
  assert.deepEqual(p.grants,[true]);
  assert.match(p.title(),/已开启/);
  assert.doesNotMatch(JSON.stringify([...p.store]),/synthetic/);
  await p.api.logout();await tick();
  assert.deepEqual(p.writes.map(w=>w.type),["expand-bind","expand-clear"]);
  assert.deepEqual(p.calls.at(-1),{action:"pushUnsubscribe",deviceId:msg.deviceId});
  assert.equal(p.store.size,0);
});
