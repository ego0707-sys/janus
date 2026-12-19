"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {database}=require("./memory-db");
const {createSkillLoop}=require("../functions/expandAgent/skill-loop");
const {createStore,read}=require("../functions/expandAgent/store");
const {selectExperience}=require("../functions/expandAgent/learning");
const {publishedSkills}=require("../functions/expandAgent/materials");
const {buildSkill}=require("../functions/experienceApi/draft");

const caller="user-private-name";
const state=db=>read(db.collection("expand_quota").doc("skill_loop_v1"));
const skills=async db=>(await db.collection("experience_skills").where({status:"published"}).get()).data;
const src=n=>"https://festival.example/entry/"+n;
const input={model:"demo",web:true,autoSearch:true,text:"河畔集市还有什么其他说法？",images:[],clueIds:[]};
function example(n) {
  const page=src(n);
  return {role:"reply",kind:"reply",needsSearch:true,discovery:true,searchUsed:true,
    text:"私有调查报告"+n,focus:"内部观察"+n,investigation:{intent:"explore",appliedMethods:[]},
    checks:[{stage:"search",query:"不应记住搜索词"+n,status:"hit",round:1},
      {stage:"inspect",query:page,status:"hit",round:1}],
    sources:[{kind:"original",verified:true,title:"内部活动"+n,url:page,reason:"原始活动页面",
      eventKey:"河畔集市"+n,evidence:"每周活动"+n+"\n评论原文：现场留言"+n,
      matchKind:"scene",surface:"comment",publishedAt:"2026-03-08"}]};
}
function fixture() {
  const db=database();
  let time=1800000000000;
  const now=()=>time;
  const delay=(ms=100)=>{time+=ms;};
  const store=createStore(db,{now,dailyLimit:200});
  const loop=createSkillLoop({db,now,read});
  async function begin(n,patch={},threadId) {
    delay();
    const queued=await store.submit(caller,"request-"+n,threadId,{...input,...patch});
    assert.equal(queued.ok,true,queued.error);
    return store.claim(caller,queued.thread.id);
  }
  async function finish(job,reply) {
    delay();
    assert.equal(await store.finish(job,reply),true);
    return {threadId:job.id,runId:job.runId};
  }
  async function complete(n,reply=example(n),patch={},threadId) {
    return finish(await begin(n,patch,threadId),reply);
  }
  const feedback=(target,decision,index=0,reason="误把重复活动当成独立场次")=>
    store.feedback(caller,{...target,index,decision,reason});
  return {db,store,loop,delay,begin,finish,complete,feedback};
}

test("真实存储提交、提炼、先冻结再用新案例验证，发布的只有通用步骤，无源会话",async()=>{
  const {db,complete,begin,finish}=fixture();
  const first=await complete(1);
  const startedEarly=await begin(9);
  await complete(2);
  assert.equal((await state(db)).methods.comments.stage,"candidate");
  await finish(startedEarly,example(9));
  await complete(3);
  assert.deepEqual(await skills(db),[]);
  await complete(4);
  const [skill]=await skills(db);
  assert.equal(skill.authorName,"Agent 总结");
  assert.match(skill._id,/^agent_loop_v1_[a-z]{3,16}$/);
  assert.match(skill.slug,/^agent-loop-v1-/);
  assert.match(skill.markdown,/## 何时使用.*## 步骤.*## 何时停止.*## 如何核实/s);
  for(const key of ["authorUid","postId","uid","runId","threadId","events","source"]) assert.equal(key in skill,false);
  const stored=JSON.stringify([skill,await state(db)]);
  for(const term of [caller,first.runId,first.threadId,"河畔","私有","内部","搜索词","现场留言","每周活动","festival.example"])
    assert.equal(stored.includes(term),false,term);
  for(const collection of ["experience_posts","experience_messages"])
    assert.equal((await db.collection(collection).where({}).get()).data.length,0);
  const team=await publishedSkills(db);
  const chosen=selectExperience(input,[],team,[]);
  assert.equal(chosen.skills.find(m=>m.name===skill.name)?.strategy.actions.includes("comments"),true);
  assert.equal(selectExperience({...input,text:"不用团队经验，找其他表达"},[],team,[]).skills.length,0);
  await complete(5);
  assert.deepEqual(await skills(db),[skill],"保持最初生效时间，不反复刷新排名");
});

test("同一来源、目录、事件、同一对话和并发重放都无法充当独立样本",async()=>{
  const {loop,db,complete}=fixture();
  const first=await complete(1,example(1),{clueIds:["DEMO-1"]});
  await Promise.all(Array.from({length:6},()=>loop.observe(first.runId)));
  await complete(2,example(2),{clueIds:["DEMO-1"]});
  const repeat=example(3);
  repeat.sources[0].eventKey=example(1).sources[0].eventKey;
  await complete(3,repeat);
  const tracked=example(4);
  tracked.sources[0].url=tracked.checks[1].query=src(1)+"?repost=1#test";
  await complete(4,tracked);
  await complete(5,example(5),{},first.threadId);
  assert.equal((await state(db)).methods.comments.events.length,1);
  assert.deepEqual(await skills(db),[]);
  await Promise.all([6,7,8].map(n=>complete(n)));
  assert.equal((await state(db)).methods.comments.events.length,4);
  assert.deepEqual(await skills(db),[],"并发开启的任务不能拿来验证刚提炼的方法");
  await complete(9); await complete(10);
  assert.equal((await skills(db)).length,1);
});

test("拒绝采纳、撤回、更正和异步重放按同一案例修订，两次负例淘汰",async()=>{
  const {db,loop,complete,feedback}=fixture();
  const runs=[];
  for(let n=1;n<=4;n++) runs.push(await complete(n));
  const [old]=await skills(db);
  assert.equal((await feedback(runs[3],"exclude")).ok,true);
  assert.equal((await state(db)).methods.comments.stage,"paused");
  assert.deepEqual(await publishedSkills(db),[]);
  await Promise.all([feedback(runs[3],"clear"),loop.observe(runs[3].runId),loop.observe(runs[3].runId)]);
  assert.equal((await skills(db))[0]._id,old._id);
  await feedback(runs[2],"exclude");
  await feedback(runs[3],"exclude");
  assert.deepEqual(await skills(db),[]);
  assert.equal((await state(db)).methods.comments.stage,"retired");
  for(let n=5;n<=7;n++) await complete(n);
  assert.deepEqual(await skills(db),[]);
  await complete(8);
  assert.equal((await skills(db))[0]._id,old._id);
  assert.equal(JSON.stringify(await state(db)).includes("误把重复"),false);
});

test("有方法名也不能把受限、检索失败、仅候选算成失败，完整执行的独立反例可暂停与淘汰",async()=>{
  const {db,complete}=fixture();
  for(let i=1;i<=4;i++) await complete(i);
  const {experience}=selectExperience(input,[],await publishedSkills(db),[]);
  const learned=(await skills(db))[0].name;
  assert(experience.methods.some(m=>m.name===learned));
  const miss=n=>{
    const r=example(n);
    r.experience=experience;
    // Deployment may offer other methods. Only the learned method ran.
    r.investigation.appliedMethods=[learned];
    r.sources=[];
    Object.assign(r.checks[1],{status:"miss",reason:"逐条核对后没有对应内容"});
    return r;
  };
  for (const [i,status] of ["restricted","failed","hit"].entries()) {
    const r=miss(5+i);
    r.checks[1].status=status;
    await complete(5+i,r);
  }
  await complete(8,{...miss(8),sources:[{url:src(8),kind:"pending"}]});
  const mixed=miss(9);
  mixed.experience={...experience,methods:[...experience.methods,{name:"核对另一方向",actions:["source"],revision:"b".repeat(20)}]};
  mixed.investigation.appliedMethods.push("核对另一方向");
  await complete(9,mixed);
  assert.equal((await state(db)).methods.comments.events.length,4);
  assert.equal((await skills(db)).length,1);
  await complete(10,miss(10));
  assert.deepEqual(await skills(db),[]);
  await complete(11,miss(11));
  assert.equal((await state(db)).methods.comments.stage,"retired");
});

test("有理由的整轮反馈只作用于已实际使用且能归因的方法，不影响不相关的结果",async()=>{
  const {db,complete,feedback}=fixture();
  for(let i=1;i<=4;i++) await complete(i);
  const reply=example(5);
  reply.experience=selectExperience(input,[],await publishedSkills(db),[]).experience;
  reply.investigation.appliedMethods=reply.experience.methods.map(m=>m.name);
  const run=await complete(5,reply);
  await feedback(run,"exclude",-1,"其他部分有偏差");
  assert.equal((await skills(db)).length,1);
  await feedback(run,"exclude",-1,"评论区抽查遗漏了缺少上下文的情形");
  assert.deepEqual(await skills(db),[]);
  await feedback(run,"clear",-1);
  assert.equal((await skills(db)).length,1);
});

test("草稿与私人材料不能参加训练，未核实内容、重复转载和缺少具体动作的命中都不构成成功",async()=>{
  const {db,loop,complete,feedback}=fixture();
  const bad=[
    r=>r.kind="error", r=>r.searchUsed=false, r=>r.historyOnly=true, r=>r.decision={status:"accept"},
    r=>r.sources[0].verified=false, r=>r.sources[0].kind="duplicate",r=>r.sources[0].kind="repost",
    r=>r.sources[0].eventKey="",r=>r.sources[0].surface="article",r=>r.checks[1].status="restricted",
    r=>r.sources[0].evidence="正文缺少回复",r=>r.sources[0].evidence="评论原文：孤立的回复",
    r=>r.sources[0].url="file:///not-a-source", r=>r.sources[0].matchKind="unrelated",
    r=>r.checks[1].query=src(500), r=>r.sources[0].evidence="开盒名单"
  ];
  for (const [n,change] of bad.entries()) {
    const r=example(n); change(r);
    const target=await complete(n,r);
    await feedback(target,"keep");
    await loop.observe(target.runId);
  }
  await complete(99,example(99),{text:"不要联网",web:false});
  await loop.observe("not-a-run");
  await loop.observe("c".repeat(32));
  assert.equal(await state(db),null);
  assert.deepEqual(await skills(db),[]);
});

test("成员已确认的同类自然语言方法优先，包括排在第 51 条以后的方法，草稿不计",async()=>{
  const {db,complete,loop,delay}=fixture();
  const team=db.collection("experience_skills");
  const user={...buildSkill({title:"同一事件的评论区抽查",body:"先从几个作品抽查热门评论。核实原帖。没有新表达就停下。",
    postId:"only-author",authorName:"示例作者",messages:[]}),status:"published",confirmedAtMs:1,authorUid:"private-id"};
  await team.doc("earlier").set(user);
  for(let i=0;i<50;i++) await team.doc("unrelated-"+i).set({name:"书法练习 "+i,status:"published",confirmedAtMs:i+2});
  for(let n=1;n<=4;n++) await complete(n);
  assert.equal((await state(db)).methods.comments.stage,"covered");
  assert.deepEqual(await read(team.doc("earlier")),user);
  assert.equal(await read(team.doc("agent_loop_v1_comments")),null);
  await team.doc("earlier").update({status:"draft"});
  delay(86400000);
  await loop.sweep();
  assert.equal(await read(team.doc("agent_loop_v1_comments")),null,"不把撤回的经验重新发布");
  for(let n=5;n<=8;n++) await complete(n);
  assert.equal((await read(team.doc("agent_loop_v1_comments"))).authorName,"Agent 总结");
  await team.doc("earlier").update({status:"published"});
  delay(86400000);
  await loop.sweep();
  assert.equal((await read(team.doc("agent_loop_v1_comments"))).status,"retired");
  assert.deepEqual(await read(team.doc("earlier")),user);
});

test("定时复核只取聚合账簿，未到期不写入，长期没有独立复验就撤回，旧提交不能复活",async()=>{
  const {db,complete,loop,delay}=fixture();
  const runs=[];
  for(let n=1;n<=4;n++)runs.push(await complete(n));
  const before=await state(db);
  await loop.sweep();
  assert.deepEqual(await state(db),before);
  delay(91*86400000);
  await loop.sweep();
  assert.deepEqual(await skills(db),[]);
  for (const run of runs) await loop.observe(run.runId);
  assert.deepEqual((await state(db)).methods.comments.events,[]);
});

test("只有对得上本轮存储且逐图复核一致的视觉命中才可贡献，核图失败保持中立",async()=>{
  const {db,complete}=fixture();
  for(let i=1;i<=7;i++) {
    const r=example(i),image=Buffer.from("image"+i);
    Object.assign(r.sources[0],{surface:"work",matchKind:"variant",evidence:"正文内容"+i,
      imageComparison:{relation:"variant"},evidenceImage:"data:image/png;base64,"+image.toString("base64"),
      imageHash:i===1?"0".repeat(64):createHash("sha256").update(image).digest("hex"),
      reviewStatus:[null,"agreement","partial","conflict"][i]||"agreement",imageText:"海报文字"+i});
    await complete(i,r);
  }
  const ledger=await state(db);
  assert.equal(ledger.methods.visuals.events.length,4);
  assert.equal((await skills(db))[0]._id,"agent_loop_v1_visuals");
});

test("原句、回查和跨平台转述按可复查的逐页路径分开归纳，不能因出现在同一轮就推定",async()=>{
  const {db,complete}=fixture();
  for(let i=1;i<=5;i++){
    const r=example(i);
    r.investigation.intent="exact";
    r.checks[0].query=i===1?"未出现的措辞":"site:festival.example 每周活动"+i;
    await complete(i,r);
  }
  for(let i=6;i<=9;i++){
    const r=example(i);
    r.investigation.intent="trace";
    Object.assign(r.sources[0],{kind:"trace",matchKind:"original",surface:"work"});
    await complete(i,r);
  }
  for(let i=10;i<=14;i++){
    const r=example(i),fromUrl="https://news.example/article/"+i;
    Object.assign(r.sources[0],{matchKind:"same",surface:"work"});
    r.checks[1].round=2;
    r.sources.push({kind:"repost",url:fromUrl,evidence:"站外转述"+i});
    r.checks.push({stage:"inspect",query:fromUrl,status:"hit",round:1});
    r.investigation.hops=[{via:"page",relation:"reference",url:r.sources[0].url,fromUrl,round:2,status:i===10?"miss":"hit"}];
    await complete(i,r);
  }
  const ledger=await state(db);
  for(const key of ["trace","exact","cross"]) assert.equal(ledger.methods[key].events.length,4);
  assert.deepEqual((await skills(db)).map(s=>s._id).sort(),["agent_loop_v1_cross","agent_loop_v1_exact","agent_loop_v1_trace"]);
});

test("真实服务与调查引擎用虚构原页形成方法，第五次自动采用，恢复后能追溯",async()=>{
  const {service}=require("../functions/expandAgent");
  const db=database();
  let n=0,clock=Date.now();
  const url=()=>"https://works.example/item/"+n;
  const body=()=>"公园集市季节活动第"+n+"场";
  const comment=()=>"想看下一场的演出表"+n;
  const api=service({db,env:{DEEPSEEK_API_KEY:"fixture"},now:()=>++clock,
    load:async()=>({catalog:[],warnings:[],images:[]}),
    modelTools:()=>({modelId:"fixture",
      plan:async()=>({needsSearch:true,focus:"公园集市",queries:[body()],targetPlatforms:[],requireComments:true}),
      search:async()=>({status:"ok",results:[{url:url(),title:body()}]}),
      assess:async({pages})=>({findings:pages.map(p=>({url:p.url,title:p.title,relation:"same_method",matchKind:"scene",
        surface:"comment",eventKey:body(),reason:"活动现场向主办方索要节目单",isOriginal:true,evidence:body(),commentEvidence:comment()})),queries:[]})}),
    inspector:()=>async()=>({status:"ok",url:url(),title:body(),text:body(),comments:comment()})});
  const dispatch=event=>api.dispatch(caller,event);
  for(n=1;n<=5;n++){
    const queued=await dispatch({action:"submit",text:"找公园集市其他说法，核对公开评论",model:"deepseek",requestId:"sample-00"+n,searchWeb:"auto"});
    const threadId=queued.thread.id;
    const run=await dispatch({action:"execute",threadId});
    const reply=run.messages.at(-1);
    assert.equal(reply.stats?.verified,1,JSON.stringify(reply));
    assert.equal(reply.investigation.intent,"explore");
    assert.equal((await skills(db)).length,n>=4?1:0);
    if(n===5){
      const restored=(await dispatch({action:"get",threadId})).messages.at(-1);
      assert.ok(restored.investigation.appliedMethods.includes((await skills(db))[0].name));
    }
  }
});

test("独立验证阶段的已查未命中会阻止提早上线，足够的新证据可恢复，管理员停用不可自行恢复",async()=>{
  const {db,complete,delay,loop}=fixture();
  for(let n=1;n<=6;n++){
    const r=example(n);
    r.investigation.intent="exact";
    r.checks[0].query="每周活动"+n;
    if(n===3) {
      r.sources=[];
      Object.assign(r.checks[1],{status:"miss",reason:"逐条核对原页后没有找到完整原句"});
    }
    await complete(n,r);
    if(n<=5) assert.equal((await skills(db)).length,0,"验证仅两次命中、一次落空，尚未通过");
  }
  const [skill]=await skills(db);
  assert.equal(skill._id,"agent_loop_v1_exact");
  await db.collection("experience_skills").doc(skill._id).update({status:"disabled"});
  delay(86400000);
  await loop.sweep();
  assert.equal((await skills(db)).length,0);
  assert.deepEqual((await state(db)).methods.exact.events,[]);
});

function pictured(n,change="caption") {
  const r=example(n),image=Buffer.from("活动图"+n);
  Object.assign(r.sources[0],{imageComparison:{relation:"variant",change},
    evidenceImage:"data:image/png;base64,"+image.toString("base64"),
    imageHash:createHash("sha256").update(image).digest("hex"),reviewStatus:"agreement",imageText:"私有海报文字"+n});
  return r;
}

test("同一类方法可以从后来独立复现的完整组合学会新步骤，撤回组合不刷新排名",async()=>{
  const {db,complete}=fixture();
  for(let i=1;i<=4;i++) await complete(i);
  const [base]=await skills(db);
  assert.match(base.markdown,/互动方式/);
  assert.doesNotMatch(base.markdown,/替换的字句/);
  for(let i=5;i<=7;i++) await complete(i,pictured(i));
  assert.deepEqual(await skills(db),[base],"新的组合仍差一次独立验证");
  await complete(8,pictured(8));
  const [edited]=await skills(db);
  assert.equal(edited._id,base._id);
  assert.equal(edited.confirmedAtMs,base.confirmedAtMs);
  assert.match(edited.description,/互动方式.*更换了文字/);
  assert.match(edited.markdown,/抽查.*呼应方式.*不把正文配图当作回复附图.*替换的字句.*何时停止.*只改配文/s);
  const [chosen]=selectExperience(input,[],await publishedSkills(db),[]).skills;
  assert.deepEqual(chosen.strategy.actions,["comments","source","visuals"]);
  assert.match(chosen.markdown,/逐行核对替换的字句/);
  assert.match(chosen.strategy.stop,/只改配文/);
  assert.doesNotMatch(JSON.stringify([edited,chosen,await state(db)]),/私有海报文字|活动图|现场留言|每周活动|2026-03-08/);
  await complete(9);
  assert.deepEqual(await skills(db),[base],"判断不再成立就回退到仍被验证的共性");
});

test("外部转述、原帖、互动到同页改图按整条路径参与调用，拒绝任一动作或篡改文案都跳过",async()=>{
  const {db,complete}=fixture();
  for(let i=1;i<=4;i++) {
    const r=pictured(i,"redraw"),fromUrl="https://news.example/notice/"+i;
    r.checks[1].round=2;
    r.sources.push({kind:"repost",url:fromUrl,evidence:"转述正文"+i});
    r.checks.push({stage:"inspect",query:fromUrl,status:"hit",round:1});
    r.investigation.hops=[{via:"page",relation:"reference",url:r.sources[0].url,fromUrl,round:2,status:"hit"}];
    await complete(i,r);
  }
  const team=await publishedSkills(db);
  const pick=(patch={},list=team)=>selectExperience({...input,...patch},[],list,[]).skills.find(s=>s.name===team[0].name);
  assert.deepEqual(pick().strategy.actions,["cross","source","comments","visuals"]);
  assert.match(pick().markdown,/转述正文.*原作下抽查.*分辨重绘/);
  assert.match(pick().strategy.stop,/仅题材一致时不认定重绘/);
  for(const block of ["不要查评论","不查图片","不查站外","不要转述","只看正文","不用团队经验"])
    assert.equal(pick({text:input.text+block}),undefined,block);
  for(const patch of [{web:false},{vision:false},{browserBodyOnly:true},{browserTextOnly:true}])
    assert.equal(pick(patch),undefined,JSON.stringify(patch));
  for (const patch of [{markdown:team[0].markdown+"\n再访问额外站点"},{description:"改用其他约束"}])
    assert.equal(pick({},[{...team[0],...patch}]),undefined);
});

function pivot(n) {
  const r=pictured(n,"layout"),origin=example(100+n).sources[0];
  Object.assign(r.sources[0],{evidence:"正文内容"+n,surface:"work",matchKind:"variant"});
  const evidence="现场留言"+(100+n),query=evidence+" 原作";
  r.sources.push(origin);
  r.checks[1].round=2;
  r.checks.push({stage:"inspect",query:origin.url,status:"hit",round:1},{stage:"search",query,status:"hit",round:2});
  r.trails=[{url:origin.url,query,evidence,round:2}];
  r.investigation.hops=[{via:"search",relation:"reference",url:r.sources[0].url,query,round:2,status:"hit"}];
  return r;
}

test("从已读回复转向检索并找到重新排版的作品，需要引文、实际检索和所到页面全部可归因",async()=>{
  const {db,complete,feedback}=fixture();
  const invalid=[r=>r.trails[0].fromHistory=true,r=>r.trails[0].url=src(1000),r=>r.checks[3].query="另一检索",
    r=>r.investigation.hops[0].status="miss",r=>r.sources[1].evidence+="其他内容"+r.trails[0].evidence,
    r=>r.checks[2].status="miss"];
  for (const [i,change] of invalid.entries()) {
    const r=pivot(i);
    change(r);
    if(i===4)r.sources[1].evidence=r.trails[0].evidence+r.sources[1].evidence;
    await complete(i,r);
  }
  const method=async()=>(await skills(db)).find(s=>s._id.endsWith("_visuals"));
  assert.doesNotMatch((await method()).markdown,/核准短语/);
  for(let i=7;i<=9;i++) await complete(i,pivot(i));
  assert.doesNotMatch((await method()).markdown,/核准短语/);
  const target=await complete(10,pivot(10));
  const skill=await method();
  assert.match(skill.markdown,/先在回复上下文核准短语.*逐张比对主体.*逐块对齐/s);
  const [selected]=selectExperience(input,[],[skill],[]).skills;
  assert.deepEqual(selected.strategy.actions,["comments","visuals","source"]);
  const bodyOnly={...input,browserBodyOnly:true};
  // The whole comments-to-picture chain must be absent. Independent
  // permitted package methods should be exactly the same as without it.
  assert.deepEqual(selectExperience(bodyOnly,[],[skill],[]),selectExperience(bodyOnly,[],[],[]));
  assert.doesNotMatch(JSON.stringify([selected,skill,await state(db)]),/现场留言|私有海报文字|festival.example/);
  await feedback(target,"exclude",1);
  assert.equal(await method(),undefined,"否定引文所在的来源也会暂停依赖它的方法");
});

test("不同案例各自成立的局部证据不可拼接为同次命中的链路",async()=>{
  const {db,complete}=fixture();
  for(let i=1;i<=6;i++){
    const r=i>2?pictured(i):example(i);
    if(i===3 || i===4)r.sources[0].matchKind="same";
    await complete(i,r);
  }
  const [skill]=await skills(db);
  assert.match(skill.markdown,/替换的字句/);
  assert.doesNotMatch(skill.markdown,/呼应方式/);
});

test("同一回复短语换站重发不能充当独立验证，同轮否定一个方法不连带扣除其他方法",async()=>{
  const {db,complete,feedback}=fixture();
  const first=pivot(1);
  await complete(1,first);
  const repeated=pivot(2);
  repeated.sources[1].evidence=first.sources[1].evidence;
  repeated.trails[0].evidence=first.trails[0].evidence;
  repeated.trails[0].query=repeated.checks[3].query=repeated.investigation.hops[0].query=first.trails[0].query;
  await complete(2,repeated);
  assert.equal((await state(db)).methods.visuals.events.length,1);
  for(let i=3;i<=5;i++) await complete(i,pivot(i));
  const team=await publishedSkills(db);
  const r=pivot(6);
  r.experience=selectExperience(input,[],team,[]).experience;
  r.investigation.appliedMethods=r.experience.methods.map(m=>m.name);
  const chosen=r.experience.methods.find(m=>m.actions.includes("visuals"));
  assert.equal(chosen.actions.includes("comments"),true);
  const saved=await complete(6,r);
  await feedback(saved,"exclude",-1,chosen.name+" 未能核清重排的版面");
  assert.deepEqual((await skills(db)).map(s=>s._id),["agent_loop_v1_comments"]);
});
