"use strict";

// Run with node --test src/tests/expand-ui.test.js. No SDK, real member, network or browser session required.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const html = fs.readFileSync(path.join(__dirname, "../template.html"), "utf8");
const section = (start,end) => html.slice(html.indexOf(start), html.indexOf(end,html.indexOf(start)));
const code = section("    const esc = ", "    const currentId =") +
  section("    function unwrapFnPayload(", "    async function callFn(") +
  section("    function expandPath()", "    let shareCache =");
const tick = () => new Promise(resolve => setImmediate(resolve));

function page(reply, uid = "member-a", store = new Map()) {
  const calls = [], timers = new Map(), elements = new Map();
  let logins = 0, clock = 0;
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, value:"", style:{}, dataset:{}, innerHTML:"", textContent:"", hidden:true, events:{},
      scrollHeight:60, scrollTop:0, clientHeight:120,
      classList:{
        values:new Set(),
        toggle(k,on){ if (on ?? !this.values.has(k)) this.values.add(k); else this.values.delete(k); return this.values.has(k); },
        remove(k){ this.values.delete(k); },
        add(k){ this.values.add(k); }
      },
      querySelector: element, querySelectorAll: () => [], focus(){},
      setAttribute(k,v) { this[k] = v; }, hasAttribute(k) { return this[k] !== undefined; },
      addEventListener(name,fn){ this.events[name] = fn; },
      showModal() { this.open = true; }, close() { this.open = false; }
    });
    return elements.get(id);
  }
  const clues = [{id:"RAD-075",title:"小红书颜值打分",images:["rad-075-01"]},{id:"DOM-4",title:"评论互动"},{id:"DOM-7",title:"另一事件"}];
  const ctx = vm.createContext({
    currentUser: uid ? {uid} : null, location:{hash:"#expand"}, window:{scrollTo(){}},
    document:{getElementById:id => id === "ex-shell" && !element("app").innerHTML.includes('id="ex-shell"') ? null : element(id)},
    CLUES:clues, IMAGES:{"rad-075-01":"media/rad-075-01.jpg"}, findClue:id=>clues.find(c=>c.id === id),
    brandHtml:()=>"brand", accountHtml:()=>"account", siteNavHtml:()=>"nav", syncOverlays(){},
    displayNameOf:()=>"test", openLogin(){ logins++; }, crypto:{randomUUID}, URL,
    localStorage:{ getItem:k=>store.get(k), setItem:(k,v)=>store.set(k,v) },
    setTimeout(fn) { timers.set(++clock,fn); return clock; }, clearTimeout(id){ timers.delete(id); },
    FileReader:class { readAsDataURL(f){ this.result = "data:" + f.type + ";base64,eA=="; this.onload(); } },
    cbApp:{ async callFunction(req){
      calls.push(JSON.parse(JSON.stringify(req)));
      return { data: {result:JSON.stringify(await reply(req.data,req.name))} };
    }}
  });
  const ui = vm.runInContext(code + "\nexpandUI", ctx);
  const act = (ex, value = "") => {
    const b = { dataset:{ex,value}, setAttribute(){} };
    ui.action({preventDefault(){},target:{closest:sel => sel === "[data-ex]" ? b : null}});
  };
  const draft = text => {
    const input = element("expand-input");
    input.value = text;
    input.events.input();
  };
  const poll = async () => {
    const [id,fn] = [...timers][0] || [];
    assert.ok(fn, "poll timer expected");
    timers.delete(id);
    await fn();
    await tick();
  };
  const mount = async () => { ui.mount(); await tick(); };
  return { el:element, act, draft, calls, ctx, store, timers, poll, mount, ui, logins:()=>logins,
    transcript:()=>element("ex-transcript").innerHTML, history:()=>element("ex-history").innerHTML };
}

test("guest sees the real empty composer; no history query or send before login", async () => {
  const p = page(()=>({ok:false}), "");
  await p.mount();
  assert.match(p.el("app").innerHTML,/这次想查什么/);
  assert.match(p.el("app").innerHTML,/ex-art/);
  assert.match(p.el("ex-menu").innerHTML,/GPT.*未启用.*Grok.*未启用/);
  p.draft("查原帖");
  p.act("send");
  assert.equal(p.logins(),1);
  assert.equal(p.calls.length,0);
  assert.doesNotMatch(p.history(),/RAD-075/);
  assert.match(html,/data:image\/webp;base64,UklG/);
});

test("legacy submit, poll, restore and re-open independent local groups without storing message content", async () => {
  const first = [{role:"member",body:"第一条原问题"},{role:"alan",body:"第一条原答复"}];
  const all = first.slice();
  const reply = async data => {
    if (data.action === "capabilities") throw Error("not deployed");
    if (data.action === "expand_submit") all.push({role:"member",body:data.text});
    if (data.action === "expand_get" && all.length === 3) all.push({role:"reply",body:"<img src=x onerror=alert()>",matches:[{id:"DOM-4"},{id:"DOM-7"}]});
    return {ok:true,thread:{id:"old"},messages:all};
  };
  const p = page(reply);
  await p.mount();
  assert.equal(p.transcript(),"");
  assert.match(p.history(),/第一条原问题/);
  p.draft("第二条原问题");
  p.act("send"); p.act("send");
  await tick();
  assert.equal(p.calls.filter(c=>c.data.action === "expand_submit").length,1);
  assert.equal(p.calls.at(-1).name,"experienceApi");
  assert.equal(p.calls.at(-1).data.threadId,"old");
  assert.match(p.transcript(),/等待回复/);
  assert.doesNotMatch(p.transcript(),/第一条/);
  await p.poll();
  assert.match(p.transcript(),/&lt;img/);
  assert.doesNotMatch(p.transcript(),/<img src=x/);
  assert.match(p.transcript(),/目录比对，不计入新增.*DOM-4.*DOM-7/s);
  assert.equal(p.timers.size,0);
  assert.equal(p.store.size,1);
  assert.doesNotMatch(JSON.stringify([...p.store]),/原问题|原答复|data:image/);
  assert.deepEqual(Object.keys(JSON.parse([...p.store.values()][0])[0]).sort(), ["at","start"]);
  p.act("new");
  assert.equal(p.transcript(),"");
  const restored = page(reply, "member-a", p.store);
  await restored.mount();
  assert.match(restored.history(),/第二条原问题.*第一条原问题/s);
  restored.act("open","legacy-0"); await tick();
  assert.match(restored.transcript(),/第一条原答复/);
  assert.doesNotMatch(restored.transcript(),/第二条/);
  restored.act("open","legacy-2"); await tick();
  assert.match(restored.transcript(),/第二条/);
  assert.doesNotMatch(restored.transcript(),/第一条/);
});

test("old image-only GIF, 1.5 MB guard, IME-safe Enter, and pending history recovery", async () => {
  const p = page(data => {
    if (data.action === "capabilities") return {ok:false};
    const messages = data.action === "expand_list" ? [] : [{role:"member",hasImage:true}];
    if (data.action === "expand_get") messages.push({role:"reply",text:"已检查"});
    return {ok:true,threadId:"old",messages};
  });
  await p.mount();
  p.ui.attach({files:[{type:"image/gif",size:1600000}]});
  assert.match(p.el("ex-status").innerHTML,/1.5 MB/);
  p.ui.attach({files:[{type:"image/gif",size:100}]});
  await tick();
  const keydown = p.el("expand-input").events.keydown;
  keydown({key:"Enter",isComposing:true});
  keydown({key:"Enter",shiftKey:true});
  assert.equal(p.calls.length,2);
  keydown({key:"Enter",preventDefault(){}});
  await tick();
  assert.match(p.calls.at(-1).data.images[0],/^data:image\/gif;/);
  p.act("new");
  assert.match(p.history(),/等待回复/);
  p.act("open","legacy-0"); await tick();
  assert.match(p.transcript(),/已检查/);
});

test("account transition invalidates in-flight history and attachment state", async () => {
  let release;
  const p = page(data => data.action === "capabilities" ? {ok:false} : new Promise(resolve => { release = resolve; }));
  await p.mount();
  p.draft("旧用户");
  p.ui.setUser(""); p.ctx.currentUser = null;
  await p.mount();
  release({ok:true, messages:[{role:"member",text:"私密历史"}]});
  await tick();
  assert.equal(p.transcript(),"");
  assert.doesNotMatch(p.history(),/私密历史/);
  assert.doesNotMatch(p.el("app").innerHTML,/旧用户|私密历史/);
});

test("v1 runs one queued task, rejects duplicate submit, keeps model attribution after switching and limits protocols", async () => {
  const question = {role:"member",text:"请查同款",clueIds:["RAD-075"]};
  const p = page(data => {
    if (data.action === "capabilities") return {ok:true,version:"expand-v1",models:["gpt","grok"],web:true};
    if (data.action === "expand_list" || data.action === "list") return {ok:true,threads:[]};
    if (data.action === "submit" || data.action === "execute") return {ok:true,thread:{id:"one",status:"queued",model:"gpt"},messages:[question]};
    if (data.action === "get") return {ok:true,thread:{id:"one",status:"done"},messages:[question,
      {role:"reply",text:"核实 0 条",requestedModel:"gpt",model:"gpt-xyz",sources:[
        {url:"javascript:alert(0)",title:"bad"},{url:"https://example.org/post",title:"ok"}],
        checks:["hit","miss","restricted","failed"].map(status=>({status}))}]};
  });
  await p.mount();
  p.draft("请查同款"); p.act("send"); await tick(); p.act("send");
  p.act("choose","grok");
  await p.poll();
  assert.equal(p.calls.filter(r=>r.data.action === "submit").length,1);
  assert.equal(p.calls.filter(r=>r.data.action === "execute").length,1);
  assert.match(p.el("ex-model").innerHTML,/Grok/);
  assert.match(p.transcript(),/>GPT</);
  assert.match(p.transcript(),/命中.*已查未命中.*访问受限.*执行失败/s);
  assert.match(p.transcript(),/https:\/\/example.org\/post/);
  assert.doesNotMatch(p.transcript(),/javascript:alert/);
  assert.equal(p.timers.size,0);
});
