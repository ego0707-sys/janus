"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {service}=require("./archived-browser-fixture");
const {database}=require("./memory-db");
const fs=require("node:fs"),path=require("node:path");
const images=["rad-075-01","rad-519-01","dom-36-01"].map(n=>"data:image/jpeg;base64,"+
  fs.readFileSync(path.resolve(__dirname,"../../media/"+n+".jpg")).toString("base64"));
const work="https://www.douyin.com/video/7130000000012";
const task={mode:"explore",query:"河上书市",urls:[work],bodyOnly:false};
const text="巡查抖音截图，筛选值得追查的线索";
const quote="把没读完的灯火藏进明天的书页";
const row=(text,area,index=1)=>({area,text,index,relation:"variant",clear:true});
const surface=(kind,...rows)=>({surface:kind,rows,unsafe:false});
const env={OPENAI_API_KEY:"fixture",DEEPSEEK_API_KEY:"fixture",EXPAND_DAILY_LIMIT:"2"};
async function fixture(patch={},read=async({kind})=>kind==="search"?surface("blocked"):
  kind==="comments"?surface(kind,row(quote,"reply")):surface(kind)) {
  const db=database(),model="gpt",owner="owner",calls=[];
  let time=1797482300000,loads=0;
  const options={db,env,skills:async()=>[],now:()=>time,notifyHandoff:async()=>({sent:0}),
    load:async()=>{loads++;return {warnings:[],images:[],catalog:[],revision:"fixture"};},
    modelTools:()=>({modelId:"fixture",readBrowserShot:async p=>{calls.push(p);return read(p);}}),
    investigate:async()=>({kind:"reply",text:"待查",discovery:true,needsSearch:true,focus:"寻找与灯火有关的变体",
      browserTask:{...task,...patch},sources:[]})};
  const call=(action,args={},uid=owner,overrides={})=>service({...options,...overrides}).dispatch(uid,{action,...args});
  const {thread}=await call("submit",{model,text:"找类似表达",searchWeb:"auto",requestId:"seed-test-1"});
  const threadId=thread.id, parent=(await call("execute",{threadId})).messages.at(-1),runId=parent.runId;
  const submit={threadId,model,searchWeb:"auto",continueRunId:runId,sourceIndex:-1,text,requestId:"station-1",images,
    stationReview:{shots:[{kind:"search"},{kind:"comments",url:work},{kind:"work"}]}};
  return {call,db,threadId,runId,submit,calls,loads:()=>loads,advance:()=>{time+=300000;return service(options).tick();}};
}

test("站内截图跨设备接续，受限首图移除后原始图号、作品、历史附件仍对应，重试不重复扣额",async()=>{
  const f=await fixture(),{threadId,runId}=f;
  const t=await f.call("handoffTransfer",{threadId,runId});
  assert(t.handoff.transfer);
  const queued=await f.call("submit",f.submit);
  assert(queued.ok);
  const id=queued.messages.at(-1).runId;
  assert(!(await f.call("attachments",{runId:id})).ok);
  assert(!(await f.call("handoffPeek",{acceptTransfer:true})).handoff);
  const done=await f.call("execute",{threadId});
  const [q,r]=done.messages.slice(-2);
  assert.equal(f.loads(),1);
  assert.equal(f.calls.length,3);
  assert.equal(f.calls[0].objective,"寻找与灯火有关的变体");
  assert.equal(r.stationReview.status,"partial");
  assert.deepEqual(r.stationReview.checks.map(x=>x.status),["restricted","hit","miss"]);
  assert.equal(r.stationReview.items[0].url,work);
  assert.equal(r.stationReview.items[0].shotIndex,1);
  assert.equal(r.stats.verified,0);
  assert.equal(r.searchUsed,false);
  assert.deepEqual(q.stationReview.shots.map(s=>s.imageIndex),[undefined,0,1]);
  assert(!JSON.stringify(done).includes("data:image"));
  assert.deepEqual((await f.call("attachments",{runId:id})).images,images.slice(1));
  assert(!(await f.call("attachments",{runId:id},"other")).ok);
  assert.deepEqual(await f.call("submit",f.submit),done);
  assert.deepEqual(await f.call("execute",{threadId}),done);
  assert.deepEqual(await f.call("get",{threadId}),done);
  assert.equal(f.calls.length,3);
  assert.equal((await f.call("submit",{...f.submit,requestId:"station-2"})).error,"quota");
});

test("只送当前截图给同一模型，一致新原句才进入新的站内任务，保留正文限制",async()=>{
  const f=await fixture({bodyOnly:true},async()=>surface("search",row("24","cover"),row(quote,"cover",2)));
  const s={...f.submit,images:images.slice(0,1),stationReview:{shots:[{kind:"search"}]}};
  assert((await f.call("submit",s)).ok);
  const r=(await f.call("execute",{threadId:f.threadId})).messages.at(-1);
  assert.equal(f.calls.length,2);
  assert.deepEqual(f.calls[1],{kind:"search",image:images[0],verify:true});
  assert.equal(r.stationReview.items.length,1);
  assert.deepEqual(r.browserTask,{mode:"explore",query:quote,urls:[],bodyOnly:true});
  assert.equal(r.stats.verified,0);
});

test("拒绝跨成员、改路由、受限范围、附带指定原话或冒充识图结果",async()=>{
  const f=await fixture();
  for (const patch of [{searchWeb:false},{model:"deepseek"},{text:"额外指令"},{continueRunId:undefined},
    {sourceIndex:0},{searchUploadedImages:true},{clueIds:["RAD-519"]},{stationReview:null},
    {stationReview:{shots:[{kind:"search"}]}},{stationReview:{...f.submit.stationReview,query:"注入"}},
    ...[{kind:"search",url:work},{kind:"comments",url:work+"?query=1"},{kind:"comments",verified:true},
      {kind:"work",imageIndex:2}].map(s=>({stationReview:{shots:[s,...f.submit.stationReview.shots.slice(1)]}}))])
    assert(!(await f.call("submit",{...f.submit,...patch})).ok,JSON.stringify(patch));
  assert(!(await f.call("submit",f.submit,"other")).ok);
  assert(!(await f.call("submit",f.submit,"owner",{env:{...env,OPENAI_MODEL:"gpt-changed"}})).ok);
  for(const scope of [{textOnly:true},{bodyOnly:true}]) {
    const g=await fixture(scope);
    assert(!(await g.call("submit",g.submit)).ok);
  }
  assert(!f.calls.length);
});

test("中断、读图失败、执行前切换路由均清除暂存图片，定时恢复不会重复读取",async()=>{
  for (const mode of ["broken","stale","changed"]) {
    const f=await fixture({},async()=>{throw Error("transport");});
    const id=(await f.call("submit",f.submit)).messages.at(-1).runId;
    if(mode==="stale") {
      const {createStore}=require("../functions/expandAgent/store");
      await createStore(f.db,{now:()=>1797482300000}).claim("owner",f.threadId);
      await f.advance();
    } else await f.call("execute",{threadId:f.threadId},"owner",mode==="changed"?{env:{...env,OPENAI_MODEL:"different"}}:{});
    assert.deepEqual((await f.call("attachments",{runId:id})).images,[]);
    assert.equal((await f.db.collection("expand_assets").where({runId:id}).get()).data.length,0);
    assert.equal(f.calls.length,mode==="broken"?3:0);
  }
});

test("回传同一作品的配乐和评论截图后可从原页接着查，历史与换设备保持一致，未计入新增",async()=>{
  const title="海边小桥",extra="https://www.douyin.com/note/7011223344556";
  const f=await fixture({queries:[task.query,title]},async({kind})=>surface(kind,
    {...row(kind==="work"?title:"水里倒映着灯火",kind==="work"?"music":"comment"),relation:"same"}));
  const result=await f.call("submit",{...f.submit,images:images.slice(0,2),
    stationReview:{shots:[{kind:"work",url:extra},{kind:"comments",url:extra}]}});
  assert.equal(result.ok,true);
  const completed=await f.call("execute",{threadId:f.threadId});
  const reply=completed.messages.at(-1);
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.searchUsed,false);
  assert.equal(reply.stationReview.items.length,2);
  assert.ok(reply.stationReview.items.every(i=>i.reason.includes("同一个链接") && i.url===extra));
  assert.deepEqual(reply.browserTask.urls,[extra,work]);
  assert.equal(reply.browserTask.sourceFirst,true);
  assert.equal(reply.browserTask.query,task.query);
  assert.deepEqual(f.calls[2],{kind:"work",image:images[0],verify:true});
  assert.deepEqual(await f.call("get",{threadId:f.threadId}),completed);
  const transfer=await f.call("handoffTransfer",{threadId:f.threadId,runId:reply.runId});
  assert(transfer.handoff.transfer);
});
