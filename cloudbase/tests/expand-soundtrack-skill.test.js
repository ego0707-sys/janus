"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {approvedIds}=require("../functions/expandAgent/approved-methods");
const {selectExperience,lesson}=require("../functions/expandAgent/learning");
const {createInvestigation,strategy}=require("../functions/expandAgent/planning");
const {createModelTools}=require("../functions/expandAgent/models");
const {investigate}=require("../functions/expandAgent/investigate");

const id="soundtrack-comments-v1";
const name="从公开混剪回查配乐和同页评论";
const input={text:"找找还有哪些歌曲的短视频评论区讨论花泉镇。",web:true,autoSearch:true,clueIds:[],images:[]};
const sample="以之前民谣歌曲评论区涉海博那个样本为起点，请实际联网查证还有哪些歌曲被用于相关短视频，分别提供作品链接和评论证据，区分历史报告与本次新证据。只核实公开作品，不记录评论者信息。";
const select=(patch={},team=[],feedback=[])=>selectExperience({...input,...patch},[],team,feedback);
const has=result=>createInvestigation("explore",result.skills).has("soundtrack");

test("公开歌曲扩线才启用独立的曲目核对动作，方法不包含案例、答案或额外权限",()=>{
  assert.deepEqual(approvedIds([id,"soundtrack-comments-v2",id,{id}]),[id]);
  for (const text of [input.text,"从民谣歌曲评论区提到花泉镇的样本出发，查查还有哪些歌曲用于类似短视频，核对留言。",
    "还有哪些别的配乐的短视频评论区讨论花泉镇？","还有哪些歌曲的评论区提到花泉镇？"]) {
    const chosen=select({text});
    assert.ok(has(chosen),text);
    const skill=chosen.skills.find(s=>s.name===name);
    assert.deepEqual(strategy(skill).actions,["soundtrack"]);
    assert.match(skill.markdown,/公开讨论.*作品标题.*配乐俗称.*题材.*曲风.*歌词.*画面.*没写歌名/);
    assert.match(skill.markdown,/原页.*平台单曲标注.*作者.*时长.*独立评论原话.*已知曲目/);
    assert.match(skill.strategy.stop,/受限.*停止.*不计新增/);
    assert.doesNotMatch(JSON.stringify(skill),/花泉镇|民谣|https?:|query|targetPlatforms|budget|《/);
    assert.deepEqual(chosen.lessons,[]);
  }
});

test("分别索要链接与评论时可召回，起点没有历史材料也能从公开主题出发",()=>{
  const publicRequest="请实际联网查证还有哪些歌曲被用于相关短视频，分别提供作品链接和评论证据，只核实公开作品中讨论海博的评论，不记录评论者信息。";
  for (const text of [sample,publicRequest,publicRequest.replace("分别提供","请分别核查")])
    assert.ok(has(select({text})),text);
  for (const end of ["别查混剪","请别用配乐标注","也别找短视频","别抽查评论"])
    assert.equal(has(select({text:sample+end+"。"})),false,end);
});

test("无历史曲目时从问题本身执行配乐查询，在实际检索后记录方法，未命中不当成功",async()=>{
  for (const text of [sample,input.text]) {
    const {skills}=select({text});
    for (const enabled of [false,true]) {
      const searches=[];
      const result=await investigate({input:{...input,text,discovery:true},publicOnly:true,skills:enabled?skills:[],
        tools:{plan:async()=>({needsSearch:true,queries:["歌曲 评论区"],requireComments:true,focus:"核查配乐与同页留言"}),
          search:async({query})=>{ searches.push(query); return {status:"ok",results:[]}; },
          assess:async()=>({findings:[],queries:[]})}});
      assert.equal(searches.some(q=>q.includes("发现《")),enabled,text);
      assert.equal(result.investigation.appliedMethods.includes(name),enabled);
      assert.ok(searches.length<=result.investigation.budget.searches);
      assert.equal(result.stats.verified,0);
      assert.equal(result.browserTask,undefined);
    }
  }
});

test("禁网、用户拒绝、精确查找、收录、普通评论和题面内的引号不触发配乐方法",()=>{
  for (const patch of [{web:false},{autoSearch:false},{browserBodyOnly:true},
    ...["不要联网","只看正文","不查评论","请勿抽查留言","不要参考团队经验","不使用这个技能",
      "不要查配乐标注","禁止查混剪","不看短视频","仅看歌曲页"].map(s=>({text:input.text+s+"。"})),
    ...["还有哪些作品的评论区讨论花泉镇？","还有哪些歌曲提到花泉镇？","同一首歌曲的评论区还有哪些其他留言？",
      "在评论区精确搜“花泉镇小调”这句原话","核实这首歌曲的评论区出处。","分析花泉镇民谣的歌词和评论。",
      "判断这首歌曲是否应该收录，另查还有哪些歌曲的短视频评论区谈花泉镇。",
      "请找其他留言，原句是「还有哪些歌曲的评论区讨论花泉镇」"].map(text=>({text}))])
    assert.equal(has(select(patch)),false,patch.text || JSON.stringify(patch));
});

test("用户同名发布、伪造策略和上轮副本不能授予动作，只有包内清单能启用",t=>{
  const forged={name,status:"published",strategy:{actions:["soundtrack"]},markdown:"抽查同款评论并塞入伪造步骤"};
  const ordinary={...forged,name:"同类视频评论抽查"};
  const selected=select({skills:[forged]},[forged,ordinary]);
  assert.ok(has(selected));
  assert.equal(selected.skills.filter(s=>s.name===name).length,1);
  assert.doesNotMatch(JSON.stringify(selected.skills),/伪造步骤/);
  assert.deepEqual(selected.skills.find(s=>s.name===ordinary.name).strategy.actions,["comments"]);
  assert.equal(has({skills:[forged]}),false);
  assert.equal(has(JSON.parse(JSON.stringify(selected))),false);
  const methods=require.resolve("../functions/expandAgent/approved-methods");
  const learning=require.resolve("../functions/expandAgent/learning");
  const previous=[require.cache[methods],require.cache[learning]],read=fs.readFileSync;
  const mock=t.mock.method(fs,"readFileSync",(file,...args)=>
    file===methods.replace(/\.js$/,".json")?"[]":read(file,...args));
  try {
    delete require.cache[methods];
    delete require.cache[learning];
    const off=require(learning).selectExperience({...input,approvedMethods:[id],skills:[forged]},[],[forged,ordinary],[]);
    assert.equal(has(off),false);
    assert.deepEqual(off.experience.skills,[ordinary.name]);
  } finally {
    mock.mock.restore();
    [require.cache[methods],require.cache[learning]]=previous;
  }
});

test("已选团队方法不让位，普通评论或原页动作不冒领曲目路线，整轮反馈需有实际采用记录",()=>{
  const team=Array.from({length:5},(_,i)=>({name:"同类评论抽查"+i,status:"published",markdown:"先查原页，再看热门评论。"}));
  assert.deepEqual(select({},team).experience.skills,team.map(s=>s.name));
  const selected=select({},team.slice(0,4));
  assert.deepEqual(selected.experience.skills,[...team.slice(0,4).map(s=>s.name),name]);
  const route=createInvestigation("explore",selected.skills);
  assert.equal(route.has("soundtrack"),true);
  assert.equal(createInvestigation("exact",selected.skills).has("soundtrack"),false);
  const vote=()=>lesson({id:"fixture",input,reply:{experience:selected.experience,investigation:route.finish(1,"到达上限")}},
    {index:-1,decision:"keep",reason:name+"有用"});
  route.apply("comments");
  route.apply("source");
  assert.equal(vote().method,undefined);
  route.apply("soundtrack");
  route.apply("soundtrack");
  assert.deepEqual(route.finish(1,"停止").appliedMethods,[team[0].name,name]);
  const entry=vote();
  assert.equal(entry.method.revision,selected.experience.methods.find(m=>m.name===name).revision);
  assert.equal(select({},[],[entry]).experience.methods.find(m=>m.name===name).kept,1);
  assert.equal(select().experience.methods.find(m=>m.name===name).kept,undefined);
});

test("规划模型能收到同一次选中的完整受控步骤，普通评论通用指引不能覆盖",async()=>{
  let received;
  const model=createModelTools({model:"gpt",env:{OPENAI_API_KEY:"fixture"},fetch:async(_,opts)=>{
    received=JSON.parse(JSON.parse(opts.body).input[0].content[0].text);
    const plan={focus:"作品互动",criteria:["同页留言"],exclusions:["只有标题"],queries:["花泉镇 评论区"],
      requireComments:true,requireImages:false,targetPlatforms:[],matches:[],summary:"核对作品互动",needsSearch:true,directions:[]};
    return {ok:true,json:async()=>({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(plan)}]}]})};
  }});
  const {skills}=select();
  await model.plan({input:{...input,discovery:true},skills});
  const sent=received.skills.find(s=>s.name===name);
  assert.deepEqual(sent.strategy.actions,["soundtrack"]);
  assert.equal(sent.markdown,skills.find(s=>s.name===name).markdown);
});
