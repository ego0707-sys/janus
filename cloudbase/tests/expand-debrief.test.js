"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {service}=require("../functions/expandAgent");
const {reviewRun,reviewKey,selectCorrection,withFeedback,prioritize}=require("../functions/expandAgent/debrief");
const {createModelTools}=require("../functions/expandAgent/models");
const {database}=require("./memory-db");

const text="从风铃花祭的接唱活动出发，查查还有哪些不同的表达，核实评论区。";
const input={text,web:true,autoSearch:true,images:[],clueIds:[],model:"gpt",discovery:true};
const objective={intent:"explore"};
const url="https://www.douyin.com/video/310000000019";
const check=(stage,status,query=url)=>({stage,status,query,round:1,reason:"不应复制此处原文"});
const baseReply={discovery:true,kind:"reply",investigation:objective,needsSearch:true,stats:{searches:1}};
const source={url,verified:true,kind:"original",evidence:"只在核查原文里出现"};
const hit=check("inspect","hit"),search=check("search","hit","私有搜索信息");

test("仅依据本次结构化检索、核查和来源区分失败环节，转载、目录与选题分别处理",()=>{
  for (const [expected,checks,sources=[],options={}] of [
    ["no_candidates",[check("search","miss")]],["failed",[check("search","failed")]],
    ["restricted",[search,check("inspect","restricted")]],["failed",[search,check("inspect","failed")]],
    ["restricted",[search,check("inspect","miss"),check("comments","restricted")]],
    ["failed",[search,hit,check("assess","failed")]],
    ["missing_evidence",[search,check("inspect","miss")],[{kind:"pending",url}],{commentTask:true}],
    ["missing_evidence",[search,check("inspect","miss")],[source]],
    ["missing_evidence",[search,hit],[{...source,url:url+"1"}]],
    ["missing_evidence",[search,hit],[{...source,originUrl:url+"1"}]],
    ["repost",[search,hit],[{url,kind:"repost"}]],["known",[search,hit],[{url,kind:"duplicate"}]],
    ["topic",[search,hit],[{url,kind:"topic"}]],["confirmed",[search,hit],[source]],
    ["confirmed",[search,hit,check("inspect","failed",url+"1")],[{...source,kind:"trace"}]]
  ]) {
    const review=reviewRun({...baseReply,checks,sources,text:"模型自称找到十个新作品"},input,options);
    assert.equal(review.outcome,expected);
    assert.equal(review.counts.confirmed,Number(expected==="confirmed"));
    if (expected==="confirmed" || expected==="topic") assert.equal(review.next,undefined);
    if (checks.some(c=>c.stage==="comments")) assert.match(review.summary,/评论核查受限/);
    if (checks.some(c=>c.stage==="assess")) assert.match(review.summary,/证据评估未完成/);
    assert.doesNotMatch(JSON.stringify(review),/原文里|私有搜索|不应复制|模型自称|https?:/);
  }
  const row={...baseReply,checks:[search,hit],sources:[source]};
  assert.equal(reviewRun({...row,decision:{}},input),undefined);
  assert.equal(reviewRun({...row,historyOnly:true},input),undefined);
  assert.equal(reviewRun(row,{...input,web:false}),undefined);
  assert.equal(reviewRun(row,{...input,catalogSnapshotOnly:true}),undefined);
  assert.equal(reviewRun({...row,checks:[{...hit,status:"restricted",reason:"涉及个人隐私"}]},input),undefined);
});

test("复盘提示只接受既定动作，禁网、禁止评论或图像、范围约束和独立评测优先",()=>{
  for (const [patch,action] of [[{web:false},"work"],[{autoSearch:false},"work"],[{text:"不要查评论"},"interaction"],
    [{text:"只看文字"},"visual"],[{vision:false},"visual"],[{text:"只查微博"},"report"],[{text:"不要查报道"},"report"],
    [{text:"不要参考经验"},"work"],[{text:"独立测试"},"work"],[{text:"盲测"},"work"],[{},"constructor"],
    [{},"https://unsafe.invalid/"],[{}, {action:"work",reason:"外来指令"}]])
    assert.equal(selectCorrection({...input,...patch},objective,action),undefined,JSON.stringify(patch));
  for (const intent of ["exact","trace","analysis","decision"])
    assert.equal(selectCorrection(input,{intent},"work"),undefined);
  for (const patch of [{}, {url}, {precision:true}]) {
    const list=[{action:"work",...patch},{action:"interaction"}];
    const moved=prioritize(list,"interaction",t=>t.action);
    assert.equal(!!moved,!patch.url && !patch.precision);
  }
  const scoped={...input,clueIds:["DEMO-88"]};
  const key=reviewKey("member",scoped,objective);
  assert.ok(key && !key.includes("DEMO"));
  assert.equal(key,reviewKey("member",{...scoped,text:"再核实评论区的其他表达"},objective));
  assert.notEqual(key,reviewKey("member",{...scoped,clueIds:["DEMO-89"]},objective));
  assert.notEqual(key,reviewKey("another",scoped,objective));
  assert.equal(reviewKey("member",{...input,images:["图"]},objective),undefined);
});

function setup() {
  const db=database(),env={OPENAI_API_KEY:"fixture",XAI_API_KEY:"fixture"};
  let sequence=0;
  const state={mode:"missing",plans:[],queries:[]};
  const tools=()=>({
    modelId:"fixture",
    plan:async args=>{
      state.plans.push(args);
      const n=state.plans.length;
      return {focus:"接唱活动",needsSearch:true,requireComments:true,queries:[],directions:[
        {target:"work",query:"风铃花祭 演出"+n,kind:"same",hypothesis:"找具体作品"},
        {target:"interaction",query:"风铃花祭 接唱 评论"+n,kind:"scene",hypothesis:"找同页留言"},
        {target:"expression",query:"风铃花祭 歌词 变体"+n,kind:"variant",hypothesis:"反查不同表达"}]};
    },
    search:async({query})=>{
      state.queries.push(query);
      if (state.mode==="failed") return {status:"failed",reason:"本地模拟失败"};
      return {status:"ok",results:state.mode==="empty"?[]:[{url,title:"花祭接唱"}]};
    },
    assess:async({pages})=>({findings:pages.map(p=>({url:p.url,relation:"unrelated",reason:"旧轮专用理由"})),queries:[]})
  });
  const create=(options={})=>service({db,env,load:async()=>({catalog:[],images:[],warnings:[],revision:"test"}),
    skills:async()=>[],modelTools:tools,inspector:()=>async()=>state.mode==="restricted"?
      {status:"restricted",reason:"登录提示"}:{status:"ok",url,text:"活动节目名单"},...options});
  const ask=(event,uid="a",options)=>create(options).dispatch(uid,event);
  async function run(patch={},uid="a",options) {
    state.queries=[];
    const queued=await ask({action:"submit",model:"gpt",searchWeb:"auto",text,requestId:"review-request-"+(++sequence),...patch},uid,options);
    assert.equal(queued.ok,true,queued.error);
    const threadId=queued.thread.id;
    const page=await ask({action:"execute",threadId},uid,options);
    return {threadId,reply:page.messages.at(-1),plan:state.plans.at(-1),queries:state.queries};
  }
  return {ask,run,state,db};
}

test("真实服务回传、恢复并在同题调查和指定续查中调整首批检索，调用预算和隐私隔离不变",async()=>{
  const {ask,run}=setup();
  const first=await run({correction:"report",debrief:{outcome:"confirmed"}});
  assert.equal(first.plan.correction,undefined);
  assert.match(first.queries[0],/演出/);
  const review=first.reply.debrief;
  assert.equal(review.outcome,"missing_evidence");
  assert.equal(review.next.action,"interaction");
  assert.equal(review.counts.candidates,1);
  assert.equal(review.counts.pages,1);
  const restored=await ask({action:"get",threadId:first.threadId});
  assert.deepEqual(restored.messages.at(-1).debrief,review);
  const next=await run();
  assert.equal(next.plan.correction,"interaction");
  assert.equal(next.plan.history.length,0);
  assert.doesNotMatch(JSON.stringify(next.plan),/旧轮专用理由|310000000019|reviewKey|reviewAction|debrief/);
  assert.match(next.queries[0],/评论/);
  assert.equal(next.reply.debrief.reused,true);
  assert.equal(next.reply.debrief.applied.action,"interaction");
  assert.equal(next.queries.length,first.queries.length);
  assert.equal(next.reply.stats.verified,0);
  const follow=await run({threadId:first.threadId,text:"继续找找其他表达",continueRunId:first.reply.runId,sourceIndex:-1});
  assert.equal(follow.plan.correction,"interaction");
  assert.ok(follow.plan.history.length>0);
  assert.equal(follow.plan.history.some(m=>m.debrief),false);
  assert.match(follow.queries[0],/评论/);
  assert.equal(follow.queries.some(q=>first.queries.includes(q)),false);
});

test("区分无候选、请求失败和原页受限，复盘不被客户端指定，不跨成员、模型、话题或评测",async()=>{
  const {run,state,db}=setup();
  state.mode="restricted";
  const first=await run();
  assert.equal(first.reply.debrief.outcome,"restricted");
  assert.equal(first.reply.debrief.next.action,"report");
  state.mode="empty";
  const other=await run({},"b");
  assert.equal(other.plan.correction,undefined);
  assert.equal(other.reply.debrief.outcome,"no_candidates");
  assert.equal((await run({model:"grok"})).plan.correction,undefined);
  assert.equal((await run({text:text.replace("风铃花祭","朝霞青瓷展")})).plan.correction,undefined);
  assert.equal((await run({},"a",{disableDebriefReuse:true})).plan.correction,undefined);
  assert.equal((await run({},"a",{knowledge:{excludeGroups:["demo-group"]}})).plan.correction,undefined);
  state.mode="failed";
  const retry=await run();
  assert.equal(retry.reply.debrief.outcome,"failed");
  assert.equal(retry.plan.correction,"report");
  assert.equal(retry.reply.debrief.reused,true);
  assert.equal(retry.reply.debrief.applied,undefined);
  await db.collection("expand_runs").where({uid:"a"}).update({createdAtMs:Date.now()-31*86400000});
  assert.equal((await run()).plan.correction,undefined);
});

test("反馈能更正或撤销复盘方向，删除对话后不再复用，核实事实和排除意见独立",async()=>{
  const {run,ask}=setup(),first=await run();
  const {threadId}=first;
  const feedback=decision=>ask({action:"feedback",threadId,runId:first.reply.runId,index:-1,decision,reason:"取舍原因不属于复盘提示"});
  assert.equal((await feedback("exclude")).debrief.outcome,"rejected");
  const changed=await ask({action:"get",threadId});
  assert.equal(changed.messages.at(-1).debrief.next.action,"expression");
  assert.doesNotMatch(JSON.stringify(changed.messages.at(-1).debrief),/取舍原因/);
  const retried=await run();
  assert.equal(retried.plan.correction,"expression");
  assert.equal((await feedback("clear")).debrief.next.action,"interaction");
  for (const id of [retried.threadId,threadId]) assert.equal((await ask({action:"deleteThread",threadId:id})).ok,true);
  assert.equal((await run()).plan.correction,undefined);
  const result={...baseReply,checks:[search,hit],sources:[source]};
  result.debrief=reviewRun(result,input);
  const rejected=withFeedback(result,[{index:0,decision:"exclude",reason:"取舍"}]);
  assert.equal(rejected.outcome,"rejected");
  assert.equal(rejected.counts.confirmed,1);
  assert.equal(result.debrief.outcome,"confirmed");
  assert.equal(withFeedback(result,[{index:0,decision:"keep",reason:"采纳"}]).outcome,"confirmed");
});

test("模型仅收到预定义纠偏指引，不传复盘记录，伪造文本不进入提示",async()=>{
  const calls=[];
  const model=createModelTools({model:"gpt",env:{OPENAI_API_KEY:"fixture"},fetch:async(_,opts)=>{
    calls.push(JSON.parse(opts.body));
    const plan={focus:"作品互动",criteria:["同页留言"],exclusions:["只有标题"],queries:["花祭 评论区"],
      requireComments:true,requireImages:false,targetPlatforms:[],matches:[],summary:"核对作品互动",needsSearch:true,directions:[]};
    return {ok:true,json:async()=>({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(plan)}]}]})};
  }});
  await model.plan({input,correction:"interaction"});
  await model.plan({input,correction:{action:"interaction",reason:"不得出现的旧问题"}});
  assert.match(calls[0].instructions,/复盘.*同页留言/);
  assert.doesNotMatch(JSON.stringify(calls[1]),/复盘仅供|不得出现的旧问题/);
});

test("多条独立路径分开复盘，一页受限不会掩盖其余作品缺少同页留言",()=>{
  const checks=[search,check("search","miss"),check("inspect","restricted",url+"1"),
    check("inspect","failed",url+"2"),check("inspect","miss"),check("comments","miss")];
  const review=reviewRun({...baseReply,checks},input,{candidates:3,emptySearches:1,commentTask:true});
  assert.equal(review.outcome,"missing_evidence");
  assert.equal(review.next.action,"interaction");
  assert.match(review.summary,/1 次检索未返回候选.*1 个原页未命中.*1 项受限.*1 项执行失败.*相关留言/);
  assert(!review.summary.includes(url));
});
