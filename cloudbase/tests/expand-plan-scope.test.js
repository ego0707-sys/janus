"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");

const video="https://www.douyin.com/video/809876500123";
const post="https://weibo.com/101010/OnlyHere";
const outside="https://example.org/street-fair";
const x="https://x.com/park/status/90271";
const run=async(text,patch={},proposal={})=>{
  const queries=[],pages=[],native=[];
  const reply=await investigate({input:{text,autoSearch:true,discovery:true,web:true,images:[],...patch},tools:{
    plan:async()=>({needsSearch:true,focus:"街角书展",queries:["街角书展 故事","街角书展 现场"],...proposal}),
    search:async({query})=>{queries.push(query);return {status:"ok",results:[post,video,outside,x].map(url=>({url}))};},
    xSearch:async()=>{native.push("x");return {status:"ok",results:[{url:x}]};},
    imageSearch:async()=>{native.push("image");return {status:"ok",results:[]};},
    inspect:async({url})=>{pages.push(url);return {status:"restricted",reason:"请登录"};},
    assess:async()=>({queries:[],findings:[]})
  }});
  return {queries,pages,native,reply};
};

test("只查原平台时缺少平台依据，不按模型猜测或多条起点广搜",async()=>{
  for (const [text,plan] of [
    ["只在原平台找找其他话术",{}],
    ["只查一个平台上的不同说法",{targetPlatforms:["抖音"]}],
    ["不要跨平台，找其他表达 "+video+" "+post,{}],
    ["只在微博找其他话术，不查微博",{targetPlatforms:["微博"]}]
  ]) {
    const {queries,pages,native,reply}=await run(text,{},plan);
    assert.deepEqual([...queries,...pages,...native],[],text);
    assert.equal(reply.browserTask,undefined);
    assert.equal(reply.searchUsed,false);
    assert.match(reply.text,/无法确定.*平台/);
    assert.equal(reply.checks.at(-1).status,"restricted");
  }
});

test("原始作品、站内摘录和先前已选平台可确定单站，过滤模型的跨站词、候选及站外待办",async()=>{
  for(const [text,input] of [
    ["只在原平台找找其他说法 "+post,{}],
    ["只在本平台找找其他说法",{browserEvidence:[{url:post,text:"已看到的活动"}]}],
    ["继续查找其他说法",{continuation:{seedText:"只查微博",targetPlatforms:["微博"]}}]
  ]){
    const {queries,pages,reply}=await run(text,input,{targetPlatforms:["抖音"],queries:["街角书展 现场","site:douyin.com 另一个站点"]});
    assert.ok(queries.length && queries.every(q=>q.startsWith("site:weibo.com ")),text);
    assert.deepEqual(pages,[post]);
    assert.equal(reply.browserTask,undefined);
    assert.doesNotMatch(JSON.stringify(reply.investigation),/另一个站点/);
  }
});

test("排除目标在自动补站、模型指定域、所给链接、后续站内核查和原生检索均生效",async()=>{
  const {queries,pages,reply}=await run("别查抖音，跨平台看看其他说法 "+video,{},
    {targetPlatforms:["抖音"],queries:["街角书展 现场","街角书展 摆摊","site:www.douyin.com 排除"]});
  assert.ok(queries.length>0 && queries.every(q=>!q.includes("douyin.com")));
  assert.ok(pages.includes(post) && !pages.includes(video));
  assert.equal(reply.browserTask,undefined);
  assert.ok(!reply.targetPlatforms.includes("抖音"));
  const skip=await run("不要查推特，跨平台找更多配图",{model:"grok",images:["reference"]},
    {targetPlatforms:["X"],queries:["site:twitter.com 街角书展","街角书展 图文"]});
  assert.deepEqual(skip.native,[]);
  assert.ok(!skip.pages.includes(x));
  assert.ok(skip.queries.every(q=>!/(?:x|twitter)\.com/.test(q)));
});

test("明确指定的两个目标均可查，不向第三个平台扩展",async()=>{
  const {queries,pages}=await run("只在微博和抖音找找其他说法",{},{targetPlatforms:["X"]});
  assert.ok(queries.some(q=>q.startsWith("site:weibo.com ")));
  assert.ok(queries.some(q=>q.startsWith("site:douyin.com ")));
  assert.deepEqual(new Set(pages),new Set([post,video]));
});

test("明确禁网或模型不检索时，平台补全不触发任何工具或站内待办",async()=>{
  for (const [text,plan] of [["不要联网，只在原平台找找其他说法 "+post,{}],
      ["只在抖音找找其他表达 "+video,{needsSearch:false,summary:"仅分析给定材料"}]]) {
    const {queries,pages,native,reply}=await run(text,{},plan);
    assert.deepEqual([...queries,...pages,...native],[]);
    assert.equal(reply.browserTask,undefined);
    assert.equal(reply.searchUsed,false);
  }
});
