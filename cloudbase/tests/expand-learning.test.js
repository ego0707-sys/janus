"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { database } = require("./memory-db");
const { service } = require("../functions/expandAgent");
const { loadCatalog } = require("../functions/expandAgent/materials");
const { selectExperience, wantsFollowup } = require("../functions/expandAgent/learning");

const env = { OPENAI_API_KEY:"fixture", OPENAI_MODEL:"gpt-test", XAI_API_KEY:"fixture", XAI_MODEL:"grok-test" };
const jpeg = "data:image/jpeg;base64," + fs.readFileSync(path.join(__dirname, "../../media/rad-075-01.jpg")).toString("base64");
const url = "https://post.example/1";
const sample = { url, title:"量表颜值打分", evidence:"按图给我评分" };
const text = "核对颜值打分量表的同款";
const feedback = { action:"feedback", index:0, decision:"exclude", reason:"只提到评分，没有按表晒图" };
const load = async input => ({ catalog:[], images:input.images, warnings:[], revision:"snapshot" });
function fixture(options = {}) {
  const db = database();
  const calls = [];
  const server = service({ db, env, load, investigate:async args => {
    calls.push(args);
    const focus = args.input.continuation?.focus || args.input.text;
    return {text:"本轮已完成", needsSearch:true, focus, criteria:["核对原图量表"], exclusions:["排除搬运"],
      targetPlatforms:["小红书"], sources:[sample], checks:[{stage:"search",query:"评分 "+calls.length}]};
  },...options});
  let id = 0;
  const ask = (event,user="a") => server.dispatch(user,event);
  const submit = patch => ({ action:"submit", model:"gpt", searchWeb:"auto", text, requestId:"trial-id-"+(++id), ...patch });
  async function run(patch = {},user) {
    const queued = await ask(submit(patch),user);
    assert.equal(queued.ok,true,queued.error);
    const threadId = queued.thread.id;
    const complete = await ask({action:"execute",threadId},user);
    const reply = complete.messages.at(-1);
    assert.equal(complete.thread.status,"done",reply.text);
    return {threadId,runId:reply.runId,reply};
  }
  return {db,calls,ask,submit,run};
}

test("省略主语的同类追问复用当前调查素材，独立话题和新输入不借用旧图",async()=>{
  const {run,calls} = fixture();
  const {threadId} = await run({images:[jpeg]});
  const result=await run({threadId,text:"找找还有没有其他类似的？"});
  assert.equal(result.reply.experience.continued,true);
  assert.deepEqual(calls[1].input.images,[jpeg]);
  assert.equal(calls[1].input.continuation.seedText,text);
  const ask=(text,extra={})=>wantsFollowup({autoSearch:true,text,images:[],clueIds:[],...extra});
  assert.equal(ask("那还有同类样本吗"),true);
  for(const s of ["有没有类似的摄影器材","解释一下‘有没有类似的’","不要找类似的","这张照片里还有类似的吗"])
    assert.equal(ask(s),false,s);
  assert.equal(ask("还有类似的吗",{images:[jpeg]}),false);
  const other=await run({threadId,text:"那还有类似的吗？",model:"grok"});
  assert.equal(other.reply.experience.continued,true);
  assert.deepEqual(calls[2].input.images,[]);
});

test("RAD-075 继续查会重新读取三张原图，点选早期来源只接续该分支并排除后续无关对话", async () => {
  const {run,calls} = fixture({load:(input,signal) => loadCatalog(input,signal,
    async url => new Response(fs.readFileSync(path.resolve(__dirname,"../..",new URL(url).pathname.slice("/janus/".length)))))});
  const first = await run({clueIds:["RAD-075"]});
  const {threadId} = first;
  const second = await run({threadId,text:"继续查"});
  const revised = calls[1].input;
  assert.deepEqual(revised.imageRefs,["RAD-075","RAD-075","RAD-075"]);
  assert.deepEqual(revised.images,calls[0].input.images);
  assert.deepEqual(revised.continuation.previousQueries,["评分 1"]);
  assert.deepEqual(revised.continuation.targetPlatforms,["小红书"]);
  assert.deepEqual(revised.continuation.exclusions,["排除搬运"]);
  assert.ok(second.reply.experience.continued);
  const fresh = await run({threadId,text:"换个话题，看看古风歌的藏头接话"});
  assert.equal(fresh.reply.experience.continued,false);
  assert.deepEqual(calls[2].input.images,[]);
  const branch = await run({threadId,text:"沿这条来源继续查。",continueRunId:first.runId,sourceIndex:0});
  assert.equal(branch.reply.experience.seedTitle,sample.title);
  assert.deepEqual(calls[3].input.continuation.urls,[url]);
  assert.equal(calls[3].input.continuation.sourceEvidence,sample.evidence);
  assert.deepEqual(calls[3].input.continuation.previousQueries,["评分 1"]);
  assert.deepEqual(calls[3].history.map(m => m.runId),[first.runId,first.runId]);
});

test("用户上传图仅同一路由沿用，禁网延续至明确允许，换模型不传旧图片",async () => {
  const {run,calls} = fixture();
  const {threadId} = await run({images:[jpeg],text:"只看图片，别联网"});
  await run({threadId,text:"继续查"});
  assert.deepEqual(calls[1].input.images,[jpeg]);
  assert.equal(calls[1].input.web,false);
  await run({threadId,text:"换一组关键词再搜"});
  assert.equal(calls[2].input.web,false);
  const changed = await run({threadId,model:"grok",text:"现在联网，继续查"});
  assert.deepEqual(calls[3].input.images,[]);
  assert.equal(calls[3].input.web,true);
  assert.ok(changed.reply.checks.some(c => c.status === "restricted" && c.query === "上轮上传图片"));
  for (const patch of [{text:"换个话题再查一下"},{text:"继续查 DOM-7"},{text:"继续查 "+url},{images:[jpeg]},{clueIds:["DOM-4"]}])
    assert.equal(wantsFollowup({autoSearch:true,text:"继续查",images:[],clueIds:[],...patch}),false);
});

test("整轮及逐条采纳或排除、并发保存、修改、历史读取与清除均不消耗提交额度",async () => {
  const {ask,run,submit} = fixture({env:{...env,EXPAND_DAILY_LIMIT:"1"}});
  const {threadId,runId} = await run();
  const record = {...feedback,threadId,runId};
  const get = async () => (await ask({action:"get",threadId})).messages.at(-1).feedback;
  const writes = await Promise.all([ask(record),ask({...record,index:-1,decision:"keep",reason:"  有原图  "})]);
  assert.ok(writes.every(x => x.ok));
  assert.deepEqual((await get()).map(f => f.reason),[record.reason,"有原图"]);
  await ask({...record,decision:"keep",reason:"补上了原图"});
  assert.deepEqual((await get()).map(f => f.reason),["有原图","补上了原图"]);
  assert.equal((await ask({...record,decision:"clear",reason:""})).feedback.length,1);
  assert.equal((await ask({...record,decision:"clear",index:-1})).feedback.length,0);
  assert.deepEqual(await get(),[]);
  assert.equal((await ask(submit({threadId}))).error,"quota");
});

test("反馈与接续严格校验所属成员、对话、序号、内容与请求幂等，忽略伪造的经验",async () => {
  const {run,ask,submit,calls} = fixture();
  const {threadId,runId} = await run({lessons:[feedback],continuation:{urls:[url]}});
  assert.deepEqual(calls[0].input.lessons,[]);
  assert.equal(calls[0].input.continuation,undefined);
  const other = await run();
  const item = {...feedback,threadId,runId};
  for (const patch of [{reason:"  "},{decision:"publish"},{reason:"长".repeat(301)},{index:-2},{index:"0"},{index:1.2}])
    assert.equal((await ask({...item,...patch})).error,"invalid");
  assert.equal((await ask(item,"b")).error,"not_found");
  for (const patch of [{threadId:other.threadId},{runId:other.runId},{index:9}])
    assert.equal((await ask({...item,...patch})).error,"not_found");
  const next = submit({threadId,text:"接着查",continueRunId:runId,sourceIndex:0});
  assert.equal((await ask(next,"b")).error,"not_found");
  assert.equal((await ask({...next,threadId:other.threadId})).error,"not_found");
  assert.equal((await ask({...next,sourceIndex:10})).error,"not_found");
  assert.equal((await ask({...next,sourceIndex:null})).error,"invalid");
  assert.ok((await ask(next)).ok);
  assert.equal((await ask(item)).error,"busy");
  assert.ok((await ask(next)).ok);
  assert.equal((await ask({...next,sourceIndex:-1})).error,"conflict");
});

test("个人反馈只在本人相关线索上复用，团队只参考相关已发布经验，撤回即时生效",async () => {
  const {db,run,ask,calls} = fixture();
  const add = (name,status,confirmedAtMs) => db.collection("experience_skills").doc(name)
    .set({ name,status,confirmedAtMs,description:name });
  await add("颜值打分核验","published",1);
  await add("颜值打分草稿","draft",15);
  for (let i=0; i<10; i++) await add("古风歌曲藏头互动"+i,"published",2+i);
  const first = await run();
  const record = { ...feedback,threadId:first.threadId,runId:first.runId };
  await ask(record);
  const next = await run({text:"看看颜值打分量表的新手法"});
  assert.deepEqual(next.reply.experience.skills,["颜值打分核验"]);
  assert.deepEqual(next.reply.experience.lessons,[{reason:record.reason,decision:"exclude",title:sample.title}]);
  assert.deepEqual(calls[1].input.lessons,[{decision:"exclude",reason:record.reason,url,title:sample.title}]);
  assert.deepEqual((await run({text:"查找古风歌曲的改词和接话"})).reply.experience.lessons,[]);
  assert.deepEqual((await run({},"b")).reply.experience.lessons,[]);
  await ask({...record,decision:"clear"});
  assert.deepEqual((await run()).reply.experience.lessons,[]);
  const different = selectExperience({text:"找评论区互动的同款",clueIds:[]},[],[],[
    {clueIds:[],title:"评论区互动的同款",focus:"评论区互动的同款",reason:"无关"}]);
  assert.deepEqual(different.lessons,[]);
});

test("真实调查引擎根据反馈在读取前过滤被排除来源，并把结果交还历史",async () => {
  const visited = [];
  const {run,ask} = fixture({
    investigate:undefined,modelTools:()=>({modelId:"gpt-test",plan:async ({input})=>({
      focus:text,needsSearch:true,queries:[],directions:[{kind:"same",hypothesis:"按图评分",query:input.continuation?"按表评价新词":"量表打分"}]}),
      search:async()=>({status:"ok",results:[sample]}),
      assess:async ({pages})=>({findings:pages.map(p=>({url:p.url,relation:"unknown",matchKind:"unknown",reason:"只有评价"})),queries:[]})}),
    inspector:()=>async ({url})=>{visited.push(url);return {status:"ok",url,text:"量表颜值打分"};}
  });
  const first = await run();
  assert.equal(first.reply.trails[0].kind,"same");
  const {threadId,runId} = first;
  assert.ok((await ask({...feedback,threadId,runId})).ok);
  const second = await run({threadId,text:"继续查"});
  assert.deepEqual(visited,[url]);
  assert.ok(second.reply.checks.some(c => c.reason.includes("按反馈排除")));
  assert.deepEqual((await ask({action:"get",threadId})).messages.at(-1),second.reply);
});

test("明确把过去排除的材料另作选题时，只返回最相关已核查网址，不拿历史判断当引文",() => {
  const { continuation } = require("../functions/expandAgent/learning");
  const checks=[
    {stage:"inspect",status:"restricted",query:"https://post.example/gate",reason:"逆行人生影评高志垒"},
    {stage:"inspect",status:"miss",query:url,reason:"这是电影逆行人生影评，高志垒从程序员改送外卖，不属于自嘲求职处境。"},
    {stage:"inspect",status:"miss",query:"https://post.example/2",reason:"只提到电影"}];
  const r={input:{text:"查学历自嘲",clueIds:[]},reply:{checks}};
  const pivot="把刚才查到的逆行人生影评单独成题，看看作者怎样比喻高志垒。";
  const c=continuation(r,r,null,[r],pivot);
  assert.deepEqual(c.revisit,[url]);
  assert.equal(c.sourceEvidence,undefined);
  assert.deepEqual(continuation(r,r,null,[r],"继续查").revisit,[]);
  assert.deepEqual(continuation(r,r,null,[r],"上次的古风歌曲，另作独立选题").revisit,[]);
  assert.deepEqual(continuation(r,r,sample,[r],pivot).revisit,[]);
});
