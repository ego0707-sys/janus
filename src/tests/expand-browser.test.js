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
const transport = result => ({ok:true,json:async()=>result});
async function open({message=answer,uid="one",session=new Map(),restored=false,request,save}={}) {
  const local = [];
  const p = page(data=>{
    if (data.action==="capabilities") return {ok:true,version:"expand-v1",models:["gpt"],web:true,searchMode:"auto"};
    if (data.action==="expand_list") return {ok:true,messages:[]};
    if (data.action==="list") return {ok:true,threads:[thread,other]};
    if (data.action==="get") return data.threadId===thread.id ?
      {ok:true,thread,messages:[{role:"member",text:"找找还有没有其他话术",runId},message]} :
      {ok:true,thread:other,messages:[{role:"reply",text:"其他对话的回答"}]};
    if (data.action==="saveBrowserReport") return save ? save(data) : {ok:true,report:data.report};
    return {ok:false};
  },uid);
  p.ctx.sessionStorage={getItem:k=>session.get(k),setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)};
  p.ctx.fetch=async (target,options)=>{
    const op=target.split("/").at(-1), body=JSON.parse(options.body);
    local.push({op,body,target,options});
    const result = request ? await request(op,body) : report;
    return transport({ok:true,...result});
  };
  await p.mount();
  if (!restored) { p.act("open","v1-"+thread.id); await tick(); }
  return Object.assign(p,{local,session,run:async name=>{ p.act("browser-"+name,runId); await tick(); }});
}
test("a member starts one bounded local request, resumes after login and explicitly chooses to save the preview", async()=>{
  let poll=0;
  const p = await open({request:op=>{
    if (["start","resume"].includes(op)) return {status:"running"};
    if (op==="status" && !poll++) return {status:"login",reason:"抖音要求登录"};
    return report;
  }});
  assert.equal(p.local.length,0);
  assert.match(p.transcript(),/抖音站内核查.*检索词 · 人民大会堂前起舞.*本机独立 Chrome 窗口.*可见评论/s);
  p.act("browser-start",runId);p.act("browser-start",runId);await tick();
  assert.equal(p.local.length,1);
  const {clientId}=p.local[0].body;
  assert.match(clientId,/^[0-9a-f]{32}$/);
  const ids={threadId:thread.id,runId,clientId};
  assert.deepEqual(p.local[0].body,{...ids,query:task.query,urls:[url],bodyOnly:false});
  assert.deepEqual(JSON.parse([...p.session.values()][0]),ids);
  assert.equal(p.timers.size,1);
  await p.poll();
  assert.match(p.transcript(),/等你接管.*官方页面.*按需登录.*确认搜索结果.*选择公开作品.*继续核查.*跳过/s);
  assert.equal(p.timers.size,0);
  await p.run("save");
  assert.equal(cloudSaves(p).length,0);
  await p.run("resume");await p.poll();
  assert.equal(p.timers.size,0);
  assert.match(p.transcript(),/仅本机.*不计入新增.*作品一.*12月12日.*画面中的另一句文案.*一条可见评论.*昨天.*候选二.*保存到本轮/s);
  assert.doesNotMatch(JSON.stringify([...p.session,...p.store,...p.calls]),/一条可见评论|画面中的另一句文案/);
  p.act("browser-save",runId);p.act("browser-save",runId);await tick();
  assert.deepEqual(cloudSaves(p).map(c=>c.data),[{action:"saveBrowserReport",threadId:thread.id,runId,report}]);
  assert.match(p.transcript(),/已保存/);
  assert.doesNotMatch(p.transcript(),/保存到本轮|browser-start/);
  assert.equal(p.session.size,0);
  assert.deepEqual(p.local.map(c=>c.op),["start","status","resume","status","cancel"]);
  for (const {op,body,target,options} of p.local) {
    assert.equal(target,"http://127.0.0.1:17659/janus/"+op);
    assert.equal(options.method,"POST");
    assert.equal(options.headers["Content-Type"],"application/json");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    if (op!=="start") assert.deepEqual(body,ids);
  }
});
test("restoring uses the same scoped identifiers and only requests status; saved history needs no assistant",async()=>{
  const p=await open({request:()=>({status:"running"})});
  await p.run("start");
  const session=p.session;
  const different=await open({session,uid:"two"});
  assert.equal(different.local.length,0);
  const after=await open({session,restored:true});
  assert.deepEqual(after.local.map(c=>c.op),["status"]);
  assert.equal(after.local[0].body.clientId,p.local[0].body.clientId);
  assert.match(after.transcript(),/画面中的另一句文案/);
  assert.equal(cloudSaves(after).length,0);
  await after.run("save");
  for (const browserTask of [task,undefined]) {
    const saved=await open({session,message:{...answer,browserTask,browserReport:report}});
    assert.match(saved.transcript(),/已保存.*不计入新增.*作品一.*一条可见评论/s);
    assert.doesNotMatch(saved.transcript(),/保存到本轮|browser-start/);
    await saved.run("start");
    assert.equal(saved.local.length,0);
  }
});
test("only exact Douyin works are accepted, task flags and displayed fields are the entire save payload",async()=>{
  const bad="https://www.douyin.com.evil.example/video/111111111111";
  const message={...answer,browserTask:{...task,bodyOnly:true}};
  const p=await open({message,request:()=>({...report,firstPartyToken:"hidden",
    results:[{...report.results[0],title:'<img src=x onerror="evil">',text:"正".repeat(481),extra:"hidden"},
      {url:bad,title:"bad",text:"unauthorized"},{url:"javascript:alert(1)",text:"bad"}],
    candidates:[{url:bad,title:"bad"},{url,title:"重复链接"},...report.candidates]})});
  await p.run("start");
  assert.equal(p.local[0].body.bodyOnly,true);
  assert.match(p.transcript(),/&lt;img src=x onerror=&quot;evil&quot;&gt;/);
  assert.doesNotMatch(p.transcript(),/重复链接|javascript:|<img src=x|一条可见评论|unauthorized|evil\.example/);
  await p.run("save");
  const [{data}]=cloudSaves(p);
  assert.equal(data.report.results[0].text.length,480);
  assert.deepEqual(data.report.results[0].comments,[]);
  assert.deepEqual(data.report.candidates,report.candidates);
  assert.doesNotMatch(JSON.stringify(data),/unauthorized|javascript:|hidden|一条可见评论|clientId/);
  for (const browserTask of [undefined,{...task,urls:[bad]},{...task,urls:[url+"?token=abc"]},{...task,query:"词".repeat(65)}]) {
    const invalid=await open({message:{...answer,browserTask}});
    assert.doesNotMatch(invalid.transcript(),/抖音站内核查/);
    await invalid.run("start");
    assert.equal(invalid.local.length,0);
  }
});
test("skipping login closes the helper; a partial page can only be saved when requested",async()=>{
  const p=await open({request:()=>({...report,status:"login"})});
  await p.run("start");await p.run("skip");
  assert.deepEqual(p.local.map(c=>c.op),["start","cancel"]);
  assert.match(p.transcript(),/访问受限.*已跳过接管.*保存到本轮/s);
  assert.equal(cloudSaves(p).length,0);
  await p.run("save");
  assert.equal(cloudSaves(p)[0].data.report.status,"restricted");
  const empty=await open({request:()=>({status:"login"})});
  await empty.run("start");await empty.run("skip");
  assert.match(empty.transcript(),/已跳过接管/);
  assert.doesNotMatch(empty.transcript(),/保存到本轮/);
  assert.equal(empty.session.size,0);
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
  assert.match(rest,/<blockquote>\*\*标题里的原话\*\*<\/blockquote>.*&lt;img src=x&gt;.*抖音站内核查.*一条可见评论/s);
  assert.doesNotMatch(rest,/无出处|不安全链接|无效文章|空引文|<img src=x|javascript:/);
  assert.equal(p.local.length,0);
  const empty=await open({message:{...answer,browserTask:undefined,wordingLeads:[{url:article,phrases:[]}]}});
  assert.doesNotMatch(empty.transcript(),/公开文章转述|抖音站内核查/);
});
test("offline and busy responses never claim a miss, retries preserve the preview if the cloud write fails",async()=>{
  let n=0, attempts=0;
  const p=await open({request:()=>{
    if (++n===1) throw Error("offline");
    if (n===2) return {ok:false,error:"busy"};
    return {...report,status:"restricted"};
  },save:data=>++attempts===1 ? {ok:false,error:"unavailable"} : {ok:true,report:data.report}});
  await p.run("start");
  assert.match(p.transcript(),/启动核查助手.*重试/s);
  assert.doesNotMatch(p.transcript(),/未命中|保存到本轮/);
  await p.run("retry");
  assert.match(p.transcript(),/另一项核查/);
  await p.run("start");await p.run("save");
  assert.match(p.transcript(),/访问受限.*一条可见评论.*未能确认保存/s);
  await p.run("save");
  assert.match(p.transcript(),/已保存/);
  assert.equal(attempts,2);
});
test("completed empty checks can be saved, while empty failures release the assistant for a retry",async()=>{
  for (const status of ["done","restricted","failed"]) {
    const p=await open({request:()=>({status,results:[],candidates:[]})});
    await p.run("start");
    assert.equal(cloudSaves(p).length,0);
    if (status==="done") {
      assert.match(p.transcript(),/未返回候选作品/);
      await p.run("save");
      assert.equal(cloudSaves(p).length,1);
    } else {
      assert.match(p.transcript(),/重新核查/);
      assert.doesNotMatch(p.transcript(),/保存到本轮/);
    }
    assert.deepEqual(p.local.map(c=>c.op),["start","cancel"]);
  }
});
test("a delayed save stays attached to the original run after switching threads",async()=>{
  let release;
  const p=await open({save:()=>new Promise(resolve=>{release=resolve;})});
  await p.run("start");
  p.act("browser-save",runId);
  p.act("open","v1-"+other.id);await tick();
  release({ok:true,report});await tick();
  assert.deepEqual(p.local.map(c=>c.op),["start","cancel"]);
  assert.equal(cloudSaves(p)[0].data.threadId,thread.id);
  assert.match(p.transcript(),/其他对话的回答/);
  assert.doesNotMatch(p.transcript(),/已保存|一条可见评论/);
});
test("cancel, navigation and sign-out clear polling and cannot leak a late local page",async()=>{
  for (const route of ["cancel","switch","logout","leave"]) {
    let finish;
    const p=await open({request:op=>op==="start" ? {status:"running"} :
      op==="cancel" ? {status:"cancelled"} : new Promise(resolve=>{finish=resolve;})});
    await p.run("start");
    const result=p.poll();
    if (route==="cancel") await p.run("cancel");
    if (route==="switch") p.act("open","v1-"+other.id);
    if (route==="logout") { p.ui.setUser(""); p.ctx.currentUser=null; await p.mount(); }
    if (route==="leave") p.ui.leave();
    finish(report);await result;
    assert.deepEqual(p.local.map(c=>c.op),["start","status","cancel"]);
    assert.equal(p.timers.size,0);
    assert.equal(p.session.size,0);
    assert.equal(cloudSaves(p).length,0);
    assert.doesNotMatch(p.transcript(),/一条可见评论|画面中的另一句文案/);
  }
});
