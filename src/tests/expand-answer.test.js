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

test("等待时只展示进度，不渲染草稿，最终答复按本轮版本展示 Markdown", async () => {
  let phase = 0;
  const p = fixture(() => {
    if (phase === 0) return {ok:true,thread:{...thread,progress:"正在阅读你的问题…"},messages:[question]};
    if (phase === 1) return {ok:true,thread:{...thread,preview:"**这是片段** <img src=x>",progress:"正在回答…"},messages:[question]};
    return {ok:true,thread:{...thread,status:"done"},messages:[question,
      {role:"reply",requestedModel:"grok",model:"grok-4.1-2026",text:"**这是结论**\n\n- 第一点\n- 第二点"}]};
  });
  await p.mount(); p.act("open","v1-one"); await tick();
  assert.match(p.transcript(),/红孩子.*正在阅读/s);
  assert.doesNotMatch(p.transcript(),/Grok|grok-4/);
  assert.match(p.el("ex-model").innerHTML,/Grok 4\.7/);
  phase++; await p.poll();
  assert.match(p.transcript(),/正在整理答复/);
  assert.doesNotMatch(p.transcript(),/data-ex-preview|这是片段|img src=x|Grok/);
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
  assert.match(details,/待复核.*待核实/s);
  assert.doesNotMatch(p.transcript(),/检索记录|调查依据/);
});

test("未知进度文本和预览均不向对话输出内部计划，已知阶段只报告实际核查量",async()=>{
  let progress="内部检索词 · 不该显示";
  const p=fixture(()=>({ok:true,thread:{...thread,progress,preview:"还没有确认的草稿"},messages:[question]}));
  await p.mount();p.act("open","v1-one");await tick();
  assert.match(p.transcript(),/正在处理/);
  assert.doesNotMatch(p.transcript(),/内部检索词|草稿|grok/i);
  progress="正在核对 3 个公开页面…";await p.poll();
  assert.match(p.transcript(),/正在核对 3 个公开页面/);
  assert.doesNotMatch(p.transcript(),/已核实|草稿|grok/i);
});

test("经验分享仅给系统生成的总结显示指定来源标识，保留普通成员的来源",()=>{
  const {html}=require("./expand-page");
  const source=html.slice(html.indexOf("    function skillSourceLabel("),html.indexOf("    function skillListMeta("));
  const label=require("node:vm").runInNewContext(source+"\nskillSourceLabel");
  const auto={id:"agent_loop_v1_comments",authorName:"Agent 总结"};
  assert.equal(label(auto),"Agent 总结");
  for(const patch of [{id:"sk_manual"},{postId:"post"},{id:[auto.id]},{id:"agent_loop_v1_1"},{authorName:"林",sourceLabel:"Agent 总结"}])
    assert.equal(label({...auto,...patch}),"成员分享");
  assert.equal(label({authorName:"林"}),"根据林的经验整理");
  assert.equal(label({sourceLabel:"编辑整理"}),"编辑整理");
});

test("经验分享仅给无个人投稿的版本化内置技能显示系统标记",()=>{
  const {html}=require("./expand-page");
  const source=html.slice(html.indexOf("    function skillSourceLabel("),html.indexOf("    function skillListMeta("));
  const label=require("node:vm").runInNewContext(source+"\nskillSourceLabel");
  const item={authorName:"系统内置",id:"system_method_music-v2"};
  assert.equal(label(item),"系统内置");
  for(const patch of [{postId:"post"},{id:"sk_member"},{id:[item.id]},{authorName:"普通成员",sourceLabel:"系统内置"}])
    assert.equal(label({...item,...patch}),"成员分享");
});
