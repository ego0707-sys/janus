"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {classify,scopeOf,createInvestigation}=require("../functions/expandAgent/planning");
const {selectExperience}=require("../functions/expandAgent/learning");
const {investigate}=require("../functions/expandAgent/investigate");

const source="https://x.com/parkbook/status/12001";
const other="https://www.douyin.com/video/558812";
const statement="河岸书展改成夜场";
const description="发布平台：X\n公开账号 @parkbook 发文「"+statement+"」。配图中有抖音的界面，未附原图。";
const question="这条是否应该纳入？如果要入库，请给出一组站内检索词。";
const request=description+"\n"+question;
const context={model:"deepseek",text:request,web:true,autoSearch:true,images:[],discovery:true,clueIds:[]};

async function simulate({input,plan={},results=[],read,provider={},broken}={}) {
  const calls={plans:[],queries:[],pages:[],reviews:[]};
  const tools={
    plan:async args=>{
      calls.plans.push(args.objective);
      if (broken) throw Error();
      return {focus:"作品的展示位置",needsSearch:true,targetPlatforms:["抖音"],queries:["猜测的新话题","无关报道"],
        summary:"这是拟查方向",...plan};
    },
    search:async({query})=>{calls.queries.push(query);return {status:"ok",results};},
    inspect:async args=>{calls.pages.push(args);return read?read(args):{url:args.url,status:"restricted",reason:"请登录"};},
    assess:async args=>{
      calls.reviews.push(args.objective);
      return {findings:args.pages.map(p=>({url:p.url,relation:"unknown",isOriginal:false,
        evidence:statement,reason:"仅核对公开发布的说明",eventKey:"书展"})),queries:["泛查其他展会"]};
    },
    ...provider
  };
  const reply=await investigate({input:{...context,...input},tools});
  return {calls,reply};
}

test("材料中的缺图说明和条件下的搜索词建议不会创建溯源、精查或平台限制",()=>{
  assert.deepEqual(classify(context),{intent:"decision",decision:true,sourcePlatform:"X"});
  for (const text of ["没有原图","原图未提供","未附上原图","缺少原帖"]) {
    assert.equal(classify({text}).intent,"other",text);
    assert.equal(classify({text:text+"。请判断是否应收录。"}).intent,"decision");
  }
  for (const text of [question,"若应纳入，站内搜索词怎么写？","如果需要建组，请提供站内关键词。"]) {
    assert.equal(scopeOf({text}).single,false);
    assert.equal(classify({text}).intent,"decision");
  }
  assert.equal(scopeOf({text:"只在站内查，"+question}).single,true);
  assert.equal(scopeOf({text:"只查微博。"+question}).single,true);
  assert.equal(classify({text:"请给出站内搜索词"}).intent,"analysis");
  assert.equal(classify({text:"如何判断是否应收录？"}).intent,"analysis");
  assert.equal(classify({text:"帮我翻译：这条能否建组？"}).intent,"analysis");
  assert.ok(!classify({text:"目录中是否已经收录？"}).decision);
  assert.equal(classify({text:"请核实原图出处"}).intent,"trace");
  assert.equal(classify({text:"未附原图，请查一下原帖"}).intent,"trace");
});

test("区分判定、追原帖、明确执行精查、开放变体和条件性建议",()=>{
  const classifyText=text=>classify({text});
  assert.equal(classifyText("先核实原帖，再判断是否应该建组。").trace,true);
  assert.equal(classifyText("是否该建组？如果建组，再找更多变体。").intent,"decision");
  assert.deepEqual(classifyText("是否该交回？同时找其他配文。"),{intent:"explore",decision:true,explore:true});
  assert.deepEqual(classifyText("在微博搜索「河流入海」，并判断是否要入库。"),
    {intent:"exact",exactQuery:"河流入海",decision:true});
  const route=createInvestigation("decision",[]);
  route.continueFromEvidence();
  assert.deepEqual(route.budget,{searches:2,pages:3,rounds:1});
  assert.equal(route.rounds,1);
});

test("缺图时只查明示发帖来源，过滤截图平台和题外链接，不把受限来源算作待核作品",async()=>{
  const results=[{url:other},{url:"https://other.example/river"},{url:source}];
  const {calls,reply}=await simulate({results});
  assert.equal(calls.plans[0].decision,true);
  assert.equal(calls.plans[0].sourcePlatform,"X");
  assert.equal(reply.investigation.intent,"decision");
  assert.deepEqual(reply.targetPlatforms,["X"]);
  assert.ok(calls.queries.length && calls.queries.length<=2);
  assert.ok(calls.queries.every(q=>q.startsWith("site:x.com ") && q.includes(statement)));
  assert.deepEqual(calls.pages.map(p=>p.url),[source]);
  assert.equal(calls.pages[0].requireImages,true);
  assert.equal(reply.browserTask,undefined);
  assert.equal(reply.stats.pending,0);
  assert.ok(reply.checks.some(c=>c.query===source && c.status==="restricted"));
  assert.equal(calls.reviews.length,0);
});

test("已提供原页只读一次，判断目标传入逐页评估，忽略后续广搜；明确限站或禁图时遵从限制",async()=>{
  const read=async({url})=>({url,status:"ok",text:statement,title:"书市时间变动"});
  const {calls,reply}=await simulate({input:{text:request+"\n"+source},read});
  assert.equal(calls.pages.length,1);
  assert.deepEqual(calls.queries,[]);
  assert.equal(calls.reviews[0].decision,true);
  assert.equal(reply.stats.verified,0);
  const limited=await simulate({input:{text:"只查微博。"+request+"\n"+source}});
  assert.deepEqual(limited.calls.pages,[]);
  assert.deepEqual(limited.calls.queries,[]);
  const noImage=await simulate({input:{text:request+"\n不要看图片。\n"+source},read});
  assert.equal(noImage.calls.pages[0].requireImages,false);
});

test("普通判断遇材料充分、缺少可定位出处、禁网、私人信息、无检索计划均不外查",async()=>{
  for (const patch of [{input:{images:["synthetic"]}},{input:{browserEvidence:[{url:other,text:statement}]}},
    {input:{text:question}},{input:{text:request+"不要联网。"+source}},
    {input:{web:false}},{input:{text:"只根据题面判断。"+request}},
    {input:{text:"个人联系方式。"+request}},{input:{catalogUnavailable:true}},{broken:true},{plan:{needsSearch:false}}]) {
    const {calls,reply}=await simulate(patch);
    assert.equal(calls.plans[0].decision,true);
    assert.deepEqual(calls.queries,[]);
    assert.deepEqual(calls.pages,[]);
    assert.equal(reply.browserTask,undefined);
    assert.ok(reply.decision);
  }
});

test("受保护材料在规划之前停止，正文、上轮材料、上一轮问题和站内补充均不交给模型",async()=>{
  const content="出现了开盒名单";
  for (const input of [{text:content+"。"+request},{continuation:{decision:true,seedText:content}},
    {continuation:{decision:true,decisionQuestion:content}},{browserEvidence:[{url:source,text:content}]}]) {
    let finalized=false;
    const {calls,reply}=await simulate({input,provider:{finalize:async()=>{finalized=true;}}});
    assert.deepEqual(calls,{plans:[],queries:[],pages:[],reviews:[]});
    assert.equal(finalized,false);
    assert.equal(reply.checks[0].status,"restricted");
    assert.equal(reply.decision.status,"hold");
    assert.ok(!JSON.stringify(reply).includes(content));
  }
});

test("收录与精查组合在准备助手后仍要作答，检索故障也须给出收录判断",async()=>{
  const text="判断是否应建组，同时在抖音搜「河岸书展改成夜场」。";
  const {calls,reply}=await simulate({input:{text}});
  assert.equal(reply.browserTask.mode,"exact");
  assert.deepEqual(calls.queries,[]);
  assert.deepEqual(calls.pages,[]);
  assert.ok(reply.decision);
  assert.equal(reply.searchUsed,false);
  const failure=await simulate({provider:{search:async()=>{throw Error();}}});
  assert.ok(failure.reply.decision);
  assert.ok(failure.reply.checks.some(c=>c.stage==="search"&&c.status==="failed"));
});

test("平台、日期与公开账号可定向找原帖，同站其他账号、示例词和被排除的平台不能进入核查",async()=>{
  const text="来源：X，2026-03-20，公开账号 @parkbook 发帖。没有原图，该不该收录？如果纳入，建议搜「绿灯照亮街区」吗？";
  const {calls}=await simulate({input:{text},results:[{url:"https://x.com/another/status/2647"},{url:source}]});
  assert.deepEqual(calls.queries,["site:x.com parkbook 2026-03-20"]);
  assert.deepEqual(calls.pages.map(p=>p.url),[source]);
  for (const limit of ["别查 X","不查境外","只在境内搜","只查微博","仅国内","限境内","范围：国内"]) {
    const limited=await simulate({input:{text:text+"\n"+limit+"。\n"+source}});
    assert.deepEqual(limited.calls.pages,[],limit);
    assert.deepEqual(limited.calls.queries,[],limit);
  }
});

test("补证优先核对本轮明确指定的新原页，不沿用旧链接和猜测的截图平台，继承明确限站",async()=>{
  const continuation={decision:true,sourcePlatform:"抖音",targetPlatforms:["抖音"],urls:[other],seedText:"能否收录？"};
  const input={text:"用这条新链接补证，核实原帖 "+source,continuation};
  const {calls,reply}=await simulate({input});
  assert.equal(calls.plans[0].sourcePlatform,"X");
  assert.deepEqual(calls.pages.map(p=>p.url),[source]);
  assert.deepEqual(reply.targetPlatforms,["X"]);
  assert.equal(reply.stats.verified,0);
  const limited=await simulate({input:{...input,continuation:{...continuation,seedText:"只查抖音，请判断能否收录。"}}});
  assert.deepEqual(limited.calls.pages,[]);
  assert.deepEqual(limited.calls.queries,[]);
});

test("补证保留真实上轮来源，换题不继承，明确再查来源可与图片并用",async()=>{
  const continuation={decision:true,sourcePlatform:"X",seedText:request,urls:[source]};
  const input={text:"补上现场图片，请重新看一下。",continuation,images:["synthetic"]};
  const {calls}=await simulate({input});
  assert.equal(calls.plans[0].sourcePlatform,"X");
  assert.equal(calls.plans[0].decision,true);
  assert.equal(calls.pages.length,0);
  assert.ok(!classify({...input,text:"换个话题，查一下其他配文"}).decision);
  const next=await simulate({input:{...input,text:"请重新核实原帖。"}});
  assert.deepEqual(next.calls.pages.map(p=>p.url),[source]);
  const team=selectExperience(context,[],[{name:"评论区抽样",description:"抽查热评",markdown:"抽查相关评论"}],[]);
  assert.equal(team.skills.length,0);
});
