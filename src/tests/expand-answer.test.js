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

const ask={...question,runId:"1".repeat(32),text:"这本书名用的是哪个字？"};
const answer={role:"reply",kind:"reply",model:"grok-4.1",requestedModel:"grok",question:true,synthesized:true,
  needsSearch:true,discovery:false,text:"用的是**晴**字。",sources:[],citations:[{url:"https://books.test/a",title:"出版社书目"}]};

test("查证与整理时只显示真实当前状态，普通答复不套扩线操作或过程标签",async()=>{
  let progress="正在查证公开资料…";
  const p=fixture(()=>progress ?
    {ok:true,thread:{...thread,progress,activity:["plan","inspect","compose"],preview:"未完成的草稿"},messages:[ask]} :
    {ok:true,thread:{...thread,status:"done"},messages:[ask,answer]});
  await p.mount();p.act("open","v1-one");await tick();
  assert.match(p.transcript(),/正在查证公开资料…/);
  assert.doesNotMatch(p.transcript(),/ex-actions-live|未完成的草稿|调查|线索|核对证据/);
  progress="正在整理答复…";await p.poll();
  assert.match(p.transcript(),/正在整理答复…/);
  assert.doesNotMatch(p.transcript(),/ex-actions-live|调查|线索|查证公开资料/);
  progress="";await p.poll();
  const body=p.transcript();
  assert.match(body,/data-ex-final><p>用的是<strong>晴<\/strong>字。.*href="https:\/\/books.test\/a".*出版社书目/s);
  assert.deepEqual(body.match(/data-ex="[^"]+"/g),['data-ex="copy"','data-ex="reuse"']);
  assert.doesNotMatch(body,/ex-actions-live|正在整理|发现|新增|核实来源|接着查|待复核|调查|反馈|检索/);
});

test("普通问答只允许本轮少量有效引用跳转，去重正文引用，不复用扩线来源或加载图片",async()=>{
  const row={...answer,runId:ask.runId,text:"[书目](https://books.test/a) [未引用](https://guess.test/z) ![封面](https://extra.test/b)",
    sources:[{kind:"original",verified:true,url:"https://guess.test/z",title:"误传来源",evidenceIndex:0,evidenceRunId:ask.runId}],
    guidance:{summary:"多余的业务标签"},checks:[{query:"内部检索词"}],stats:{verified:9},
    commentLeads:[{url:"https://guess.test/x",phrases:["无关摘录"]}],
    citations:[null,{url:["https://array.test"]},{url:"javascript:alert(1)"},{url:"file:///tmp/test"},
      {url:"https://user:pw@secrets.test/x"},{url:"https://x.test/ bad"},...answer.citations,
      {url:"https://BOOKS.test/a",title:"相同链接"},{url:"https://extra.test/b",title:"插图 <img onerror=bad>"},
      {url:"https://www.author.test/info"},{url:"https://four.test/c",title:"更多页面"}]};
  const p=fixture(()=>({ok:true,thread:{...thread,status:"done"},messages:[ask,row]}));
  await p.mount();p.act("open","v1-one");await tick();
  const body=p.transcript();
  assert.equal((body.match(/<a href=/g)||[]).length,3);
  assert.equal((body.match(/target="_blank" rel="noopener noreferrer"/g)||[]).length,3);
  assert.match(body,/href="https:\/\/books.test\/a"[^>]*>书目<\/a>/);
  assert.match(body,/href="https:\/\/extra.test\/b".*插图 &lt;img onerror=bad&gt;.*href="https:\/\/www.author.test\/info".*author.test/s);
  assert.doesNotMatch(body,/出版社书目|相同链接|href="https:\/\/guess|<img|javascript:|file:|secrets.test|array.test|four.test|更多页面/);
  assert.doesNotMatch(body,/误传来源|多余的业务标签|内部检索词|无关摘录|ex-information|ex-findings|ex-actions/);
  assert.equal(p.calls.some(c=>c.data.action==="attachments"),false);
  p.act("continue",ask.runId+":-1");p.act("review",ask.runId+":-1");
  assert.equal(p.el("ex-attachments").innerHTML,"");
  assert.ok(!p.el("ex-review").open);
});

test("普通答复复制正文、重编问题，后续追问沿用原会话，不伪造扩线接续或沿用上轮引用",async()=>{
  const messages=[ask,answer];
  const p=fixture(data=>{
    if (data.action==="submit") messages.push({...ask,text:data.text,runId:"2".repeat(32)},
      {...answer,needsSearch:false,citations:[],text:"晴天的晴。"});
    return {ok:true,thread:{...thread,status:"done"},messages};
  });
  await p.mount();p.act("open","v1-one");await tick();
  let copied;
  p.ctx.navigator={clipboard:{writeText:async value=>{copied=value;}}};
  const button={dataset:{ex:"copy",value:"1"},parentElement:{querySelector:()=>({})}};
  p.ui.action({preventDefault(){},target:{closest:selector=>selector==="[data-ex]"?button:null}});
  await tick();
  assert.equal(copied,answer.text);
  p.act("reuse","0");assert.equal(p.el("expand-input").value,ask.text);
  p.draft("是哪个词里的字？");p.act("send");await tick();
  const sent=p.calls.find(c=>c.data.action==="submit").data;
  assert.equal(sent.text,"是哪个词里的字？");
  assert.equal(sent.threadId,thread.id);
  assert.equal(sent.continueRunId,undefined);
  assert.equal(sent.sourceIndex,undefined);
  assert.doesNotMatch(JSON.stringify(sent),/出版社书目|books.test|晴/);
  const last=p.transcript().split('<article class="ex-turn">').at(-1);
  assert.match(last,/晴天的晴。/);
  assert.doesNotMatch(last,/ex-source-links|books.test|已核实|补充证据|接着查/);
});

test("图片与报道一起提问，发送、等待、正式答复、恢复和复制都不需要切换模式",async()=>{
  const article="https://news.test/local/park", image="data:image/jpeg;base64,b2s=";
  const message={...ask,text:"对比图片和这篇报道，公园哪天重新开放？ "+article,hasImage:true};
  const result={...answer,text:"定于**周六**重新开放，海报和报道一致。",citations:[{url:article,title:"公园开放时间调整"}]};
  const t={...thread,id:"f".repeat(32),title:"开放时间"};
  const progress=["正在阅读你的问题…","正在查证公开资料…","正在阅读你提供的网页…","正在回答…"];
  let phase=0;
  const reply=event=>{
    switch(event.action) {
      case "capabilities": return {...cap,modelOptions:[{...cap.modelOptions[0],imageSearch:true}]};
      case "expand_list": return {ok:true,messages:[]};
      case "list": return {ok:true,threads:phase===progress.length?[{...t,status:"done"}]:[]};
      case "submit": return {ok:true,thread:{...t,status:"queued"},messages:[message]};
      case "execute": return {ok:true,thread:t,messages:[message]};
      case "get": return phase===progress.length ? {ok:true,thread:{...t,status:"done"},messages:[message,result]} :
        {ok:true,thread:{...t,progress:progress[phase],activity:["plan","inspect","compose"],
          preview:'{"summary":"未确认的草稿","queries":["内部计划"]}'},messages:[message]};
      case "attachments": return {ok:true,images:[image]};
      default: return {ok:false};
    }
  };
  const p=page(reply);
  await p.mount();
  assert.equal(p.el("expand-input").placeholder,"输入问题、粘贴链接或上传图片");
  p.ui.attach({files:[{type:"image/jpeg",data:image,size:40}]});await tick();
  p.draft(message.text);
  assert.match(p.el("ex-image-scope").textContent,/读图无需勾选/);
  assert.equal(p.el("ex-image-search").checked,false);
  p.act("send");await tick();
  const sent=p.calls.find(c=>c.data.action==="submit").data;
  assert.equal(sent.text,message.text);
  assert.deepEqual(sent.images,[image]);
  assert.equal(sent.searchWeb,"auto");
  assert.equal(sent.searchUploadedImages,undefined);
  assert.match(p.transcript(),/等待处理/);
  const noReport=/调查|新增样本|复核|采纳|排除|追查|线索|内部计划|未确认的草稿|queries|summary/;
  for (;phase<progress.length;phase++) {
    await p.poll();
    assert.doesNotMatch(p.transcript(),noReport);
    assert.match(p.transcript(),/data-ex-pending/);
    assert.ok(p.transcript().includes(progress[phase]==="正在回答…"?"正在整理答复…":progress[phase]));
  }
  await p.poll();
  const body=view=>view.transcript().split('<article class="ex-turn">').at(-1);
  assert.doesNotMatch(p.transcript(),noReport);
  assert.match(body(p),/定于<strong>周六<\/strong>重新开放.*href="https:\/\/news.test\/local\/park".*公园开放时间调整/s);
  const restored=page(reply);
  await restored.mount();restored.act("open","v1-"+t.id);await tick();
  assert.equal(body(restored),body(p));
  assert.match(restored.transcript(),/查看所附图片/);
  assert.equal(restored.calls.some(c=>c.data.action==="attachments"),false);
  restored.act("photos",message.runId+":-1");await tick();
  assert.equal(restored.el("img").src,image);
  let copied;
  restored.ctx.navigator={clipboard:{writeText:async value=>{copied=value;}}};
  const button={dataset:{ex:"copy",value:"1"},parentElement:{querySelector:()=>({})}};
  restored.ui.action({preventDefault(){},target:{closest:selector=>selector==="[data-ex]"?button:null}});
  await tick();
  assert.equal(copied,result.text);
});

test("同一对话恢复时逐轮区分调查和普通答复，旧证据及其点击位置不变",async()=>{
  const previous="3".repeat(32);
  const messages=[
    {role:"member",text:"找其他绘本",runId:previous},
    {role:"reply",kind:"reply",runId:previous,discovery:true,needsSearch:true,text:"旧轮次",
      investigation:{intent:"explore"},sources:[null,{kind:"original",verified:true,title:"另一部绘本",
        url:"https://books.test/other",evidence:"山谷里有一盏灯。"}]},
    ask,answer
  ];
  const p=fixture(()=>({ok:true,thread:{...thread,status:"done"},messages}));
  await p.mount();p.act("open","v1-one");await tick();
  const [,past,last]=p.transcript().split('<article class="ex-turn">');
  assert.match(past,/核实了 1 条新增样本.*另一部绘本.*href="https:\/\/books.test\/other".*山谷里有一盏灯。/s);
  assert.ok(past.includes('data-ex="keep" data-value="'+previous+':1"'));
  assert.match(last,/用的是<strong>晴<\/strong>字。.*出版社书目/s);
  assert.doesNotMatch(last,/另一部绘本|反馈|追查|核实了|新增|采纳|排除/);
  p.act("continue",previous+":1");
  assert.match(p.el("ex-attachments").innerHTML,/另一部绘本/);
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
