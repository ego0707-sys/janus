"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { page, tick } = require("./expand-page");

const cap = { ok:true,version:"expand-v1",searchMode:"auto",web:true,models:["grok"],
  modelOptions:[{id:"grok",model:"grok-4.7",label:"Grok",vision:true,web:true,enabled:true}] };
const thread = { id:"one", title:"查原帖", model:"grok",status:"running" };
const question = {role:"member",text:"**请查**",model:"grok",requestedVersion:"grok-4.1",modelLabel:"Grok",runId:"a"};
function fixture(answer) {
  return page(data => {
    if (data.action === "capabilities") return cap;
    if (data.action === "expand_list") return {ok:true,messages:[]};
    if (data.action === "list") return {ok:true,threads:[thread]};
    return answer(data);
  });
}

test("progress, direct-answer preview and completion keep the version of that turn and render only reply markdown", async () => {
  let phase = 0;
  const p = fixture(() => {
    if (phase === 0) return {ok:true,thread:{...thread,progress:"正在阅读你的问题…"},messages:[question]};
    if (phase === 1) return {ok:true,thread:{...thread,preview:"**这是片段** <img src=x>",progress:"正在回答…"},messages:[question]};
    return {ok:true,thread:{...thread,status:"done"},messages:[question,
      {role:"reply",requestedModel:"grok",model:"grok-4.1-2026",text:"**这是结论**\n\n- 第一点\n- 第二点"}]};
  });
  await p.mount(); p.act("open","v1-one"); await tick();
  assert.match(p.transcript(),/Grok 4\.1<\/strong>.*正在阅读/s);
  assert.match(p.el("ex-model").innerHTML,/Grok 4\.7/);
  phase++; await p.poll();
  assert.match(p.transcript(),/data-ex-preview.*<strong>这是片段<\/strong> &lt;img/s);
  assert.doesNotMatch(p.transcript(),/<img src=x>|Grok 4\.7/);
  phase++; await p.poll();
  assert.match(p.transcript(),/Grok 4\.1-2026.*<strong>这是结论<\/strong>.*<ul><li>第一点/s);
  assert.match(p.transcript(),/\*\*请查\*\*/);
  assert.doesNotMatch(p.transcript(),/这是片段|data-ex-preview|data-ex-pending/);
});

test("only verified pages can render clickable citations in the answer, without losing review details", async () => {
  const p = fixture(() => ({ok:true,thread:{...thread,status:"done"},messages:[question,{
    role:"reply",modelLabel:"Grok",requestedModel:"grok",model:"grok-4.1",
    text:"[原页](https://site.example/post) [推测](https://guess.example/x)\n\n> 引文",
    sources:[{title:"原页",verified:true,url:"https://site.example/post"},{title:"待核实",kind:"pending",url:"https://guess.example/x"}],
    checks:[{stage:"inspect",status:"hit",query:"核实"}]
  }]}));
  await p.mount(); p.act("open","v1-one"); await tick();
  const [main, details] = p.transcript().split('<div class="ex-information">');
  assert.match(main,/href="https:\/\/site\.example\/post"/);
  assert.doesNotMatch(main,/href="https:\/\/guess\.example/);
  assert.match(main,/<blockquote>.*引文.*<\/blockquote>/s);
  assert.match(main,/核实来源/);
  assert.match(details,/待复核.*检索记录/s);
});
