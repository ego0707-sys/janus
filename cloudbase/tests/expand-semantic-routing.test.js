"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {createModelTools}=require("../functions/expandAgent/models");
const {classify,canInferExplore,resolveObjective}=require("../functions/expandAgent/planning");
const {investigate}=require("../functions/expandAgent/investigate");

const seed={id:"DOM-9712",title:"河畔夜市的招牌",quote:"招牌「小河今天也上晚班」",
  postUrl:"https://tieba.baidu.com/p/123456",lookupPlatform:"百度贴吧",foundPlatform:"百度贴吧"};
const phrase="河畔小摊把晚风装进袋子里";
const work="https://www.douyin.com/video/7123456789012345678";
const input={autoSearch:true,web:true,discovery:true,images:[],clueIds:[seed.id],
  text:"想知道抖音没有跟风的夜市摊主吗"};
const plan={needsSearch:true,explore:true,summary:"",focus:"各个夜市招牌的不同写法",queries:["河畔夜市 招牌"],
  requireComments:false,requireImages:false,targetPlatforms:["抖音"],matches:[],directions:[],criteria:[],exclusions:[]};
const decide=(text,patch={})=>{
  const q={...input,text,...patch};
  return resolveObjective(q,classify(q,[seed]),plan).intent;
};
const settings={OPENAI_API_KEY:"fixture",DEEPSEEK_API_KEY:"fixture",XAI_API_KEY:"fixture"};
function modelWith(result,model="deepseek",env=settings) {
  const calls=[];
  const tools=createModelTools({model,env,fetch:async(_,opts)=>{
    calls.push(JSON.parse(opts.body));
    return {ok:true,json:async()=>({status:"completed",output:[{type:"message",
      content:[{type:"output_text",text:JSON.stringify(result)}]}]})};
  }});
  return {calls,tools};
}
const inspect=async({url})=>({status:"ok",url,title:"晚风集市",text:url===work?phrase:seed.quote,comments:"夜市整条街都开满了花"});
const search=async()=>({status:"ok",results:[{url:work,title:"另一场夜市的招牌"}]});
const assess=async({pages})=>({findings:pages.map(p=>({url:p.url,isOriginal:true,relation:"variant",
  matchKind:"variant",surface:"work",eventKey:p.url===work?"另一场":"起点",evidence:p.text,reason:"独立作品里可直接核对的招牌原话"})),queries:[]});

test("口语省略或问传播情况由同一次计划判断；未明确同意、限定单页和离线时不提升",async()=>{
  for(const text of [input.text,"想了解别处有无这种案例","看一下这句在别处流传的情况","想知道微博有无传播情况相近的实例"]){
    const q={...input,text}, initial=classify(q,[seed]);
    assert.equal(initial.intent,"other",text);
    assert.equal(canInferExplore(q,initial),true,text);
    const {tools,calls}=modelWith(plan);
    const answer=await tools.plan({input:q,catalog:[seed]});
    assert.equal(calls.length,1);
    assert.equal(calls[0].text.format.schema.properties.explore.type,"boolean");
    assert.equal(resolveObjective(q,initial,answer).intent,"explore");
    for(const patch of [{needsSearch:false},{explore:false},{explore:undefined},{explore:1}])
      assert.equal(resolveObjective(q,initial,{...answer,...patch}),initial);
  }
  for(const text of ["只看正文，看看传播情况","解释这个案例","只搜原句「小河今天也上晚班」",
    "看看有没有传播，不要联网","不要找新案例","只查原帖","「请看看传播情况」","这句有没有歧义？"])
    assert.notEqual(decide(text),"explore",text);
  for(const patch of [{web:false},{catalogUnavailable:true},{autoSearch:false},{discovery:false}])
    assert.notEqual(decide(input.text,patch),"explore");
});

test("同一次计划纠正意图后重新选择技能并用于评估，恢复历史保留实际使用记录",async()=>{
  const name="同一场景的回复抽样";
  const methods=[{status:"published",name,markdown:"抽查近期留言和热门评论"}];
  for(const enabled of [true,false]) {
    const reviews=[];
    let plans=0;
    const api=service({env:settings,db:database(),knowledge:{disabled:true},
      load:async()=>({catalog:[seed],images:[],warnings:[],revision:"test"}),
      skills:async()=>methods,inspector:()=>inspect,
      modelTools:()=>({modelId:"deepseek-flash",plan:async()=>{plans++;return plan;},search,
        assess:async args=>{reviews.push(args);return assess(args);}})});
    const ask=msg=>api.dispatch("member",msg);
    const submitted=await ask({action:"submit",requestId:"fixture-01",model:"deepseek",
      searchWeb:"auto",text:input.text+(enabled?"":"，不用团队经验"),clueIds:input.clueIds});
    const threadId=submitted.thread.id;
    const done=await ask({action:"execute",threadId});
    const reply=done.messages.at(-1);
    assert.equal(done.thread.status,"done");
    assert.equal(plans,1);
    assert.equal(reply.investigation.intent,"explore");
    assert.deepEqual(reply.targetPlatforms,["抖音"]);
    assert.equal(reply.experience.skills.includes(name),enabled);
    assert.equal(reply.investigation.appliedMethods.includes(name),enabled);
    assert.ok(reviews.length);
    assert.equal(reviews[0].skills.some(s=>s.name===name),enabled);
    assert.equal(reviews[0].objective.intent,"explore");
    assert.deepEqual((await ask({action:"get",threadId})).messages.at(-1),reply);
  }
});

test("目录原发站只用于溯源；开放表达可核其他站独立作品，用户限定和已有范围优先",async()=>{
  const repost={...seed,postUrl:"https://x.com/example/status/123456789",foundPlatform:"X",lookupPlatform:"知乎"};
  for(const [text,expected,extra={},relation="variant"] of [
    ["另找一些相似说法",1],["仅在知乎找找类似说法",0],["在抖音找其他表达",1],
    ["原平台找其他表达",0],["找类似说法，不查抖音",0],["找其他表达",0,{},"original"],
    ["查找其他表达",0,{continuation:{seedText:"只在知乎找",targetPlatforms:["知乎"]}}]
  ]){
    const result=await investigate({input:{...input,...extra,text},catalog:[repost],publicOnly:true,tools:{
      plan:async()=>({...plan,targetPlatforms:["知乎"]}),search,inspect,
      assess:async args=>({queries:[],findings:(await assess(args)).findings.map(f=>f.url===work ?
        {...f,relation,matchKind:relation}:f)})}});
    assert.equal(result.stats.verified,expected,text);
    assert.equal(result.stats.traced,0,text);
    assert.equal(result.sources.some(s=>s.url===work && s.verified),!!expected,text);
    assert.ok(!result.sources.some(s=>s.url===repost.postUrl&&s.verified));
    assert.ok(!result.sources.some(s=>s.url===repost.postUrl&&s.originalSeed));
    if(text==="另找一些相似说法") assert.deepEqual(result.targetPlatforms,["跨平台"]);
  }
});

test("工具建议仅来自可用适配器的联网规划，过滤越权值，缺失时兼容旧计划",async()=>{
  const result={...plan,toolChoices:["deep_search","invalid","read_url"]};
  const {tools,calls}=modelWith(result);
  const response=await tools.plan({input});
  assert.deepEqual(response.toolChoices,["deep_search","read_url"]);
  assert.deepEqual(calls[0].text.format.schema.properties.toolChoices.items.enum,["search","deep_search","read_url"]);
  assert.equal(calls[0].tools,undefined);
  assert.equal((await tools.deepResearch({query:"https://site.test/private"})).status,"restricted");
  assert.equal((await tools.readPublicUrl({url:"https://127.0.0.1/test"})).status,"restricted");
  assert.equal(calls.length,1);
  const watch="https://www.youtube.com/watch?v=Nightfair01";
  for (const url of [watch+"&ref=extra",watch.slice(0,-1),watch.replace("youtube.com","site.test")])
    assert.equal((await tools.readPublicUrl({url})).status,"restricted");
  assert.equal(calls.length,1);
  const opened=await tools.readPublicUrl({url:watch});
  assert.equal(calls.length,2);
  assert.equal(opened.meta.submitted,true);
  assert.equal(opened.meta.called,false);
  assert.equal(opened.status,"failed");
  assert.equal((await modelWith(plan).tools.plan({input})).toolChoices,undefined);
  assert.equal((await modelWith({...result,needsSearch:false}).tools.plan({input})).toolChoices,undefined);
  for(const [model,env] of [["gpt",settings],["grok",settings],["deepseek",{...settings,DEEPSEEK_WEB:"0"}],
    ["deepseek",{...settings,DEEPSEEK_MODEL:"deepseek-v4-pro"}]]) {
    const other=modelWith(result,model,env);
    assert.equal(other.tools.deepResearch,undefined);
    assert.equal(other.tools.readPublicUrl,undefined);
    assert.equal((await other.tools.plan({input})).toolChoices,undefined);
    assert.equal(other.calls[0].text.format.schema.properties.toolChoices,undefined);
  }
});
