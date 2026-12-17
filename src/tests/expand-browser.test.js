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
async function open({message=answer,question={},uid="one",session=new Map(),restored=false,request,save,cap={},submit}={}) {
  const local = [];
  const p = page(data=>{
    if (data.action==="capabilities") return {ok:true,version:"expand-v1",models:["gpt"],web:true,searchMode:"auto",...cap};
    if (data.action==="expand_list") return {ok:true,messages:[]};
    if (data.action==="list") return {ok:true,threads:[thread,other]};
    if (data.action==="get") return data.threadId===thread.id ?
      {ok:true,thread,messages:[{role:"member",text:"找找还有没有其他话术",runId,...question},message]} :
      {ok:true,thread:other,messages:[{role:"reply",text:"其他对话的回答"}]};
    if (data.action==="saveBrowserReport") return save ? save(data) : {ok:true,report:data.report};
    if (data.action==="submit" && submit) return submit(data);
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
const searchUrl = q => "https://www.douyin.com/search/"+encodeURIComponent(q);
function officialLinks(p) {
  const section = p.transcript().match(/<div class="ex-douyin-row">[\s\S]*?<\/div>(?:\s*<details class="ex-douyin-options">[\s\S]*?<\/details>)?/)?.[0];
  if (!section) return [];
  assert.match(section,/class="ex-douyin-open"[^>]+>打开抖音<\/a>/);
  assert.ok(section.includes('data-ex="browser-collect" data-value="'+runId+'">带回结果</button>'));
  const anchors=[...section.matchAll(/<a ([^>]+)>/g)];
  return anchors.map(([,attrs])=>{
    assert.match(attrs,/target="_blank"/);
    assert.match(attrs,/rel="noopener noreferrer"/);
    assert.match(attrs,/referrerpolicy="no-referrer"/);
    assert.doesNotMatch(attrs,/data-ex=|\bon\w+=|127\.0\.0\.1|localhost|\bping=/i);
    return attrs.match(/href="([^"]+)"/)[1];
  });
}
test("官网链接无需助手，首词与各备选词在独立原生链接中，登录和结果不会自动同步",async()=>{
  const queries=["夜市 灯笼","当地集市 配图","夜市「演出」"];
  const p=await open({message:{...answer,browserTask:{query:queries[0],queries,mode:"explore",urls:[url,second]}}});
  assert.deepEqual(officialLinks(p),[...queries.map(searchUrl),url,second]);
  assert.match(p.transcript(),/ex-douyin-options">.*检索词 · 当地集市 配图.*检索词 · 夜市「演出」/s);
  assert.match(p.transcript(),/登录状态不会同步给助手.*仍待核实.*用本机助手核查/s);
  const count=p.calls.length;
  assert.equal(p.ui.action({target:{closest:()=>null},preventDefault:()=>assert.fail("不应拦截官网链接")}),false);
  await tick();
  assert.equal(p.local.length,0);
  assert.equal(p.calls.length,count);
  assert.equal(p.session.size,0);
  assert.doesNotMatch(JSON.stringify([...p.store,...p.session]),/夜市|灯笼|演出/);
  for (const urls of [[url],[second,url]]) {
    const works=await open({message:{...answer,browserTask:{query:"",urls}}});
    assert.deepEqual(officialLinks(works),urls);
    assert.equal(works.local.length,0);
  }
});
test("明确禁网、异常网址和敏感检索词不能生成官网入口或请求助手",async()=>{
  const invalid=[
    {cap:{web:false}},{question:{text:"请不要联网，只看这条文字"}},{question:{text:"请勿打开抖音"}},
    {question:{searchWeb:false}},{question:{web:false}},{message:{...answer,needsSearch:false}},
    ...["请输入验证码","用户 １３８ １２３４ ５６７８","账号名称","通过微信号","cookie 内容","秘密 tOkEn",
      "https://example.test/","@某某","查找\n口令","联系商家","<img src=x>","疑似私信"].map(query=>({
      message:{...answer,browserTask:{...task,query}}
    })),
    ...[url+"?id=1",url+"#token","https://www.douyin.com@evil.example/video/111111111111",
      "https://www.douyin.com/login",url.replace("https:","http:")].map(bad=>({
      message:{...answer,browserTask:{...task,urls:[url,bad]}}
    })),
    {message:{...answer,browserTask:{...task,queries:[task.query,"私信内容"]}}}
  ];
  for (const opts of invalid) {
    const p=await open(opts);
    assert.deepEqual(officialLinks(p),[]);
    assert.doesNotMatch(p.transcript(),/browser-collect|browser-start|href="https:\/\/www\.douyin\.com/);
    await p.run("start");
    assert.equal(p.local.length,0);
  }
});
test("助手运行不分流，未连接、取消、受限、失败、完成和保存后仍能直接打开官网",async()=>{
  const targets=[searchUrl(task.query),url];
  const busy=await open({request:()=>({status:"running"})});
  await busy.run("start");
  assert.deepEqual(officialLinks(busy),[]);
  await busy.run("cancel");
  assert.deepEqual(officialLinks(busy),targets);
  const offline=await open({request:()=>{throw Error("offline");}});
  await offline.run("start");
  assert.deepEqual(officialLinks(offline),targets);
  assert.match(offline.transcript(),/本机助手未连接.*可直接打开抖音.*重试连接助手/s);
  for (const status of ["login","restricted","failed","done"]) {
    const p=await open({request:()=>({...report,status,queries:["非本轮计划词"]})});
    await p.run("start");
    assert.deepEqual(officialLinks(p),targets);
    assert.equal(cloudSaves(p).length,0);
    if (status==="login") await p.run("skip");
    await p.run("save");
    assert.match(p.transcript(),/已保存/);
    assert.deepEqual(officialLinks(p),targets);
  }
});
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
  assert.match(p.transcript(),/等你接管.*登录状态不会同步给助手.*助手的独立 Chrome 窗口中登录抖音并确认结果.*继续核查.*跳过/s);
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

const followPrompt = "根据已保存的站内核查材料继续扩线，沿新发现的表达查找并核实其他公开样本";
const cap = {browserFollowup:true,models:["gpt","grok"]};
const saved = {...answer,requestedModel:"gpt",browserReport:report};
const submits = p => p.calls.filter(c=>c.data.action === "submit").map(c=>c.data);

test("多作品抽样仅在有多个名称且未指定原页时交给助手",async()=>{
  const queries=["春日合唱","暮色信笺"];
  for (const urls of [[],[url]]) {
    const browserTask={mode:"explore",query:queries[0],queries,urls,sampleWorks:true};
    const p=await open({message:{...answer,browserTask},request:()=>report});
    assert.equal(p.transcript().includes("按名称分配抽查名额，遇到新证据会多看几条"),!urls.length);
    assert.match(p.transcript(),/最长 15 分钟.*30 条作品.*100 张主图.*最多抽看 100 条评论/);
    assert.doesNotMatch(p.transcript(),/每个名称抽查一条/);
    await p.run("start");
    assert.equal(p.local[0].body.sampleWorks,urls.length?undefined:true);
  }
});

test("探索任务优先原作，保存关联作品与回复位置，排除未授权字段与站外链接",async()=>{
  const browserTask={...task,mode:"explore",sourceFirst:true};
  const source=report.results[0];
  const link={url:second,relation:"series",title:"下一集<待核>"};
  const reply={...report,candidates:[],results:[{...source,
    comments:[{...source.comments[0],position:"评论 1 · 回复 2"}],
    related:[{...link,verified:true},link,{...link,url:url.replace("/video/","/note/")},{...link,url:"https://other.invalid/1"}]}]};
  const p=await open({message:{...answer,browserTask},request:()=>reply});
  assert.deepEqual(officialLinks(p),[url,searchUrl(task.query)]);
  await p.run("start");
  assert.equal(p.local[0].body.sourceFirst,true);
  assert.match(p.transcript(),/评论 1 · 回复 2.*本页关联链接 · 待核查.*同系列.*下一集&lt;待核&gt;/s);
  await p.run("save");
  const value=cloudSaves(p)[0].data.report.results[0];
  assert.deepEqual(JSON.parse(JSON.stringify(value.related)),[link]);
  assert.equal(value.comments[0].position,"评论 1 · 回复 2");
  const restore=await open({message:{...saved,browserTask,browserReport:reply},cap});
  assert.match(restore.transcript(),/已保存.*同系列.*下一集&lt;待核&gt;/s);
});

test("仅候选链接的探索任务可主动追查，原话精查保持原边界",async()=>{
  const browserReport={status:"restricted",results:[],candidates:report.candidates};
  for(const mode of ["explore","exact"]) {
    const p=await open({message:{...saved,browserTask:{...task,mode,urls:[]},browserReport},cap});
    assert.equal(p.transcript().includes("核查候选链接"),mode==="explore");
    if (mode==="explore") {
      await p.run("follow");
      assert.equal(p.el("expand-input").value,followPrompt);
      assert.equal(submits(p).length,0);
    }
  }
});

test("multi-query tasks show actual searches and bounded, attributed visual excerpts before opt-in saving",async()=>{
  const urls=Array.from({length:20},(_,i)=>url.slice(0,-2)+(i+10));
  const queries=["检索词甲","检索词乙","检索词丙"];
  const message={...answer,requestedModel:"gpt",browserTask:{...task,queries,urls:urls.slice(0,6)}};
  const visuals=[
    {kind:"__proto__",text:"未知来源"},
    {kind:"frame",text:"<img src=x>",position:"00:06",image:"raw pixels"},
    {kind:"image",text:"封面文字",position:"第 1 张"},
    {kind:"commentImage",text:"评论图文字",position:"<svg>"},
    {kind:"image",text:"图".repeat(262),position:"位".repeat(41)},
    {kind:"frame",text:"第五条"},
    {kind:"image",text:"越界文字"}
  ];
  const p=await open({message,cap,request:()=>({status:"restricted",queries:queries.slice(0,2),
    results:urls.slice(0,7).map((u,i)=>i===0?{url:u,visuals}:i===1?{url:u,comments:[{text:"只有评论"}]}:{url:u,text:"公开正文"}),
    candidates:urls.slice(7).map((u,i)=>({url:u,title:"候选作品"+i}))})});
  assert.deepEqual(officialLinks(p),[...queries.map(searchUrl),...urls.slice(0,6)]);
  assert.match(p.transcript(),/检索词 · 检索词甲.*检索词 · 检索词乙.*检索词 · 检索词丙.*只在本机识别图中文字，不上传原图，点保存后写入对话/s);
  await p.run("start");
  assert.deepEqual(p.local[0].body.queries,queries);
  assert.equal(p.local[0].body.query,queries[0]);
  assert.deepEqual(p.local[0].body.urls,urls.slice(0,6));
  assert.match(p.transcript(),/实际检索词 · 检索词甲、检索词乙.*视频画面文字 · 00:06.*&lt;img src=x&gt;.*作品配图文字.*封面文字.*评论配图文字 · &lt;svg&gt;.*评论图文字.*第五条.*只有评论.*候选作品11/s);
  assert.doesNotMatch(p.transcript(),/实际检索词[^<]*检索词丙|<img src=x>|<svg>|未知来源|raw pixels|越界文字|候选作品12|据此追查/);
  await p.run("follow");
  assert.equal(p.el("expand-input").value,"");
  assert.doesNotMatch(JSON.stringify([...p.session,...p.store,...p.calls]),/封面文字|评论图文字|第五条|只有评论/);
  await p.run("save");
  const payload=cloudSaves(p)[0].data.report;
  assert.deepEqual(payload.queries,queries.slice(0,2));
  assert.equal(payload.results.length,6);
  assert.equal(payload.results[0].visuals.length,5);
  assert.deepEqual(payload.results[0].visuals[0],{kind:"frame",text:"<img src=x>",position:"00:06"});
  assert.equal(payload.results[0].visuals[3].text.length,260);
  assert.equal(payload.results[0].visuals[3].position.length,40);
  assert.equal(payload.results[1].comments[0].text,"只有评论");
  assert.equal(payload.candidates.length,12);
  assert.match(p.transcript(),/已保存.*据此追查/s);
  assert.equal(submits(p).length,0);
});

test("body-only inspection excludes both comment text and comment images from previews, history and saves",async()=>{
  const message={...answer,browserTask:{...task,bodyOnly:true}};
  const mixed={...report,queries:[],results:[{...report.results[0],text:"",visuals:[
    {kind:"commentImage",text:"评论图片"},{kind:"frame",text:"视频字幕"}]},
    {url:second,comments:[{text:"评论正文"}],visuals:[{kind:"commentImage",text:"另一条评论图片"}]}]};
  const p=await open({message,request:()=>mixed});
  await p.run("start");
  assert.equal(p.local[0].body.bodyOnly,true);
  await p.run("save");
  const payload=cloudSaves(p)[0].data.report;
  assert.equal(payload.queries,undefined);
  assert.equal(payload.results.length,1);
  assert.deepEqual(payload.results[0].visuals,[{kind:"frame",text:"视频字幕",position:""}]);
  assert.doesNotMatch(JSON.stringify(payload),/评论图片|一条可见评论|评论正文/);
  const history=await open({message:{...message,browserReport:mixed}});
  for (const view of [p,history]) {
    assert.match(view.transcript(),/视频字幕/);
    assert.doesNotMatch(view.transcript(),/评论图片|一条可见评论|评论正文|评论配图文字/);
  }
});

test("following a saved report requires separate consent on send, uses only the originating run reference",async()=>{
  const p=await open({message:saved,cap,submit:()=>({ok:false,error:"browser_unavailable"})});
  assert.match(p.transcript(),/据此追查.*确认发送后.*云端模型/s);
  await p.run("follow");
  assert.equal(p.local.length,0);
  assert.equal(submits(p).length,0);
  assert.equal(p.el("expand-input").value,followPrompt);
  assert.match(p.el("ex-attachments").innerHTML,/抖音站内核查材料.*取消接续调查/);
  assert.match(p.el("ex-mode").textContent,/发送即授权云端模型.*GPT.*读取本轮已保存的站内材料/);
  for (const id of ["expand-input","[data-expand-send]"]) assert.equal(p.el(id)["aria-describedby"],"ex-mode");
  assert.equal(p.el('[data-ex="pick"]').disabled,true);
  assert.equal(p.el('[data-ex="attach"]').disabled,true);
  p.act("send");await tick();
  const [submitted]=submits(p);
  assert.deepEqual(submitted,{action:"submit",text:followPrompt,threadId:thread.id,continueRunId:runId,
    sourceIndex:-1,useBrowserReport:true,images:[],clueIds:[],requestId:submitted.requestId,searchWeb:"auto",model:"gpt"});
  assert.match(p.el("ex-status").innerHTML,/切回本轮原模型/);
  assert.equal(p.el("expand-input").value,followPrompt);
});

test("an edited or detached prompt cannot silently authorize saved materials; unrelated drafts stay intact",async()=>{
  const p=await open({message:saved,cap});
  p.draft("独立问题");
  await p.run("follow");
  assert.equal(p.el("expand-input").value,"独立问题");
  p.draft("");
  await p.run("follow");
  p.act("detach-source");
  assert.equal(p.el("expand-input").value,"");
  assert.equal(p.el("expand-input")["aria-describedby"],undefined);
  await p.run("follow");
  p.draft("我修改了问题");
  assert.doesNotMatch(p.el("ex-attachments").innerHTML,/抖音站内核查材料/);
  assert.match(p.el("ex-status").innerHTML,/已取消/);
  p.draft(followPrompt);
  p.act("send");await tick();
  assert.equal(submits(p).length,1);
  assert.equal(submits(p)[0].useBrowserReport,undefined);
  assert.equal(submits(p)[0].continueRunId,undefined);
});

test("browser follow-up is capability gated, never uses links alone, another account, thread or model",async()=>{
  for (const config of [{message:saved},{message:saved,cap:{...cap,searchMode:"manual"}},
    {cap,message:{...saved,browserReport:{...report,results:[]}}}]) {
    const p=await open(config);
    assert.doesNotMatch(p.transcript(),/据此追查/);
    await p.run("follow");p.act("send");await tick();
    assert.equal(submits(p).length,0);
  }
  for (const config of [{message:saved,cap:{...cap,web:false}},{message:{...saved,requestedModel:"grok"},cap}]) {
    const p=await open(config);
    await p.run("follow");
    assert.equal(p.el("expand-input").value,"");
    assert.match(p.el("ex-status").innerHTML,/切回本轮原模型/);
  }
  const p=await open({message:saved,cap});
  await p.run("follow");
  p.act("choose","grok");p.act("send");await tick();
  assert.equal(p.el("[data-expand-send]").disabled,true);
  assert.match(p.el("ex-mode").textContent,/切回本轮原模型/);
  p.act("choose","gpt");
  assert.equal(p.el("[data-expand-send]").disabled,false);
  p.act("open","v1-"+other.id);await tick();
  assert.equal(p.el("expand-input").value,"");
  await p.run("follow");p.act("send");await tick();
  p.act("open","v1-"+thread.id);await tick();
  assert.equal(p.el("expand-input").value,followPrompt);
  p.ctx.currentUser={uid:"someone-else"};
  p.act("send");await tick();
  assert.equal(submits(p).length,0);
});

test("a refreshed route cannot inherit report consent even when its model name is unchanged",async()=>{
  const option={id:"gpt",model:"gpt-test",web:true,revision:"a".repeat(64)};
  const config={...cap,models:["gpt"],modelOptions:[option]};
  const p=await open({message:{...saved,requestedVersion:"gpt-test"},cap:config});
  await p.run("follow");
  option.revision="b".repeat(64);
  p.act("model");await tick();p.act("choose","gpt");
  p.act("send");await tick();
  assert.equal(submits(p).length,0);
  assert.equal(p.el("[data-expand-send]").disabled,true);
  assert.match(p.el("ex-mode").textContent,/原配置已变更/);
  config.browserFollowup=false;
  p.act("model");await tick();
  assert.doesNotMatch(p.transcript(),/据此追查/);
  assert.equal(p.el("[data-expand-send]").disabled,true);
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

test("text-only tasks never preview, save or restore visual text, independently of comment access",async()=>{
  const visuals=["image","frame","commentImage"].map(kind=>({kind,text:"不应读取"+kind}));
  const mixed={...report,candidates:[],results:[{...report.results[0],text:"纯文字正文",visuals},
    {url:second,title:"仅有视觉内容",visuals}]};
  for (const bodyOnly of [false,true]) {
    const message={...answer,browserTask:{...task,textOnly:true,bodyOnly}};
    const p=await open({message,request:()=>mixed});
    assert.match(p.transcript(),/本次只看文字，不识别图片或视频画面/);
    assert.doesNotMatch(p.transcript(),/只在本机识别图中文字|正文和画面/);
    await p.run("start");
    assert.equal(p.local[0].body.textOnly,true);
    assert.equal(p.local[0].body.bodyOnly,bodyOnly);
    assert.match(p.transcript(),/本次只看文字.*纯文字正文/s);
    assert.doesNotMatch(p.transcript(),/仅有视觉内容|不应读取|ex-visuals/);
    await p.run("save");
    const payload=cloudSaves(p)[0].data.report;
    assert.equal(payload.results.length,1);
    assert.equal(payload.results[0].comments.length,bodyOnly ? 0 : 1);
    assert.doesNotMatch(JSON.stringify(payload),/visuals|不应读取|仅有视觉内容/);
    const history=await open({message:{...message,browserReport:mixed}});
    assert.doesNotMatch(history.transcript(),/仅有视觉内容|不应读取|ex-visuals/);
    assert.equal(history.transcript().includes("一条可见评论"),!bodyOnly);
  }
  const ordinary=await open({message:{...answer,browserTask:{...task,textOnly:false}},request:()=>mixed});
  await ordinary.run("start");
  assert.equal(Object.hasOwn(ordinary.local[0].body,"textOnly"),false);
  assert.match(ordinary.transcript(),/视频画面文字/);
});

test("one exact lookup persists cover-only excerpts, without claiming verified works or sending raw images",async()=>{
  const browserTask={mode:"exact",query:"春风把云吹开",bodyOnly:false,urls:[]};
  const cards={status:"restricted",results:[],queries:[browserTask.query],candidates:[{url,title:"重复链接"}],
    covers:[{url,title:"晴天",text:"春风把云吹开 <b>待核</b>",verified:true,bytes:"private image"}],
    coverStats:{seen:4,read:1,duplicates:1}};
  const p=await open({message:{...saved,browserReport:undefined,browserTask},cap,request:()=>cards});
  assert.match(p.transcript(),/只搜一次原话/);
  await p.run("start");
  assert.equal(p.local[0].body.mode,"exact");
  assert.match(p.transcript(),/查看主图 4 张 · 读到文字 1 张 · 重复 1 张/);
  assert.match(p.transcript(),/搜索主图文字 · 待核实.*&lt;b&gt;待核&lt;\/b&gt;/);
  assert.doesNotMatch(p.transcript(),/私人|private image|重复链接|已核实原帖/);
  await p.run("save");
  const payload=cloudSaves(p)[0].data.report;
  assert.equal(payload.covers.length,1);
  assert.equal(payload.results.length,0);
  assert.equal(payload.covers[0].verified,undefined);
  assert.equal(payload.covers[0].bytes,undefined);
  const reopened=await open({message:{...saved,browserTask,browserReport:payload},cap});
  assert.match(reopened.transcript(),/据此追查/);
  await reopened.run("follow");
  assert.equal(reopened.el("expand-input").value,followPrompt);
  const restricted=await open({message:{...saved,browserTask:{...browserTask,textOnly:true},browserReport:payload},cap});
  assert.doesNotMatch(restricted.transcript(),/据此追查|搜索主图文字|查看主图 4 张/);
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
  await p.run("start");
  assert.equal(p.local[0].body.mode,"explore");
});

const collectTurn = {...answer,discovery:true,needsSearch:true};
const picture = {type:"image/png",size:16,data:"data:image/png;base64,ZmFrZQ=="};
async function pasteImages(p,...files) {
  let prevented=false;
  p.el("ex-collect").events.paste({clipboardData:{files},preventDefault(){ prevented=true; }});
  await tick();
  assert.ok(prevented);
}

test("官网带回材料只生成当前原轮的草稿，确认发送才提交，不保存为已核查报告",async()=>{
  const p=await open({message:collectTurn});
  const before=p.calls.length;
  await p.run("collect");
  const dialog=p.el("ex-collect");
  assert.ok(dialog.open);
  p.act("collect-add");
  assert.match(p.el("ex-collect-status").textContent,/请先添加/);
  p.el("ex-collect-link").value="打开抖音，看看这条作品 "+second+"?from_tab=example&share_id=1234#detail";
  p.el("ex-collect-text").value="春日市集开张了";
  await pasteImages(p,picture);
  assert.match(p.el("ex-collect-preview").innerHTML,/data:image/);
  p.act("collect-add");
  assert.ok(dialog.open);
  assert.match(p.el("ex-collect-status").textContent,/检查截图/);
  p.el("ex-collect-safe").checked=true;
  p.act("collect-add");
  assert.equal(dialog.open,false);
  assert.equal(p.el("ex-collect-preview").innerHTML,"");
  assert.equal(p.el("ex-collect-link").value,"");
  assert.equal(p.calls.length,before);
  assert.equal(p.local.length,0);
  assert.match(p.el("ex-attachments").innerHTML,/抖音站内材料/);
  assert.doesNotMatch(JSON.stringify([...p.session,...p.store]),/春日市集|image\/png/);
  p.act("send");await tick();
  const [submitted]=submits(p);
  assert.equal(submitted.continueRunId,runId);
  assert.equal(submitted.sourceIndex,-1);
  assert.equal(submitted.threadId,thread.id);
  assert.equal(submitted.searchWeb,"auto");
  assert.equal(submitted.useBrowserReport,undefined);
  assert.deepEqual(submitted.images,[picture.data]);
  assert.match(submitted.text,/待核实.*春日市集/s);
  assert.ok(submitted.text.includes(second));
  assert.doesNotMatch(submitted.text,/from_tab|share_id|#detail|打开抖音/);
  assert.equal(cloudSaves(p).length,0);
});

test("带回链接限单个官方作品或分享链接，拒绝登录页、相似域名和敏感摘录",async()=>{
  const p=await open({message:collectTurn});
  await p.run("collect");
  const field=p.el("ex-collect-link");
  for (const raw of ["https://www.douyin.com/login",url.replace("https:","http:"),url+" "+second,
    url.replace(".com",".com.invalid"),url.replace("https://","https://name:pass@"),"https://v.douyin.com/name/x",
    "https://www.douyin.com/search/test","https://www.douyin.com/user/1234567890123456789"]) {
    field.value=raw;p.act("collect-add");
    assert.ok(p.el("ex-collect").open,raw);
  }
  field.value="";
  for (const raw of ["验证码 1234","Cookie: test","138 0000 0000","１３８－００００－００００","https://invalid.example/"]) {
    p.el("ex-collect-text").value=raw;p.act("collect-add");
    assert.ok(p.el("ex-collect").open,raw);
  }
  assert.equal(p.el("expand-input").value,"");
  p.el("ex-collect-text").value="";
  const slug="https://v.douyin.com/AbC_123-X/";
  for (const [raw,expected] of [[slug+"?from=secret",slug],[url.replace("www.douyin.com","www.iesdouyin.com/share"),url],
    ["https://www.douyin.com/search/foo?modal_id="+url.split("/").pop(),url]]) {
    field.value=raw;p.act("collect-add");
    assert.ok(p.el("expand-input").value.endsWith(expected));
    p.act("detach-source");
    assert.ok(p.el("expand-input").value.endsWith(expected));
    p.draft("");await p.run("collect");
  }
  assert.equal(p.local.length+submits(p).length,0);
});

test("截图检查随附件变化重置，取消或离开清空预览且不覆盖草稿",async()=>{
  const p=await open({message:collectTurn});
  p.draft("正在写的内容");await p.run("collect");
  assert.ok(!p.el("ex-collect").open);
  assert.equal(p.el("expand-input").value,"正在写的内容");
  p.draft("");await p.run("collect");
  await pasteImages(p,{...picture,type:"image/svg+xml"});
  assert.match(p.el("ex-collect-status").textContent,/JPEG/);
  await pasteImages(p,{...picture,size:2100000});
  assert.match(p.el("ex-collect-status").textContent,/2 MB/);
  await pasteImages(p,picture,picture,picture,picture);
  assert.match(p.el("ex-collect-status").textContent,/3 张/);
  await pasteImages(p,picture);
  p.el("ex-collect-safe").checked=true;
  await pasteImages(p,picture);
  assert.equal(p.el("ex-collect-safe").checked,false);
  p.act("collect-remove","0");p.act("collect-remove","0");
  assert.equal(p.el("ex-collect-ack").hidden,true);
  await pasteImages(p,picture);
  p.el("ex-collect-text").value="待确认摘录";
  p.el("ex-collect").events.cancel({preventDefault(){}});
  assert.equal(p.el("ex-collect-text").value,"");
  assert.equal(p.el("ex-collect-preview").innerHTML,"");
  assert.equal(p.el("expand-input").value,"");
  assert.equal(p.local.length+submits(p).length,0);
});

test("取消、离开、账号变化后即使截取迟返也不进入下一次预览",async()=>{
  for (const action of ["cancel","leave","logout"]) {
    const p=await open({message:collectTurn});
    let resolveCapture, signal;
    p.ctx.AbortController=AbortController;
    p.ctx.window.expandTabCapture={available:()=>true,capture:args=>{
      signal=args.signal;
      return new Promise(resolve=>{resolveCapture=resolve;});
    }};
    await p.run("collect");
    assert.equal(p.el("ex-collect-capture").hidden,false);
    p.act("collect-capture");
    assert.equal(signal.aborted,false);
    assert.ok(p.el("ex-collect-add").disabled);
    if (action==="cancel") {p.act("collect-close");await p.run("collect");}
    if (action==="leave") p.ui.leave();
    if (action==="logout") p.ui.setUser("another");
    assert.equal(signal.aborted,true);
    resolveCapture(picture);await tick();
    assert.equal(p.el("ex-collect-preview").innerHTML,"");
    assert.equal(p.local.length+submits(p).length,0);
  }
});

test("纯文字、正文约束带入后续扩线，引号内的摘录不会触发重复精确搜索",async()=>{
  const {classify,skipComments}=require("../../cloudbase/functions/expandAgent/planning");
  const {textOnly}=require("../../cloudbase/functions/expandAgent/browser");
  for (const scope of [{},{textOnly:true},{bodyOnly:true},{textOnly:true,bodyOnly:true}]) {
    const p=await open({message:{...collectTurn,browserTask:{...task,...scope}}});
    await p.run("collect");
    assert.equal(p.el("ex-collect-media").hidden,!!scope.textOnly);
    if(scope.textOnly)await pasteImages(p,picture);
    p.el("ex-collect-text").value="现场有人说『春日集市』";
    p.act("collect-add");p.act("send");await tick();
    const [payload]=submits(p);
    assert.deepEqual(payload.images,[]);
    assert.equal(classify(payload).intent,"explore");
    assert.equal(skipComments(payload),!!scope.bodyOnly);
    assert.equal(textOnly(payload),!!scope.textOnly);
    assert.doesNotMatch(payload.text,/只看文字/);
  }
});

test("本机启动未连接后切换为手工带回，不在历史恢复时重连，不伪造旧轮接续",async()=>{
  const p=await open({request:()=>{throw Error("offline");}});
  await p.run("start");
  assert.equal(p.session.size,1);
  await p.run("collect");
  p.el("ex-collect-link").value=url;p.act("collect-add");
  assert.equal(p.session.size,0);
  assert.deepEqual(p.local.map(c=>c.op),["start"]);
  p.act("send");await tick();
  const [payload]=submits(p);
  assert.equal(payload.continueRunId,undefined);
  assert.equal(payload.threadId,thread.id);
  const reopened=await open({session:p.session});
  assert.equal(reopened.local.length,0);
});

test("本机覆盖数和带回摘录分开展示，高位评论的原始位置可保存恢复，未保存时不写对话",async()=>{
  const browserTask={...task,mode:"explore"};
  const sample={...report,queries:[task.query],coverage:{works:30,comments:2400,frames:86,private:"不传"},
    coverStats:{seen:100,read:79,duplicates:9},covers:[{url:second,text:"搜索主图摘录"}],
    results:[{...report.results[0],comments:[{text:"现场的另一种说法",position:"评论 100 · 回复 99",raw:"不传"}],
      visuals:[{kind:"frame",text:"画面另一行文字"}]}]};
  const p=await open({message:{...answer,browserTask},request:()=>sample});
  await p.run("start");
  const check=view=>{
    assert.match(view.transcript(),/本机查看 30 条作品、2400 条评论、86 处画面文字。筛选后保留 1 条作品、1 条评论、1 处画面文字。/);
    assert.match(view.transcript(),/查看主图 100 张 · 读到文字 79 张 · 重复 9 张 · 保留 1 张摘录/);
    assert.match(view.transcript(),/不计入新增.*评论 100 · 回复 99.*现场的另一种说法/s);
    assert.doesNotMatch(view.transcript(),/不传|2400 条新增/);
  };
  check(p);
  assert.doesNotMatch(JSON.stringify([...p.session,...p.store,...p.calls]),/coverage|2400|现场的另一种说法/);
  await p.run("save");
  const payload=cloudSaves(p)[0].data.report;
  assert.deepEqual(payload.coverage,{works:30,comments:2400,frames:86});
  assert.equal(payload.results[0].comments[0].position,"评论 100 · 回复 99");
  assert.doesNotMatch(JSON.stringify(payload),/不传/);
  check(await open({message:{...saved,browserTask,browserReport:payload},cap}));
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
