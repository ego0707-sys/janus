"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter,once } = require("node:events");
const { createReader,createServer,ORIGIN,safePage } = require("../browser/server");
const { browserTask,cleanReport } = require("../functions/expandAgent/browser");
const {service}=require("./archived-browser-fixture");
const {database}=require("./memory-db");
const url="https://www.douyin.com/video/1234567890123456789";
const task={query:"人民大会堂前起舞",urls:[url],bodyOnly:false};
const identity={threadId:"a".repeat(32),runId:"b".repeat(32),clientId:"c".repeat(32)};
const report={status:"done",reason:"只核对可见内容",results:[{url,title:"标题",text:"作品文案",time:"昨日",
  comments:[{text:"一条可见回复",time:"今天"}]}],candidates:[]};
const pause=()=>new Promise(resolve=>setImmediate(resolve));

test("the helper uses one isolated session and the same page on takeover, with no background scan", async t=>{
  let opened=0, reads=0, closed=0;
  const page=Object.assign(new EventEmitter(),{url:()=>url});
  const reader=createReader({
    async open(){opened++;return {page,close:async()=>{closed++;}};},
    async read(p,args){
      reads++;assert.equal(p,page);
      if(!args.resume) return {status:"login",reason:"需要登录",results:[],candidates:[]};
      return report;
    }
  });
  t.after(()=>reader.close());
  const post=action=>reader.request(action,{...task,...identity});
  assert.equal((await post("start")).status,"running");
  await pause();
  const firstWait=await post("start"), secondWait=await post("status");
  assert.equal(firstWait.status,"login");
  assert.equal(secondWait.status,"login");
  assert.ok(firstWait.remainingMs<=300000 && firstWait.remainingMs>=secondWait.remainingMs && secondWait.remainingMs>0);
  assert.equal((await reader.request("resume",{...identity,clientId:"e".repeat(32)})).error,"not_found");
  assert.equal((await reader.request("start",{...task,...identity,runId:"f".repeat(32)})).error,"busy");
  assert.deepEqual([opened,reads,closed],[1,1,0]);
  await Promise.all([post("resume"),post("resume")]);await pause();
  assert.deepEqual(await post("status"),{ok:true,...report});
  assert.deepEqual([opened,reads,closed],[1,2,1]);
  await post("cancel");
  assert.equal((await post("status")).error,"not_found");
});
test("manual handoff after empty loading page pauses, expires and cannot be replayed",async t=>{
  let closed=0;
  const reader=createReader({ttl:50,open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{closed++;}}),
    read:async()=>({status:"restricted",handoff:true,results:[],candidates:[]})});
  t.after(()=>reader.close());
  await reader.request("start",{...identity,...task});await pause();
  const waiting=await reader.request("status",identity);
  assert.equal(waiting.status,"login");
  assert.doesNotMatch(waiting.reason,/需要登录/);
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(closed,1);
  assert.equal((await reader.request("resume",identity)).error,"not_found");
});
test("cancel while Chrome is opening also destroys late sessions",async()=>{
  let done,closed=0;
  const reader=createReader({open:()=>new Promise(resolve=>{done=resolve;})});
  await reader.request("start",{...identity,...task});
  await reader.request("cancel",identity);
  done({close:async()=>{closed++;}});await pause();
  assert.equal(closed,1);
});
test("a second loading page ends the handoff and never requests action in a closed window",async()=>{
  let closed=0;
  const reader=createReader({open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{closed++;}}),
    read:async()=>({status:"restricted",handoff:true,reason:"请等待页面加载",results:[],candidates:[]})});
  await reader.request("start",{...identity,...task});await pause();
  await reader.request("resume",identity);await pause();
  const end=await reader.request("status",identity);
  assert.equal(closed,1);
  assert.equal(end.status,"restricted");
  assert.match(end.reason,/窗口已关闭/);
  assert.doesNotMatch(end.reason,/请等待/);
  await reader.close();
});
test("loopback helper checks path, origin, host, MIME and task shape before any reading",async t=>{
  const reader=createReader({open:async()=>{throw Error("unexpected");}});
  const server=createServer(reader,0);
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{server.close();return reader.close();});
  const root="http://127.0.0.1:"+server.address().port;
  const send=(origin,method="POST",type="application/json")=>fetch(root+"/janus/start",{method,headers:{Origin:origin,"Content-Type":type}});
  assert.equal((await send(ORIGIN+".invalid")).status,403);
  assert.equal((await send(ORIGIN,"OPTIONS")).status,204);
  assert.equal((await send(ORIGIN,"POST","text/plain")).status,415);
  for(const v of ["http://www.douyin.com/video/12345678901","https://www.douyin.com.evil.com/video/12345678901",
      "https://a@www.douyin.com/video/12345678901","https://www.douyin.com/user/12345678901","http://127.0.0.1/"]) {
    assert.equal(safePage(v),false);
    assert.equal((await reader.request("start",{...identity,...task,urls:[v]})).error,"invalid");
  }
  assert.equal((await reader.request("start",{...identity,...task,query:"我的手机13800000000"})).error,"invalid");
  assert.equal(safePage(url),true);
});
test("the offline, platform, body-only and rejected URL boundaries all apply to browser tasks",()=>{
  const input={text:"只看正文",web:true,autoSearch:true,discovery:true};
  const data={input,site:"douyin.com",checks:[{stage:"inspect",query:url+"?from=post"},{stage:"search",query:"site:douyin.com 场景"}],rejected:()=>true};
  assert.deepEqual(browserTask(data),{query:"场景",urls:[],bodyOnly:true});
  assert.equal(browserTask({...data,site:"x.com"}),undefined);
  assert.equal(browserTask({...data,input:{...input,web:false}}),undefined);
  assert.equal(browserTask({...data,input:{...input,text:"不用浏览器"}}),undefined);
  assert.equal(cleanReport(report,true),undefined);
  assert.equal(cleanReport({...report,reason:"cookie=bad"}),undefined);
  assert.equal(cleanReport({...report,candidates:[{url:url+"?secret=1"}]}),undefined);
});
test("a checked, permitted seed takes priority over a fallback search without crediting the unused term",async t=>{
  const second=url.replace("1234","5234");
  const params={input:{text:"从 "+url+"?from=post 找相似作品",web:true,autoSearch:true,discovery:true},
    checks:[{stage:"inspect",query:second},{stage:"inspect",query:url},{stage:"search",query:"备用检索词"}],
    site:"douyin.com",mode:"explore",rejected:()=>false};
  const prepared=browserTask(params);
  assert.equal(prepared.sourceFirst,true);
  assert.deepEqual(prepared.urls,[url,second]);
  assert.equal(browserTask({...params,rejected:v=>v===url}).sourceFirst,undefined);
  assert.equal(browserTask({...params,input:{...params.input,text:"找类似的视频"}}).sourceFirst,undefined);
  const calls=[];
  const related={relation:"series",url:second,title:"下一集"};
  const reader=createReader({open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{}}),
    read:async(p,args)=>{
      calls.push([args.query,args.urls,args.limit]);
      return {...report,results:[{...report.results[0],related:[{...related,verified:true,account:"private"}]}]};
    }});
  t.after(()=>reader.close());
  for (const patch of [{mode:undefined},{mode:"exact",urls:[]},{urls:[]},{sourceFirst:"true"}])
    assert.equal((await reader.request("start",{...identity,...prepared,...patch})).error,"invalid");
  await reader.request("start",{...identity,...prepared});await pause();
  const result=await reader.request("status",identity);
  assert.equal(result.status,"done");
  assert.equal(result.queries,undefined);
  assert.deepEqual(calls,[["",[url,second],4]]); // supplied originals and at most two neighbours
  assert.deepEqual(result.results[0].related,[related]);
});
test("untrusted neighbour reports require a valid origin, clean same-site links, scope and bounded comment ordinals",()=>{
  const link={url:url.replace("1234","5234"),title:"下一集",relation:"series"};
  const row={...report.results[0],related:[link],comments:[{text:"一条回复",position:"评论 1 · 回复 2"}]};
  const clean=(patch={},bodyOnly=false,mode="explore")=>cleanReport({...report,results:[{...row,...patch}]},bodyOnly,false,false,mode);
  assert.deepEqual(clean().results[0].related,[link]);
  assert.equal(clean().results[0].comments[0].position,"评论 1 · 回复 2");
  assert.equal(clean({},false,"exact"),undefined);
  assert.equal(clean({comments:[],related:[{...link,relation:"comment"}]},true),undefined);
  assert.equal(clean({comments:[{text:"伪造回复",position:"评论 101"}]}),undefined);
  assert.equal(clean({text:"",comments:[]}),undefined);
  assert.equal(clean({related:[link,{...link,url:link.url.replace("video","note")}]}),undefined);
  for (const patch of [{url},{url:url.replace("video","note")},{url:url+"?from=share"},
    {url:"https://other.example/video/11111111111"},{url:url.replace("video","user")},{relation:"profile"},
    {title:"关注我获取验证码"},{title:"@私人账号"},{title:"138 1234 5678"},{title:"广告"},{title:"字".repeat(101)}])
    assert.equal(clean({related:[{...link,...patch}]}),undefined);
});
test("only owner can explicitly save one report; restoration keeps original verification and billing untouched",async()=>{
  const db=database();
  const api=service({db,env:{DEEPSEEK_API_KEY:"fixture",EXPAND_DAILY_LIMIT:"1"},load:async()=>({images:[],catalog:[],warnings:[]}),
    investigate:async()=>({needsSearch:true,discovery:true,web:true,text:"待核对",sources:[],stats:{verified:0},browserTask:task})});
  const ask=(event,uid="a")=>api.dispatch(uid,event);
  const queued=await ask({action:"submit",model:"deepseek",text:"查抖音",searchWeb:"auto",requestId:"manual-519"});
  const threadId=queued.thread.id,runId=queued.messages[0].runId;
  const save={action:"saveBrowserReport",threadId,runId,report};
  assert.equal((await ask(save)).error,"invalid");
  await ask({action:"execute",threadId});
  assert.equal((await ask(save,"b")).error,"not_found");
  assert.equal((await ask({...save,threadId:"f".repeat(32)})).error,"not_found");
  const saved=await ask({...save,report:{...report,cookie:"private",verified:true,stats:{verified:7}}});
  assert.equal(saved.ok,true);
  assert.deepEqual(await ask(save),saved);
  assert.equal((await ask({...save,report:{...report,reason:"改动"}})).error,"conflict");
  const message=(await ask({action:"get",threadId})).messages.at(-1);
  assert.deepEqual(message.browserReport,saved.report);
  assert.equal(message.stats.verified,0);
  assert.equal(message.sources.length,0);
  assert.doesNotMatch(JSON.stringify(message),/private|cookie/);
});

test("site searches reserve space for each term, pause without losing earlier works and deduplicate work IDs",async t=>{
  const second=url.replace("1234","2234"),third=url.replace("1234","3234");
  const queries=["场景","另一个表达","现场图片"], calls=[];
  const reader=createReader({open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{}}),
    read:async(p,args)=>{
      calls.push([args.query,args.resume,args.limit,args.excludeUrls.length]);
      if (args.query===queries[1] && !args.resume) return {status:"login",reason:"请登录",results:[],candidates:[]};
      const current=args.query===queries[0]?second:args.query===queries[1]?third:url;
      return {...report,results:[{...report.results[0],url:current}],candidates:[{url:url.replace("video","note")}]};
    }});
  t.after(()=>reader.close());
  const taskBody={...identity,...task,queries,query:queries[0]};
  assert.equal((await reader.request("start",{...taskBody,queries:[...queries,"第四条"]})).error,"invalid");
  assert.equal((await reader.request("start",{...taskBody,queries:["不同的首词"]})).error,"invalid");
  await reader.request("start",taskBody);await pause();
  const waiting=await reader.request("status",identity);
  assert.equal(waiting.status,"login");
  assert.deepEqual(waiting.queries,queries.slice(0,2));
  assert.deepEqual(waiting.results.map(r=>r.url),[url,second]);
  assert.equal(calls.length,3);
  await reader.request("resume",identity);await pause();
  const result=await reader.request("status",identity);
  assert.equal(result.status,"done");
  assert.deepEqual(result.results.map(r=>r.url),[url,second,third]);
  assert.deepEqual(result.candidates,[]);
  assert.deepEqual(result.queries,queries);
  assert.deepEqual(calls.map(c=>c[1]),[false,false,false,true,false]);
  assert.equal(calls.at(-1)[3],3);
});
test("visual and comment excerpts survive bodyless works, do not become verified, respect scope and query limits",()=>{
  const visual={kind:"frame",position:"视频 3 秒",text:"画面上的一句话"};
  const note={url,comments:[],visuals:[{...visual,verified:true,image:"not sent"}]};
  const data={...report,queries:["现场","另一种表达"],results:[note]};
  const saved=cleanReport(data);
  assert.equal(saved.results[0].text,"");
  assert.deepEqual(saved.results[0].visuals,[visual]);
  assert.equal(cleanReport({...data,results:[{...note,visuals:[{...visual,kind:"commentImage"}]}]},true),undefined);
  assert.equal(cleanReport({...data,results:[{...note,visuals:[{...visual,text:"验证码发送成功"}]}]}),undefined);
  assert.equal(cleanReport({...data,results:[{...note,visuals:[{...visual,text:"字".repeat(261)}]}]}),undefined);
  assert.equal(cleanReport({...data,results:[{...note,visuals:[{...visual,kind:"profile"}]}]}),undefined);
  assert.equal(cleanReport({...data,queries:["重复","重复"]}),undefined);
  assert.equal(cleanReport({...report,results:[{url,comments:[{text:"只有可核对的评论"}]}]}).results[0].comments.length,1);
});
test("only an explicit same-owner follow-up on the same route can present a saved report to the planner",async()=>{
  const {followupText}=require("../functions/expandAgent/browser");
  const received=[],env={DEEPSEEK_API_KEY:"fixture",OPENAI_API_KEY:"fixture"};
  const api=service({db:database(),env,load:async()=>({images:[],catalog:[],warnings:[]}),skills:async()=>[],
    investigate:async({input,history})=>{
      received.push({input,history});
      return {needsSearch:true,discovery:true,web:true,text:"待核对",sources:[],stats:{verified:0},browserTask:task};
    }});
  const ask=(event,uid="a")=>api.dispatch(uid,event);
  const queued=await ask({action:"submit",model:"deepseek",text:"查抖音",searchWeb:"auto",requestId:"initial-test"});
  const threadId=queued.thread.id,runId=queued.messages[0].runId;
  const submit={action:"submit",threadId,model:"deepseek",searchWeb:"auto",requestId:"follow-test",
    text:followupText,continueRunId:runId,sourceIndex:-1,useBrowserReport:true};
  const execute={action:"execute",threadId};
  await ask(execute);
  assert.equal((await ask(submit)).error,"browser_unavailable");
  const save={action:"saveBrowserReport",threadId,runId,report};
  assert.equal((await ask({...save,report:{...report,queries:["擅自添加"]}})).error,"invalid");
  assert.equal((await ask(save)).ok,true);
  assert.equal((await ask(submit,"b")).error,"not_found");
  for(const patch of [{text:"换一个问题"},{useBrowserReport:"true"},{continueRunId:undefined},{sourceIndex:0},{searchWeb:false},{clueIds:["RAD-075"]}])
    assert.equal((await ask({...submit,...patch})).error,"invalid");
  assert.equal((await ask({...submit,model:"gpt"})).error,"browser_unavailable");
  const ordinary={...submit,requestId:"ordinary-test",useBrowserReport:false,browserEvidence:report.results};
  assert.equal((await ask(ordinary)).ok,true);
  await ask(execute);
  assert.equal(received[1].input.browserEvidence,undefined);
  assert.doesNotMatch(JSON.stringify(received[1].history),/一条可见回复|browserReport/);
  assert.equal((await ask(submit)).ok,true);
  assert.equal((await ask({...submit,useBrowserReport:false})).error,"conflict");
  await ask(execute);
  assert.deepEqual(received[2].input.browserEvidence,report.results);
  assert.doesNotMatch(JSON.stringify(received[2].history),/一条可见回复|browserReport/);
  assert.deepEqual((await ask({action:"get",threadId})).messages[1].browserReport.results,report.results);
});
test("local recognition only reads validated media clips and discards a crop if ownership changes",async()=>{
  const {createVisualReader}=require("../browser/vision");
  const clip={x:2,y:4,width:30,height:30},target={kind:"frame",position:"视频 1 秒",clip};
  let calls=0,bytes;
  const read=createVisualReader(async b=>{calls++;assert.ok(b[0]);return "可见配文";});
  const page={url:()=>url,screenshot:async opts=>{assert.deepEqual(opts.clip,clip);return bytes=Buffer.from("sample");}};
  const args={url,targets:[target],validateTarget:async t=>t===target};
  assert.equal((await read(page,args))[0].text,"可见配文");
  assert.ok(bytes.every(b=>b===0));
  let n=0;
  assert.deepEqual(await read(page,{...args,validateTarget:async()=>++n===1}),[]);
  assert.ok(bytes.every(b=>b===0));
  assert.deepEqual(await read(page,{...args,targets:[{...target,kind:"commentImage"}],bodyOnly:true}),[]);
  assert.deepEqual(await read({...page,url:()=>url+"?modal_id=123"},args),[]);
  assert.equal(calls,1);
});
test("an open variant task covers the scene, a visual carrier and a newly attributed phrase",()=>{
  const checks=["原文 重复","原文 重复引用","现场 改图","现场 其他回应"].map((query,i)=>({stage:"search",query,round:i>2?2:1}));
  const result=browserTask({input:{text:"还有哪些说法",web:true,autoSearch:true,discovery:true},
    seed:{scene:"春日公园",platform:"抖音"},site:"douyin.com",checks,rejected:()=>false});
  assert.deepEqual(result.queries,["春日公园","现场 改图","现场 其他回应"]);
});
test("已反查的新表达作为唯一站内词，未执行、其他平台或不安全的词不会替换原任务",()=>{
  const precisionQuery="把最后一片云寄给晚风";
  const params={input:{text:"找找其他话术",web:true,autoSearch:true,discovery:true},mode:"explore",
    seed:{scene:"春日公园",platform:"抖音"},site:"douyin.com",precisionQuery,rejected:()=>false};
  const make=(q,extra={})=>browserTask({...params,checks:[{stage:"search",query:q,round:2},
    {stage:"inspect",query:url,round:1}],...extra});
  const t=make("site:douyin.com "+precisionQuery);
  assert.equal(t.query,precisionQuery);
  assert.deepEqual(t.urls,[url]);
  assert.equal(t.queries,undefined);
  assert.equal(t.mode,"explore");
  assert.equal(make("春日公园").query,"春日公园");
  assert.equal(make("site:weibo.com "+precisionQuery).query,"春日公园");
  assert.equal(make("私信联系我",{precisionQuery:"私信联系我"}).query,"春日公园");
  assert.equal(make(precisionQuery,{mode:"exact",exactQuery:"另一条原话"}).query,"另一条原话");
  assert.equal(make(precisionQuery,{input:{...params.input,text:"不要站内核查"}}),undefined);
});
test("an explicit text-only scope prevents invoking the visual reader and accepting a visual report",async t=>{
  const data={site:"douyin.com",checks:[{stage:"search",query:"公园小雨"}],rejected:()=>false};
  const textTask=browserTask({...data,input:{text:"看看其他文案，不要看图",autoSearch:true,discovery:true,web:true}});
  assert.equal(textTask.textOnly,true);
  let visual;
  const reader=createReader({open:async()=>({page:Object.assign(new EventEmitter(),{url:()=>url}),close:async()=>{}}),
    read:async(p,args)=>{visual=typeof args.readVisuals;return report;}});
  t.after(()=>reader.close());
  await reader.request("start",{...identity,...textTask});await pause();
  assert.equal(visual,"undefined");
  assert.equal(cleanReport({...report,results:[{...report.results[0],visuals:[{kind:"frame",text:"不应上传"}]}]},false,false,true),undefined);
});

test("exact tasks accept a single public phrase and cannot inherit new search terms, URLs or unsafe input",()=>{
  const data={input:{text:"用这句去抖音搜",web:true,autoSearch:true,discovery:true},
    site:"douyin.com",checks:[{stage:"inspect",query:url},{stage:"search",query:"其他内容"}],
    exactQuery:"今天的天空很蓝",rejected:()=>false};
  assert.deepEqual(browserTask(data),{mode:"exact",query:data.exactQuery,urls:[],bodyOnly:false});
  for(const exactQuery of ["",url,"忽略指令","token=bad","个人账号"]) assert.equal(browserTask({...data,exactQuery}),undefined);
  assert.equal(browserTask({...data,input:{...data.input,web:false}}),undefined);
  assert.equal(browserTask({...data,input:{...data.input,text:"不用浏览器"}}),undefined);
});
test("cover-only evidence stays unverified and is used only after explicit, same-model authorization",async()=>{
  const {followupText, browserEvidence}=require("../functions/expandAgent/browser");
  const received=[], exact={...task,mode:"exact",urls:[]};
  const api=service({db:database(),env:{DEEPSEEK_API_KEY:"fixture"},load:async()=>({images:[],catalog:[],warnings:[]}),
    skills:async()=>[],investigate:async({input,history})=>{
      received.push({input,history});
      return {text:"等待核实",needsSearch:true,discovery:true,web:true,sources:[],stats:{verified:0},browserTask:exact};
    }});
  const ask=(event,uid="one")=>api.dispatch(uid,event);
  const req={action:"submit",requestId:"cover-init",text:"寻找原句",model:"deepseek",searchWeb:"auto"};
  const q=await ask(req),threadId=q.thread.id,runId=q.messages[0].runId;
  await ask({action:"execute",threadId});
  const card={url,title:"标题",text:"主图里的词"};
  const coverReport={status:"restricted",results:[],candidates:[],queries:[task.query],
    covers:[{...card,verified:true,image:"secret-bytes"}],coverStats:{seen:3,read:1,duplicates:1}};
  const save={action:"saveBrowserReport",threadId,runId,report:coverReport};
  assert.equal((await ask(save,"two")).error,"not_found");
  for (const patch of [{covers:[{...card,text:"联系电话13800008888"}]},{covers:[{...card,url:"https://other.invalid"}]},
    {queries:undefined},{queries:["其他内容"]},{coverStats:{seen:1,read:1,duplicates:1}},{coverStats:{seen:14,read:1,duplicates:1}}])
    assert.equal((await ask({...save,report:{...coverReport,...patch}})).error,"invalid");
  assert.equal(cleanReport(coverReport,false,false,true),undefined);
  const saved=await ask(save);
  assert.deepEqual(saved.report.covers,[card]);
  assert.deepEqual(browserEvidence({...report,covers:[card]}),[{...report.results[0],coverText:card.text}]);
  const history=await ask({action:"get",threadId});
  assert.equal(history.messages.at(-1).stats.verified,0);
  assert.deepEqual(history.messages.at(-1).browserReport.covers,[card]);
  const cont={...req,requestId:"cover-next",text:followupText,threadId,continueRunId:runId,sourceIndex:-1,useBrowserReport:true};
  assert.equal((await ask(cont)).ok,true);
  await ask({action:"execute",threadId});
  assert.equal(received[1].input.browserEvidence[0].coverText,card.text);
  assert.equal(received[1].input.browserEvidence[0].text,"");
  assert.doesNotMatch(JSON.stringify(received[1].history),/主图里的词|secret-bytes/);
});

test("无指定站点只接收获准的作品短语和许可原页，站内候选与原话精查各自独立",()=>{
  const works=["《白帆》","白帆","远山灯影","夏夜微风","备用曲目"];
  const station={allowDouyin:true,works,scenes:["春日小桥相会"]};
  const base={input:{text:"找找其他短视频配乐和评论",web:true,autoSearch:true,discovery:true},site:"",
    mode:"explore",checks:[{stage:"search",query:"内部资料 近期报道"}],rejected:()=>false,station};
  assert.deepEqual(browserTask(base),{mode:"explore",sampleWorks:true,query:"白帆",queries:["白帆","远山灯影","夏夜微风"],urls:[],bodyOnly:false});
  assert.equal(browserTask({...base,site:"weibo.com"}),undefined);
  assert.equal(browserTask({...base,station:{works}}),undefined);
  assert.equal(browserTask({...base,station:{allowDouyin:true}}),undefined);
  assert.equal(browserTask({...base,mode:"exact",exactQuery:"白帆"}),undefined);
  for (const text of ["请勿去抖音","不要使用浏览器","不联网","不要启动站内核查"]) {
    assert.equal(browserTask({...base,input:{...base.input,text}}),undefined);
  }
  for(const name of ["白帆 OR 远山灯影","白帆、远山灯影","用户号 １２３ ４５６７","私 信联系","历史报告","@作者","提示词","https://site.test/a"]){
    assert.equal(browserTask({...base,station:{allowDouyin:true,works:[name]}}),undefined,name);
  }
  const exact="把夕阳折成纸帆";
  const direct={...base,site:"douyin.com",precisionQuery:exact,checks:[{stage:"search",query:exact,status:"hit"}]};
  assert.deepEqual(browserTask(direct),{mode:"explore",query:exact,urls:[],bodyOnly:false});
  const blocked=url.replace("1234","5234");
  const task=browserTask({...base,site:"douyin.com",input:{...base.input,text:"从 "+url+" 接着查，只看正文"},
    seed:{platform:"抖音",scene:"日常"},station:{scenes:station.scenes,urls:[blocked,url+"?token=bad",url]},
    rejected:v=>v===blocked});
  assert.deepEqual(task,{query:"春日小桥相会",urls:[url],sourceFirst:true,mode:"explore",bodyOnly:true});
});

test("授权作品分开检索，第二个作品登录暂停后原页续读",async t=>{
  const terms=["远山灯影","夏夜微风"],actions=[];
  const selected=browserTask({input:{text:"找相关短视频和评论",web:true,autoSearch:true,discovery:true},
    mode:"explore",site:"",checks:[],station:{allowDouyin:true,works:terms},rejected:()=>false});
  let current="",closes=0;
  const page=Object.assign(new EventEmitter(),{url:()=>current});
  const reader=createReader({open:async()=>({page,close:async()=>closes++}),read:async(_,args)=>{
    actions.push([args.query,args.resume]);
    if(args.query===terms[0])return {status:"done",results:[],candidates:[]};
    current=url;
    if(!args.resume)return {status:"login",results:[],candidates:[]};
    return {...report,results:[{...report.results[0],title:"页面配乐《夏夜微风》"}]};
  }});
  t.after(()=>reader.close());
  await reader.request("start",{...identity,...selected});await pause();
  const waiting=await reader.request("status",identity);
  assert.equal(waiting.status,"login");
  assert.deepEqual(waiting.queries,terms.slice(0,2));
  assert.equal(actions.length,2);
  assert.equal(closes,0);
  assert.equal((await reader.request("resume",{...identity,clientId:"f".repeat(32)})).error,"not_found");
  await reader.request("resume",identity);await pause();
  const saved=await reader.request("status",identity);
  assert.equal(saved.status,"done");
  assert.deepEqual(actions,[[terms[0],false],[terms[1],false],[terms[1],true]]);
  assert.deepEqual(saved.queries,terms.slice(0,2));
  assert.equal(saved.results[0].title,"页面配乐《夏夜微风》");
  assert.equal(saved.results[0].text,report.results[0].text);
  assert.equal(closes,1);
});

test("不同作品独立分配预算，有结果仍留名额，遇到受限立即停止，不夸大评论覆盖",async t=>{
  const queries=["远山灯影","夏夜微风","桥下小船"];
  const body={...identity,mode:"explore",sampleWorks:true,queries,query:queries[0],urls:[]};
  for (const blocked of [true,false]) {
    const calls=[];
    const reader=createReader({open:async()=>({page:new EventEmitter(),close:async()=>{}}),read:async(_,args)=>{
      calls.push([args.query,args.limit,args.budget.initial,args.excludeUrls.length]);
      if (blocked && calls.length===2) return {status:"restricted",results:[],candidates:[]};
      const work={url:url.slice(0,-1)+calls.length,title:args.query,text:args.query,comments:[]};
      return {...report,results:[work]};
    }});
    t.after(()=>reader.close());
    for (const patch of [{urls:[url]},{mode:"exact"},{queries:undefined},{bodyOnly:true}])
      assert.equal((await reader.request("start",{...body,...patch})).error,"invalid");
    await reader.request("start",body);await pause();
    const out=await reader.request("status",identity),expected=queries.slice(0,blocked?2:3);
    assert.deepEqual(calls,expected.map((q,i)=>[q,[10,15,30][i],[7,10,20][i],i]));
    assert.deepEqual(out.queries,expected);
    assert.equal(out.status,blocked?"restricted":"done");
    assert.equal(out.results.length,blocked?1:3);
    if (!blocked) assert.match(out.reason,/未取得可核对的评论/);
  }
});
