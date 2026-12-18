"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {cleanReport,compactReport,followupText,reportByteLimit}=require("../functions/expandAgent/browser");
const {service}=require("./archived-browser-fixture");
const {database}=require("./memory-db");

const work=i=>"https://www.douyin.com/video/"+(710000000000+i);
const queries=["山风吹进窗","雪地画圈","晚灯初上"];
const task={mode:"explore",queries,query:queries[0],sampleWorks:true,urls:[],bodyOnly:false};
const fromDevice=(report,mode="explore")=>cleanReport(report,false,true,false,mode);
const fromCloud=(report,mode="explore")=>cleanReport(report,false,false,false,mode);
const list=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
const id=p=>p.url.split("/").pop();
function fullBatch() {
  const results=list(30,i=>({url:work(i),text:i===29?"新画面里出现的反向表达":"相似曲调",title:queries[0],
    comments:list(10,j=>({text:"听众一起合唱第"+j+"段",position:"评论 "+(91+j)+" · 回复 100",author:"姓名不传"})),
    ...(i===29?{visuals:[{kind:"frame",text:"光影定格后留下的诗句",raw:"原图不传"}]}:{}),verified:true}));
  const covers=list(100,i=>({url:work(i+100),text:i===99?"晚灯初上 街道的新招牌":"休息片刻",image:"原图不传"}));
  const candidates=list(100,i=>({url:work(i+300),title:"其他演出"+i}));
  return {status:"done",queries,results,covers,candidates,coverage:{works:30,comments:3000,frames:1,author:"姓名不传"},
    coverStats:{seen:100,read:100,duplicates:0},verified:500};
}

test("本机可筛足额批次，每组保留实际读到的作品，云端只收少量候选和计数",()=>{
  const report=fullBatch();
  const local=fromDevice(report);
  assert.equal(local.results.length,30);
  assert.equal(local.covers.length,100);
  assert.equal(local.candidates.length,100);
  assert.equal(fromCloud(report),undefined);
  const origins=new Map(report.results.map((p,i)=>[id(p),queries[Math.floor(i/10)]]));
  const sample=compactReport(report,task,origins);
  assert.deepEqual(sample.coverage,{works:30,comments:3000,frames:1});
  assert.equal(sample.results.length,6);
  assert.equal(sample.covers.length,12);
  assert.equal(sample.candidates.length,12);
  assert.ok(sample.covers.some(p=>p.url===work(199)));
  assert.ok(sample.results.some(p=>p.url===work(29)));
  assert.deepEqual(new Set(sample.results.map(p=>origins.get(id(p)))),new Set(queries));
  assert.equal(sample.results[0].comments[9].position,"评论 100 · 回复 100");
  assert.doesNotMatch(JSON.stringify(sample),/姓名不传|原图不传|verified|origins/);
  assert.deepEqual(fromCloud(sample),sample);
  assert.doesNotMatch(JSON.stringify(report),/本机核查数据未通过/);
});

test("起点作品优先，只有标题不能挤掉正文，已在本机读过的页面不作为未读链接重新带回",()=>{
  const full=fullBatch();
  full.results[25].comments=[];
  full.results[25].text="";
  full.candidates=[{url:work(15)},{url:work(121)},...full.candidates.slice(2)];
  const selected=compactReport(full,{...task,sourceFirst:true,urls:[work(22)]});
  assert.equal(selected.results[0].url,work(22));
  assert.equal(selected.results.some(p=>p.url===work(25)),false);
  assert.equal(selected.candidates.some(p=>[work(15),work(121)].includes(p.url)),false);
  full.results[0].text="138 1234 5678";
  full.results[0].comments=[{text:"私信获取联系方式"}];
  assert.ok(!fromDevice(full).results.some(p=>p.url===work(0)));
});

test("范围、计数、评论位置和每作摘录均有硬上限，旧协议与精准查找不能靠伪造汇总扩容",()=>{
  const full=fullBatch(),small=compactReport(full,task);
  for(const coverage of [{works:31,comments:100},{works:0,comments:0},{works:6,comments:601},{works:6,comments:1},
    {works:30,comments:3001},{works:6,comments:60,frames:0},{works:6,comments:60,frames:31},
    {works:6.5,comments:59},{works:"30",comments:100},{works:30,comments:NaN},null])
    assert.equal(fromCloud({...small,coverage}),undefined);
  assert.equal(fromCloud({...small,coverage:undefined}),undefined,"旧版主图数上限保持 36");
  assert.equal(fromCloud(small,"exact"),undefined);
  assert.equal(fromDevice({...full,candidates:[...full.candidates,{url:work(500)}]}),undefined);
  assert.equal(fromDevice({...full,results:[...full.results,full.results[0]]}),undefined);
  assert.equal(fromDevice({...full,covers:[...full.covers,full.covers[0]]}),undefined);
  assert.equal(fromCloud({...small,coverStats:{seen:101,read:100,duplicates:0}}),undefined);
  assert.equal(fromCloud({...small,coverStats:{seen:100,read:100,duplicates:1}}),undefined);
  assert.equal(fromCloud({...small,coverStats:undefined}),undefined);
  const sample={status:"done",results:[{url:work(1),text:"演出正文",comments:[]}],candidates:[]};
  const comments=[{text:"有意思的回复",position:"回复 100"}];
  const withComments=list=>({...sample,results:[{...sample.results[0],comments:list}]});
  assert.equal(fromCloud(withComments(comments)).results[0].comments[0].position,"回复 100");
  for(const position of ["评论 0","评论 010","评论 101","回复 200","评论 21 · 回复 101","评论 10 · 某人"])
    assert.equal(fromCloud(withComments([{...comments[0],position}])),undefined,position);
  assert.equal(fromCloud(withComments(list(11,i=>({text:"留言"+i})))),undefined);
  assert.equal(cleanReport({...sample,coverage:{works:1,comments:1}},true,false,false,"explore"),undefined);
  assert.equal(cleanReport({...sample,coverage:{works:1,comments:0,frames:1}},false,false,true,"explore"),undefined);
  assert.deepEqual(fromCloud({...sample,coverage:{works:1,comments:0}}).coverage,{works:1,comments:0});
  assert.ok(fromCloud({...sample,coverStats:{seen:36,read:20,duplicates:2}}));
  assert.equal(fromCloud({...sample,coverStats:{seen:13,read:12,duplicates:0}},"exact"),undefined);
});

test("多字节满额摘录按整条裁减，保留优先评论及覆盖计数，存储字节数仍然有界",()=>{
  const full=fullBatch(),fill=n=>"字".repeat(n);
  for (const p of full.results) {
    Object.assign(p,{title:fill(100),text:fill(480),time:fill(40)});
    p.comments=p.comments.map((c,i)=>({...c,text:fill(219)+i,time:fill(40)}));
    p.visuals=list(5,i=>({kind:"frame",position:fill(40),text:fill(259)+i}));
    p.related=list(4,i=>({url:work(i+900),title:fill(100),relation:"reference"}));
  }
  for(const card of full.covers)Object.assign(card,{title:fill(100),text:fill(260)});
  for(const card of full.candidates)card.title=fill(100);
  full.coverage.frames=150;
  const sample=compactReport(full,task);
  assert.equal(sample.results.length,6);
  assert.ok(sample.results.every(r=>r.comments.length>=5 && r.comments[4].text===fill(219)+"4"));
  assert.equal(sample.coverage.comments,3000);
  assert.equal(sample.coverage.frames,150);
  assert.ok(Buffer.byteLength(JSON.stringify(sample))<=reportByteLimit-2048);
  assert.deepEqual(fromCloud(sample),sample);
});

test("提交、保存和恢复只保留安全汇总，未授权追查不进入模型，授权后仍只传小批摘录",async()=>{
  const seen=[];
  const api=service({db:database(),env:{DEEPSEEK_API_KEY:"fixture"},skills:async()=>[],
    load:async()=>({images:[],catalog:[],warnings:[]}),
    investigate:async({input,history})=>{
      seen.push({input,history});
      return {text:"等待通过原页核实",needsSearch:true,discovery:true,web:true,sources:[],stats:{verified:0},browserTask:task};
    }});
  const call=(event,uid="one")=>api.dispatch(uid,event);
  const req={action:"submit",requestId:"sample-task",text:"查抖音的不同演出",model:"deepseek",searchWeb:"auto"};
  const q=await call(req),threadId=q.thread.id,runId=q.messages[0].runId;
  await call({action:"execute",threadId});
  const full=fullBatch(),report=compactReport(full,task);
  const save={action:"saveBrowserReport",threadId,runId,report};
  assert.equal((await call(save,"other")).error,"not_found");
  for (const patch of [full,{queries:undefined},{queries:["更换入口"]},{coverage:{works:5,comments:500}}])
    assert.equal((await call({...save,report:{...report,...patch}})).error,"invalid");
  const saved=await call(save);
  assert.equal(saved.ok,true);
  assert.deepEqual(saved.report.coverage,report.coverage);
  assert.deepEqual((await call(save)).report,saved.report);
  const reply=(await call({action:"get",threadId})).messages.at(-1);
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.browserReport.results.length,6);
  assert.deepEqual(reply.browserReport.coverage,report.coverage);
  assert.equal(seen.length,1);
  const cont={...req,requestId:"sample-follow",text:followupText,threadId,continueRunId:runId,sourceIndex:-1,useBrowserReport:true};
  assert.equal((await call(cont)).ok,true);
  await call({action:"execute",threadId});
  assert.equal(seen[1].input.browserEvidence.length,18);
  assert.equal(seen[1].input.browserCandidates.length,12);
  assert.doesNotMatch(JSON.stringify(seen[1]),/coverage|coverStats|原图不传|姓名不传|browserReport/);
});
