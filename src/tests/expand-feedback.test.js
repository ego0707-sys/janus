"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { page, tick } = require("./expand-page");

const thread = { id:"1".repeat(32), status:"done", model:"gpt", title:"查互动" };
const runId = "a".repeat(32), earlier = "b".repeat(32);
const answer = {
  role:"reply", discovery:true, needsSearch:true, runId, text:"核实结果", focus:"评论里贴图求评价",
  criteria:["评论原话"], exclusions:["仅讨论打分"],
  experience:{ skills:["同款比对"], lessons:[{decision:"exclude", title:"旧页", reason:"只有话题相似"}],
    continued:true, seedTitle:"第一次发现" },
  trails:[
    {kind:"same",round:1,hypothesis:"寻找相同手法",query:"求评价"},
    {kind:"variant",round:1,hypothesis:"变体",query:"匿名评分"},
    {kind:"scene",round:2,hypothesis:"互动场景",query:"评论区回图",url:"https://site.test/a",evidence:"<回图>"}
  ],
  sources:[{kind:"original",verified:true,title:"原帖",url:"https://site.test/a"},null,
    {kind:"pending",title:"未核页面",url:"https://other.test/x"}]
};
const key = (index, id = runId) => id + ":" + index;
const actions = (p, action) => p.calls.map(r => r.data).filter(d => d.action === action);
async function open(messages, request = () => ({ok:false})) {
  const p = page(data => {
    if (data.action === "capabilities") return {ok:true,version:"expand-v1",models:["gpt"],web:true,searchMode:"auto"};
    if (data.action === "expand_list") return {ok:true,messages:[]};
    if (data.action === "list") return {ok:true,threads:[thread]};
    if (data.action === "get") return {ok:true,thread,messages};
    return request(data);
  });
  await p.mount(); p.act("open","v1-" + thread.id); await tick();
  return p;
}

test("discovery renders actual directions, prior feedback and lead quotes only on investigation replies", async () => {
  const p = await open([answer]);
  assert.match(p.transcript(),/本轮关注.*评论里贴图求评价.*第一次发现.*判断依据.*评论原话.*排除条件.*仅讨论打分/s);
  assert.match(p.transcript(),/参考 1 条团队经验、1 条个人反馈.*同款比对.*排除 · 旧页 · 只有话题相似/s);
  assert.match(p.transcript(),/已查方向 · 同款、风险新表现、传播与互动场景.*第 2 轮.*追查依据.*&lt;回图&gt;.*评论区回图/s);
  assert.match(p.transcript(),/原帖.*采纳.*排除.*接着查.*待复核.*反馈本轮/s);
  assert.doesNotMatch(p.transcript(),/已采纳|已排除|<回图>/);
  const plain = await open([{...answer, needsSearch:false}, {...answer, discovery:undefined}]);
  assert.doesNotMatch(plain.transcript(),/本轮关注|已查方向|采纳|接着查|个人反馈|反馈本轮/);
  plain.act("keep",key(0)); plain.act("continue",key(-1));
  assert.ok(!plain.el("ex-review").open);
  assert.equal(plain.el("expand-input").value,"");
});

test("作品追查标清跳转来源与核查结果，不能把候选和关键词当成原页链接",async()=>{
  const hops=[
    {via:"page",relation:"series",fromUrl:"https://site.test/a",url:"https://site.test/b",status:"hit",reason:"核实不同原文"},
    {via:"browser",relation:"comment",fromUrl:"https://site.test/b",url:"https://site.test/c",status:"restricted",reason:"需登录"},
    {via:"search",query:"<作品名>",url:"https://site.test/d",status:"miss",reason:"仅题材相似"},
    {via:"page",relation:"__proto__",fromUrl:"https://site.test/a",url:"https://site.test/b",status:"hit",reason:"不应显示"},
    {via:"search",query:"隐藏",url:"javascript:alert(1)",status:"hit"},
    {via:"browser",url:"https://site.test/d",status:"<script>",reason:"隐藏"}
  ];
  const p=await open([{...answer,sources:[],investigation:{intent:"explore",hops},trails:[]}]);
  const t=p.transcript();
  assert.match(t,/作品追查.*同系列.*来源页.*核查页.*命中.*评论引用.*访问受限.*检索定位.*已查未命中.*&lt;作品名&gt;/s);
  assert.doesNotMatch(t,/javascript:alert|<作品名>|不应显示|__proto__/);
});

test("history keeps directions and observations separate and drops retired browser tasks", async () => {
  const investigation={intent:"explore",goal:"核查其他作品",plan:[
    {target:"work",hypothesis:"先找同一系列的作品"},
    {target:"interaction",hypothesis:"检查<回复>的上下文"},
    {target:"__proto__",query:"待调查的备用方向"}
  ],steps:[
    {action:"inspect",reason:"检查起点",observation:{readable:1,comments:0,restricted:2,failed:"<svg>"}},
    {action:"pivot",round:2,reason:"改查作品",query:"<候选>"},
    {action:"browser",reason:"需要启动站内核查"},
    {action:"stop",reason:"结束"}
  ],stopReason:"未核实评论"};
  const p=await open([{...answer,sources:[],investigation,trails:[]}]);
  const t=p.transcript();
  assert.match(t,/<details class="ex-focus"><summary>.*调查计划.*相关作品.*同一系列.*评论互动.*&lt;回复&gt;.*待调查的备用方向.*执行记录.*可读 1 页 · 读到评论 0 页 · 受限 2 项.*转向.*&lt;候选&gt;.*未核实评论/s);
  assert.doesNotMatch(t,/已查方向|站内待办|需要启动站内核查|<回复>|<候选>|<svg>|__proto__/);
});

test("feedback targets the original source index, supports changing and clearing, and never upgrades evidence", async () => {
  const initial = [{index:-1,decision:"keep",reason:"整轮原因"}];
  const p = await open([{...answer,runId:earlier}, {...answer,feedback:initial}], ({index,decision,reason}) =>
    ({ok:true,feedback:decision === "clear" ? initial : [...initial, {index,decision,reason}]}));
  p.act("exclude",key(1));
  assert.ok(!p.el("ex-review").open);
  p.act("exclude",key(2));
  assert.equal(p.el("ex-subject").textContent,"未核页面");
  assert.equal(p.el("ex-exclude")["aria-pressed"],"true");
  for (const reason of ["  ","长".repeat(301)]) {
    p.el("ex-reason").value = reason;
    p.act("save-review");
    assert.match(p.el("ex-review-status").textContent,/300/);
  }
  assert.equal(actions(p,"feedback").length,0);
  p.el("ex-reason").value = "  <仅转载> ";
  p.act("save-review"); p.act("save-review"); await tick();
  assert.deepEqual(actions(p,"feedback"),[{action:"feedback", threadId:thread.id, runId, index:2, decision:"exclude", reason:"<仅转载>"}]);
  assert.equal(p.el("ex-review").open,false);
  assert.equal(p.transcript().split("已排除").length,2);
  assert.match(p.transcript(),/已反馈 1 条/);
  assert.match(p.transcript(),/待复核.*已排除.*&lt;仅转载&gt;.*整轮原因/s);
  p.act("review",key(2));
  assert.equal(p.el("ex-reason").value,"<仅转载>");
  p.act("decision","keep");
  p.el("ex-reason").value = "有互动细节";
  p.act("save-review"); await tick();
  assert.match(p.transcript(),/待复核.*未核页面.*已采纳.*有互动细节/s);
  assert.doesNotMatch(p.transcript().split('<div class="ex-information">')[0],/other.test/);
  p.act("review",key(2)); p.act("clear-review"); await tick();
  assert.deepEqual(actions(p,"feedback").at(-1),{action:"feedback",threadId:thread.id,runId,index:2,decision:"clear",reason:""});
  assert.doesNotMatch(p.transcript(),/有互动细节|&lt;仅转载&gt;/);
  assert.match(p.transcript(),/整轮原因/);
  assert.equal(p.store.size,0);
});

test("switching threads invalidates delayed saves even after reopening the same run", async () => {
  let release;
  const p = await open([answer], () => new Promise(resolve => { release = resolve; }));
  p.act("keep",key(0));
  p.el("ex-reason").value = "旧原因";
  p.act("save-review");
  p.act("new"); p.act("open","v1-" + thread.id); await tick();
  p.act("exclude",key(2));
  p.el("ex-reason").value = "新原因";
  release({ok:true,feedback:[{index:0,decision:"keep",reason:"旧原因"}]});
  await tick();
  assert.equal(p.el("ex-review").open,true);
  assert.equal(p.el("ex-reason").value,"新原因");
  assert.doesNotMatch(p.transcript(),/旧原因/);
  p.el("ex-review").events.cancel({preventDefault(){}});
  assert.equal(p.el("ex-review").open,false);
  assert.equal(p.el("ex-reason").value,"");
});

test("whole investigation feedback works without sources, retains a failed edit and ignores stale account replies", async () => {
  let release, count = 0;
  const p = await open([{...answer,sources:[]}], () => ++count === 1 ? {ok:false,error:"unavailable"} :
    new Promise(resolve => { release = resolve; }));
  p.act("review",key(-1)); p.act("save-review");
  assert.match(p.el("ex-review-status").textContent,/请选择/);
  p.act("decision","exclude");
  p.el("ex-reason").value = "没有落在互动场景";
  p.act("save-review"); await tick();
  assert.equal(p.el("ex-reason").value,"没有落在互动场景");
  assert.match(p.el("ex-review-status").textContent,/重试/);
  assert.equal(actions(p,"feedback")[0].index,-1);
  p.act("save-review");
  p.ui.setUser(""); p.ctx.currentUser = null; await p.mount();
  release({ok:true,feedback:[{index:-1,decision:"exclude",reason:"私密原因"}]});
  await tick();
  assert.ok(!p.el("ex-review").open);
  assert.equal(p.el("ex-reason").value,"");
  assert.doesNotMatch(p.transcript(),/私密原因/);
});

test("continue attaches an editable, removable reference to only this thread and never submits automatically", async () => {
  const p = await open([answer]);
  p.act("continue",key(2,"d".repeat(32))); p.act("continue",key(5));
  assert.equal(p.el("expand-input").value,"");
  p.act("continue",key(0));
  assert.match(p.el("ex-attachments").innerHTML,/原帖/);
  assert.match(p.el("expand-input").value,/沿这条来源继续查/);
  p.act("detach-source");
  assert.equal(p.el("expand-input").value,"");
  p.draft("先核实原话");
  p.act("continue",key(2));
  assert.equal(p.el("expand-input").value,"先核实原话");
  assert.equal(actions(p,"submit").length,0);
  p.act("new"); p.draft("另一个问题"); p.act("send"); await tick();
  const [unrelated] = actions(p,"submit");
  assert.equal("continueRunId" in unrelated || "sourceIndex" in unrelated,false);
  p.act("open","v1-" + thread.id); await tick();
  assert.match(p.el("ex-attachments").innerHTML,/未核页面/);
  p.act("send"); await tick();
  const source = actions(p,"submit").at(-1);
  assert.equal(source.threadId,thread.id);
  assert.equal(source.continueRunId,runId);
  assert.equal(source.sourceIndex,2);
  assert.equal(source.text,"先核实原话");
  assert.doesNotMatch(JSON.stringify(source),/other.test/);
  p.act("continue",key(-1)); p.act("send"); await tick();
  const whole = actions(p,"submit").at(-1);
  assert.equal(whole.sourceIndex,-1);
  assert.notEqual(source.requestId,whole.requestId);
  p.act("detach-source");
  assert.equal(p.el("expand-input").value,"先核实原话");
  p.act("send"); await tick();
  assert.equal("continueRunId" in actions(p,"submit").at(-1),false);
});

test("model output and saved reasons cannot inject markup or executable links into new sections", async () => {
  const text = '<svg onload="bad()">';
  const p = await open([{...answer,focus:text,criteria:[text],experience:{skills:[text],continued:true,seedTitle:text},
    trails:[{kind:"same",hypothesis:text,url:"javascript:bad()",evidence:text,query:text},{kind:"__proto__",query:"ignore"}],
    feedback:[{index:-1,decision:"exclude",reason:text}],sources:[{url:"javascript:bad()",title:text}]}]);
  p.act("continue",key(0));
  const rendered = p.transcript() + p.el("ex-attachments").innerHTML;
  assert.match(rendered,/&lt;svg onload=&quot;/);
  assert.doesNotMatch(rendered,/<svg onload|href="javascript:|ignore|\[object Object\]/);
});
