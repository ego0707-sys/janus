"use strict";

// Real template and button handlers. Both transports are fixtures. No Chrome session,
// loopback connection, CloudBase account or Douyin page is used by these tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const { page, tick } = require("./expand-page");
const thread = { id:"1".repeat(32), model:"gpt", status:"done", title:"查其他话术" };
const other = { ...thread, id:"2".repeat(32), title:"其他对话" };
const runId = "a".repeat(32), url = "https://www.douyin.com/video/1234567890123456789";
const second = "https://www.douyin.com/note/2345678901234567890";
const task = { query:"人民大会堂前起舞", urls:[url], bodyOnly:false, ignored:"internal" };
const answer = {role:"reply",text:"尚未核实其他话术。",runId,browserTask:task};
const report = {status:"done",reason:"已读公开正文",results:[
  {url,title:"作品一",text:"画面中的另一句文案",time:"12月12日",comments:[{text:"一条可见评论",time:"昨天"}]}],
  candidates:[{url:second,title:"候选二"}]};
const cloudSaves = p => p.calls.filter(c=>c.data.action === "saveBrowserReport");
const saved = {...answer,requestedModel:"gpt",browserReport:report};
async function open({message=answer,question={},uid="one",session=new Map(),restored=false}={}) {
  const local = [], storage = [];
  const p = page(data=>{
    if (data.action==="capabilities") return {ok:true,version:"expand-v1",models:["gpt"],web:true,
      searchMode:"auto",stationReview:true,browserFollowup:true};
    if (data.action==="expand_list") return {ok:true,messages:[]};
    if (data.action==="list") return {ok:true,threads:[thread,other]};
    if (data.action==="get") return data.threadId===thread.id ?
      {ok:true,thread,messages:[{role:"member",text:"找找还有没有其他话术",runId,...question},message]} :
      {ok:true,thread:other,messages:[{role:"reply",text:"其他对话的回答"}]};
    return {ok:false};
  },uid);
  p.ctx.sessionStorage={
    getItem(k){storage.push(k);return session.get(k);},
    setItem(k,v){storage.push(k);session.set(k,v);},
    removeItem(k){storage.push(k);session.delete(k);}
  };
  p.ctx.fetch=async target=>{local.push(target);return {ok:false};};
  await p.mount();
  if (!restored) {p.act("open","v1-"+thread.id);await tick();}
  return Object.assign(p,{local,storage});
}

const retired=/data-ex="browser-|打开抖音|本机助手|站内专用检索词|带回结果|等你接管|扫码登录|更多核查方式|换设备继续|保存到本轮/;
test("旧任务与旧服务能力不再产生助手请求、登录或手动接管入口",async()=>{
  for (const mode of ["exact","explore"]) {
    const browserTask={...task,mode,query:"站内专用检索词"};
    const p=await open({message:{...answer,needsSearch:true,discovery:true,browserTask}});
    assert.match(p.transcript(),/尚未核实/);
    assert.doesNotMatch(p.transcript(),retired);
    const draft="在公开材料中找其他例子";
    p.draft(draft);
    for (const name of ["start","resume","save","transfer","follow","cancel","collect","station"]) p.act("browser-"+name,runId);
    await tick();
    assert.equal(p.el("expand-input").value,draft);
    assert.equal(p.logins(),0);
    assert.equal(p.timers.size,0);
    assert.equal(p.local.length,0);
    assert.equal(cloudSaves(p).length,0);
    p.act("send");await tick();
    const submitted=p.calls.find(c=>c.data.action==="submit").data;
    assert.equal(submitted.text,draft);
    assert.doesNotMatch(JSON.stringify(submitted),/browser|handoff|stationReview|站内专用检索词/i);
  }
});

test("历史会话标识不再自动恢复或激活任务，包括切换账号和退出",async()=>{
  const record=JSON.stringify({threadId:thread.id,runId,clientId:"1".repeat(32)});
  const session=new Map([["janus.expand.browser.v1.one",record]]);
  for (const uid of ["one","two"]) {
    const p=await open({session,uid,restored:true});
    assert.equal(p.calls.some(c=>c.data.action==="get"),false);
    p.act("open","v1-"+thread.id);await tick();
    p.ui.leave();
    p.ctx.currentUser=null;p.ui.setUser(null);
    await tick();
    assert.deepEqual(p.storage,[]);
    assert.deepEqual(p.local,[]);
    assert.equal(p.timers.size,0);
    assert.doesNotMatch(JSON.stringify(p.calls),/handoff|saveBrowserReport/);
  }
});

test("已保存材料可只读回看，按原轮次展示，旧报告不进入新问题",async()=>{
  for (const browserTask of [task,undefined]) {
    const p=await open({message:{...saved,browserTask}});
    assert.match(p.transcript(),/<details class="ex-browser">.*已保存.*不计入新增.*作品一.*一条可见评论.*候选二/s);
    assert.doesNotMatch(p.transcript(),retired);
    p.act("browser-follow",runId);
    assert.equal(p.el("expand-input").value,"");
    p.draft("继续查相关的公开页面");
    p.act("send");await tick();
    assert.ok(p.calls.some(c=>c.data.action==="submit"));
    assert.doesNotMatch(JSON.stringify(p.calls),/一条可见评论|候选二|browserReport/i);
    assert.deepEqual(p.local,[]);
  }
  const mismatch=await open({message:saved,question:{runId:"b".repeat(32)}});
  assert.doesNotMatch(mismatch.transcript(),/已保存的站内材料|一条可见评论/);
  for (const status of ["running","login","cancelled"]) {
    const p=await open({message:{...answer,browserReport:{...report,status,reason:"扫码登录"}}});
    assert.doesNotMatch(p.transcript(),retired);
    assert.doesNotMatch(p.transcript(),/已保存的站内材料|一条可见评论/);
  }
});

test("历史报告依旧过滤非作品链接、受限内容及未授权字段",async()=>{
  const mixed={...report,status:"restricted",reason:"请扫码登录",results:[
    {...report.results[0],text:"<script>转录</script>",visuals:[
      {kind:"frame",text:"画面文字"},{kind:"commentImage",text:"评论配图原文"}],
      related:[{url:second,relation:"comment",title:"评论指向"},
        {url:"https://douyin.com.example/note/12345678901",relation:"reference",title:"假链接"}]},
    {url:"javascript:alert(1)",text:"伪造作品"}],candidates:[],covers:[{url:second,text:"主图摘录"}]};
  for (const textOnly of [false,true]) for (const bodyOnly of [false,true]) {
    const browserTask={...task,mode:"explore",textOnly,bodyOnly};
    const p=await open({message:{...saved,browserTask,browserReport:mixed}});
    const html=p.transcript();
    assert.match(html,/访问受限.*&lt;script&gt;转录&lt;\/script&gt;/s);
    assert.doesNotMatch(html,/扫码登录|假链接|伪造作品|<script>|javascript:/);
    assert.equal(html.includes("画面文字"),!textOnly);
    assert.equal(html.includes("主图摘录"),!textOnly);
    assert.equal(html.includes("一条可见评论"),!bodyOnly);
    assert.equal(html.includes("评论指向"),!bodyOnly);
    assert.equal(html.includes("评论配图原文"),!bodyOnly&&!textOnly);
  }
});

test("wording leads are attributed quotations, separate from both verified sources and Douyin readings",async()=>{
  const article="https://news.example/reprint?article=2&lang=zh";
  const p=await open({message:{...answer,text:"[文章]("+article+")",wordingLeads:[
    {url:article,title:"公开报道 <转载>",checkedAt:"12月16日",phrases:["**标题里的原话**","<img src=x>"]},
    {url:"javascript:alert(1)",title:"无效文章",phrases:["无出处"]},
    {url:"https://member:pass@news.example",title:"不安全链接",phrases:["无出处"]},
    {url:article,title:"空引文",phrases:["",{}]}
  ],browserReport:report}});
  const [main,rest]=p.transcript().split('<div class="ex-wording">');
  assert.doesNotMatch(main,/核实来源|href="https:\/\/news\.example/);
  assert.match(rest,/公开文章转述 · 尚未核对原帖，不计新增.*href="https:\/\/news\.example\/reprint\?article=2&amp;lang=zh".*公开报道 &lt;转载&gt;.*查阅于 12月16日/s);
  assert.match(rest,/<blockquote>\*\*标题里的原话\*\*<\/blockquote>.*&lt;img src=x&gt;.*已保存的站内材料.*一条可见评论/s);
  assert.doesNotMatch(rest,/无出处|不安全链接|无效文章|空引文|<img src=x|javascript:/);
  assert.equal(p.local.length,0);
  const empty=await open({message:{...answer,browserTask:undefined,wordingLeads:[{url:article,phrases:[]}]}});
  assert.doesNotMatch(empty.transcript(),/公开文章转述|已保存的站内材料/);
});

test("public page image text remains a single pending excerpt with a reviewable source, outside verified citations",async()=>{
  const imageText="配图中的待核原句";
  const message={...answer,browserTask:undefined,sources:[{url,title:"公开来源",verified:false,kind:"pending",
    imageText,evidence:"原页配图文字（待人工复查）"+imageText,evidenceRunId:runId,evidenceIndex:0}]};
  const p=await open({message});
  assert.equal(p.transcript().split(imageText).length,2);
  assert.match(p.transcript(),/待复核.*公开来源.*原页配图文字（待人工复查）.*data-ex="photos"/s);
  assert.doesNotMatch(p.transcript(),/核实来源|已核实原帖|抖音站内核查/);
});

test("the selected search mode, comment excerpts and decision history are scoped and escaped",async()=>{
  const message={...answer,needsSearch:true,discovery:true,browserTask:{...task,mode:"explore"},
    investigation:{intent:"explore",goal:"不同表达",steps:[{action:"sample",reason:"不同来源的评论"},
      {action:"pivot",reason:"发现新表达",query:"<svg>",url,evidence:"评论摘录"}],
      appliedMethods:["先看回复"],stopReason:"未发现新信息"},
    experience:{skills:["先看回复"],methods:[{name:"先看回复",actions:["comments"],reason:"方法适用",kept:1},
      {name:"未采用的做法",actions:["cross"],reason:"无效说明"}]},
    commentLeads:[{url,phrases:["<script>评论摘录"]}]};
  const p=await open({message});
  assert.match(p.transcript(),/探索变体.*采用的方法.*先看回复.*抽查评论.*采纳了 1 次.*不同来源的评论.*转向.*&lt;svg&gt;.*未发现新信息/s);
  assert.match(p.transcript(),/原页评论摘录 · 关联待复核，不计新增.*&lt;script&gt;评论摘录/s);
  assert.doesNotMatch(p.transcript(),/无效说明|<script>评论摘录/);
  assert.equal(p.local.length,0);
  assert.doesNotMatch(p.transcript(),retired);
});

test("历史覆盖数和摘录分开展示，保留原评论位置",async()=>{
  const browserTask={...task,mode:"explore"};
  const sample={...report,queries:[task.query],coverage:{works:30,comments:2400,frames:86,private:"不传"},
    coverStats:{seen:100,read:79,duplicates:9},covers:[{url:second,text:"搜索主图摘录"}],
    results:[{...report.results[0],comments:[{text:"现场的另一种说法",position:"评论 100 · 回复 99",raw:"不传"}],
      visuals:[{kind:"frame",text:"画面另一行文字"}]}]};
  const view=await open({message:{...saved,browserTask,browserReport:sample}});
  assert.match(view.transcript(),/本机查看 30 条作品、2400 条评论、86 处画面文字。筛选后保留 1 条作品、1 条评论、1 处画面文字。/);
  assert.match(view.transcript(),/查看主图 100 张 · 读到文字 79 张 · 重复 9 张 · 保留 1 张摘录/);
  assert.match(view.transcript(),/不计入新增.*评论 100 · 回复 99.*现场的另一种说法/s);
  assert.doesNotMatch(view.transcript(),/不传|2400 条新增/);
  assert.doesNotMatch(view.transcript(),retired);
});

test("覆盖数字与任务范围冲突或超过上限时不采用，旧报告不能虚增精确检索数量",async()=>{
  const forged={...report,coverStats:{seen:100,read:70,duplicates:10},
    results:[{...report.results[0],comments:[{text:"其他说法",position:"评论 101"}]}]};
  for (const [mode,coverage] of [["explore",{works:31,comments:99}],["explore",{works:1,comments:101}],
    ["explore",{works:1,comments:1,frames:6}],["exact",{works:1,comments:1}]]) {
    const browserTask={...task,mode,urls:[]};
    const p=await open({message:{...saved,browserTask,browserReport:{...forged,coverage}}});
    assert.doesNotMatch(p.transcript(),/本机查看|查看主图 100|评论 101/);
  }
  const taskOnly={...task,mode:"explore",textOnly:true,bodyOnly:true};
  const page=await open({message:{...saved,browserTask:taskOnly,browserReport:{...report,coverage:{works:3,comments:0,frames:0}}}});
  assert.match(page.transcript(),/本机查看 3 条作品。筛选后保留 1 条作品。/);
  assert.doesNotMatch(page.transcript(),/一条可见评论|0 条评论|画面文字/);
});

test("复盘仅在折叠的调查记录展示，实际调整和下次建议分开并转义",async()=>{
  const message={...answer,discovery:true,needsSearch:true,investigation:{intent:"explore",goal:"找新作品"},
    debrief:{summary:"没有可用候选<svg>",next:{reason:"考虑其他公开来源"},applied:{reason:"优先查公开原作"}}};
  const p=await open({message});
  assert.match(p.transcript(),/<details class="ex-focus">[^]*?本轮复盘.*没有可用候选&lt;svg&gt;.*本轮调整 · 优先查公开原作.*建议下次 · 考虑其他公开来源.*?<\/details>/s);
  assert.doesNotMatch(p.transcript(),/没有可用候选<svg>/);
});
