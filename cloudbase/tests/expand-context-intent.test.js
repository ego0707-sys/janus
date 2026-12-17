"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {classify,canInferExplore,resolveObjective,scopeOf,skipComments}=require("../functions/expandAgent/planning");
const {selectExperience}=require("../functions/expandAgent/learning");
const {investigate}=require("../functions/expandAgent/investigate");
const base={discovery:true,web:true,autoSearch:true,images:[],clueIds:[]};
const withPhoto={...base,images:["fixture"]};
const question="帮我看看还有没有类似的？";
const suggestion={needsSearch:true,explore:true};

test("指代式查找从本轮材料、目录或明确接续的线索取得上下文，规划前即可选取调查方法",()=>{
  const methods=[{status:"published",name:"同一场景的回复抽样",markdown:"抽查近期留言和热门评论"}];
  for(const patch of [
    {text:question,images:["fixture"]},
    {text:"帮我找找还有没有其他类似的。\n作品页：https://short.example/item/420\n截图中有一条评论「你是第几位看见的？」"},
    {text:"https://short.example/item/420\n能不能查查还有没有同类样本"},
    {text:"看下其他类似的作品",clueIds:["TEST-8"]},
    {text:"再找几个这样的",continuation:{seedText:"看看花市上的新画法"}},
    {text:"同类样本",continuation:{urls:["https://work.example/original"]}},
    {text:"邻居们把花市的价格写在灯笼上，找找类似的"},
    {text:"留言「看到了就点亮一盏灯」，找找还有没有别的案例"}
  ]){
    const input={...base,...patch};
    assert.equal(classify(input).intent,"explore",patch.text);
    const selection=selectExperience(input,[],methods,[]);
    assert.ok(selection.skills.some(s=>s.strategy?.actions?.includes("comments")),patch.text);
  }
  assert.equal(classify({...base,text:question}).intent,"other");
  assert.equal(classify({...base,text:question},[{title:"路边的灯笼"}]).intent,"explore");
});

test("含糊调查由同一次模型计划决定是否探索，缺省、无授权或非布尔结果不提升",()=>{
  for(const text of ["沿着这件事往下挖一挖","看看其他人也会这么做吗","再跟进一下"]){
    const input={...withPhoto,text},objective=classify(input);
    assert.equal(objective.intent,"other");
    assert.equal(canInferExplore(input,objective),true);
    assert.equal(resolveObjective(input,objective,suggestion).intent,"explore");
    for (const plan of [null,{}, {explore:true}, {needsSearch:true}, {...suggestion,explore:"true"},
      {...suggestion,needsSearch:false}, {...suggestion,needsSearch:1}])
      assert.equal(resolveObjective(input,objective,plan),objective);
    for(const patch of [{web:false},{discovery:false},{autoSearch:false},{catalogUnavailable:true},
      {images:[]},{browserTextOnly:true}])
      assert.equal(resolveObjective({...input,...patch},objective,suggestion),objective);
  }
});

test("原句、单页、问答、收录和不联网请求不被附图或错误模型建议改变",()=>{
  for(const text of [
    "只搜原句「这边有夜市」，不要找其他类似的",
    "在微博搜索「这边有夜市」找同款视频",
    "按「这边有夜市」完整原句搜同样的作品",
    "只看正文，找找其他类似的","不用联网，找找其他类似的","只找原帖",
    "先判断是否该收录。如果需要收录，再查查类似的。",
    "解释一下‘别人也这么做吗’，不要找其他的",
    "这张图写了什么？","这句评论有没有歧义？","你会怎么找同类样本？",
    "帮我翻译：请找其他类似的","「请查查还有没有其他类似的」"
  ]) {
    const input={...withPhoto,text},objective=classify(input);
    assert.notEqual(objective.intent,"explore",text);
    assert.equal(canInferExplore(input,objective),false,text);
    assert.equal(resolveObjective(input,objective,suggestion),objective,text);
  }
  const scoped={...withPhoto,text:"只在微博找找类似的，不读评论"};
  assert.equal(classify(scoped).intent,"explore");
  assert.equal(skipComments(scoped),true);
  assert.equal(scopeOf(scoped).allowCross,false);
});

test("模型升级只改变已授权调查的分支，限制条件保持有效，未要求联网不会执行",async()=>{
  for (const [plan,expected] of [[suggestion,"explore"],[{needsSearch:true},"other"],
    [{needsSearch:false,explore:true},undefined]]) {
    const input={...withPhoto,text:"只在微博，顺着这个再挖一挖，不看评论。"};
    let plans=0,searches=0;
    const result=await investigate({input,tools:{
      plan:async()=>{plans++;return {...plan,focus:"寻找相近的现场细节",summary:"材料说明",
        queries:["site:weibo.com 灯光集市"],targetPlatforms:["微博"]};},
      search:async()=>{searches++;return {status:"ok",results:[]};}
    }});
    assert.equal(plans,1);
    assert.equal(result.investigation?.intent,expected);
    assert.equal(searches>0,plan.needsSearch);
    assert.equal(result.stats?.verified||0,0);
    assert.equal(result.browserTask,undefined);
  }
});
