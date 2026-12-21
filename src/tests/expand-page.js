"use strict";

// Standalone expansion UI harness. No SDK, browser session or member data.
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
      id, value:"", style:{}, dataset:{}, innerHTML:"", textContent:"", hidden:true, events:{}, children:[],
      scrollHeight:60, scrollTop:0, clientHeight:120,
      classList:{
        values:new Set(),
        toggle(k,on){ if (on ?? !this.values.has(k)) this.values.add(k); else this.values.delete(k); return this.values.has(k); },
        remove(k){ this.values.delete(k); },
        add(k){ this.values.add(k); }
      },
      querySelector: element, querySelectorAll: () => [], focus(){},
      setAttribute(k,v) { this[k] = v; }, hasAttribute(k) { return this[k] !== undefined; },
      removeAttribute(k) { delete this[k]; },
      addEventListener(name,fn){ this.events[name] = fn; },
      showModal() { this.open = true; }, close() { this.open = false; }
    });
    return elements.get(id);
  }
  const clues = [{id:"RAD-075",title:"小红书颜值打分",images:["rad-075-01"]},{id:"DOM-4",title:"评论互动"},{id:"DOM-7",title:"另一事件"}];
  const ctx = vm.createContext({
    currentUser: uid ? {uid} : null, location:{hash:"#expand"}, window:Object.assign(new EventTarget(),{scrollTo(){}}),
    document:Object.assign(new EventTarget(),{getElementById:id => id === "ex-shell" && !element("app").innerHTML.includes('id="ex-shell"') ? null : element(id)}),
    CLUES:clues, IMAGES:{"rad-075-01":"media/rad-075-01.jpg"}, findClue:id=>clues.find(c=>c.id === id),
    brandHtml:()=>"brand", accountHtml:()=>"account", siteNavHtml:()=>"nav", syncOverlays(){},
    displayNameOf:()=>"test", openLogin(){ logins++; }, crypto:{randomUUID}, URL,
    localStorage:{ getItem:k=>store.get(k), setItem:(k,v)=>store.set(k,v) },
    setTimeout(fn) { timers.set(++clock,fn); return clock; }, clearTimeout(id){ timers.delete(id); },
    FileReader:class { readAsDataURL(f){ this.result = f.data || "data:" + f.type + ";base64,eA=="; this.onload(); } },
    cbApp:{ async callFunction(req){
      calls.push(JSON.parse(JSON.stringify(req)));
      return { data: {result:JSON.stringify(await reply(req.data,req.name))} };
    }}
  });
  const ui = vm.runInContext(code + "\nexpandUI", ctx);
  const act = (ex, value = "") => {
    const b = { dataset:{ex,value}, setAttribute(){} };
    ui.action({preventDefault(){},target:{closest:sel =>
      sel === "[data-ex]" || (sel === ".ex-model" && ["model","choose"].includes(ex)) ? b : null}});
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

module.exports = { page, tick, html };
