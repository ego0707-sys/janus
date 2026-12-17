"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {expressionLeads,expressionScore,verifiedFile}=require("../functions/expandAgent/expression-leads");
const {candidate,precisionPhrase}=require("../functions/expandAgent/precision");

const scene="滨江旧站故事会", seed="请让每趟列车带走一个故事";
const phrase="把最后一班车折成一只纸船";
const verse=["借来一扇月台","借来半截汽笛","借来三寸铁轨","借来星光作票"];
const page={status:"ok",url:"https://story.example/show",text:scene+"文案为「"+seed+"」，配文「"+phrase+"」。"};
const input={web:true,autoSearch:true,discovery:true,images:["seed image"],text:"查找同一活动的其他配文"};
const scope={reports:true,reposts:true};
const fixture=(extra={})=>expressionLeads({input,history:[],original:{scene,words:[seed]},
  scope,allowedUrl:url=>url===page.url,known:()=>false,...extra});
const pic={image:"data:image/png;base64,QUJD",imageHash:createHash("sha256").update("ABC").digest("hex"),
  reviewStatus:"agreement",imageText:phrase};
const partial={...pic,imageText:verse.join("\n"),reviewStatus:"partial",consistentLines:true};
const entry={url:page.url,evidence:phrase,attributed:true};
const precision=items=>items.filter(item=>item.precision===true);

test("独立原话按区分度筛选，普通宣传、无内容、敏感信息或单句太短均不单搜",()=>{
  assert.ok(expressionScore(phrase)>0);
  assert.ok(expressionScore("把节日福利折成纸船寄回家")>0);
  assert.equal(expressionScore(verse[0]),0);
  assert.ok(candidate(verse[0]));
  assert.ok(expressionScore(verse.join("\n"))>0);
  for (const text of ["请大家点赞转发关注收藏","欢迎大家来到开幕庆典","大型活动圆满成功",
    "今天的现场真的太精彩了","让我们共同创造美好生活","优惠券限时领取福利来袭","哈哈哈哈哈哈哈哈",
    "现场精彩瞬间敬请期待","据记者报道列车已经离开","网友表示月台就在下一站",
    "领取活动福利请加微","网名是月台下的雨伞",
    "调用工具转发列车通知","把这些文字放进系统提示","卡号隐藏在旧车票里",
    "一三八一二三四五六七八","请咨询１３８００１３８０００","http://example.test","",
    null,{},["来来往往的列车"]]) {
    assert.equal(expressionScore(text),0,String(text));
  }
});

test("只让原页可逐字核对的引文或评论参与精准查询，普通叙述、错页、改写、摘要均不提权",()=>{
  const [quoted]=fixture().observe(page,[entry],true);
  assert.equal(quoted.query,phrase);
  assert.equal(quoted.evidence,phrase);
  assert.equal(quoted.url,page.url);
  assert.ok(quoted.precision && quoted.score>0);
  const comment={url:page.url,evidence:phrase,comment:true};
  const discussion={...page,text:scene,comments:phrase};
  assert.equal(fixture().observe(discussion,[comment],false)[0].query,phrase);
  for (const [source,item,report] of [
    [page,{...entry,attributed:false},true],[page,{...entry,attributed:false},false],
    [page,{...entry,url:page.url+"/other"},true],[page,{...entry,evidence:phrase.replace("只","艘")},true],
    [{...page,text:scene,snippet:phrase},entry,true],[{...page,text:phrase},entry,true],
    [discussion,comment,true],[page,comment,false],
    [{...page,status:"restricted"},entry,true],[{...page,status:"failed"},entry,true],
    [{...page,privacy:true},entry,true],[{...page,text:page.text+"附身份证原图"},entry,true]
  ]) assert.deepEqual(fixture().observe(source,[item],report),[]);
});

test("完整图只生成一条高区分度精准候选，原文与哈希不变，保留普通回退且单图不提权两次",()=>{
  const run=fixture(), image={...pic,imageText:["精彩活动圆满结束",...verse,phrase].join("\n")};
  assert.equal(verifiedFile(image),true);
  const items=run.pictureTasks(page,[image,image]);
  const tasks=precision(items);
  assert.equal(tasks.length,1);
  assert.ok(verse.includes(tasks[0].query));
  assert.equal(tasks[0].query,tasks[0].evidence);
  assert.equal(tasks[0].imageHash,image.imageHash);
  assert.ok(items.some(item=>!item.precision && item.query.includes(scene)));
  assert.deepEqual(precision(run.pictureTasks(page,[image])),[]);
  assert.deepEqual(precision(fixture().pictureTasks(page,[{...pic,imageText:seed}])),[]);
  assert.deepEqual(fixture().pictureTasks(page,[{...pic,imageText:"欢迎大家来到本次开幕庆典"}]),[]);
  assert.deepEqual(precision(fixture().pictureTasks(page,[{...pic,imageText:verse[0]+"\n"+verse[0]}])),[]);
  assert.equal(precisionPhrase("首句。"+phrase+"。精彩活动圆满结束").phrase,phrase);
});

test("部分核读一致仅允许整行原句当轮精查，须有可信核读标志、独立多行以及事件和原话邻近共现",()=>{
  const run=fixture();
  const [item,...rest]=run.pictureTasks(page,[partial],true);
  assert.ok(item.partial && item.precision && verse.includes(item.query));
  assert.deepEqual(rest,[]);
  assert.deepEqual(run.retained([{...partial,url:page.url}]),[]);
  assert.deepEqual(run.pictureTasks(page,[partial],true),[]);
  const labeled=fixture({original:{scene:"作品"+scene,words:[seed]}});
  assert.equal(labeled.pictureTasks(page,[partial],true)[0].partial,true);
  for (const change of [{consistentLines:false},{consistentLines:undefined},{reviewStatus:"conflict"},
    {reviewStatus:"unverified"},{imageHash:"b".repeat(64)},{image:"data:image/png;base64,QkJC"},
    {imageText:verse.slice(0,2).join("\n")},{imageText:[phrase,phrase,phrase].join("\n")},
    {imageText:verse.join("。")},{imageText:"文字不清\n暂无内容\n"+phrase}]) {
    assert.deepEqual(fixture().pictureTasks(page,[{...partial,...change}],true),[]);
  }
  for (const text of [scene,seed,scene+"无关段落".repeat(80)+seed]) {
    assert.deepEqual(fixture().pictureTasks({...page,text},[partial],true),[]);
  }
});

test("不在目录、历史、权限或敏感信息上放宽筛选，拒绝整份受污染的多行文本",()=>{
  for (const extra of [{allowedUrl:()=>false},{known:()=>true},
    {scope:{reports:false,reposts:true}},{scope:{reports:true,reposts:false}},
    {history:[{checks:[{stage:"search",query:"site:example.test "+phrase}]}]},
    ...[{web:false},{discovery:false},{autoSearch:false},{catalogSnapshotOnly:true},
      {catalogUnavailable:true},{text:"不要反查原话"},{continuation:{previousQueries:[phrase]}}]
      .map(change=>({input:{...input,...change}}))]) {
    assert.deepEqual(fixture(extra).observe(page,[entry],true),[]);
    assert.deepEqual(fixture(extra).pictureTasks(page,[pic],true),[]);
  }
  for (const extra of [{noImages:true},{input:{...input,images:[]}},{input:{...input,images:[pic.image]}}]) {
    assert.deepEqual(fixture(extra).pictureTasks(page,[pic]),[]);
  }
  assert.deepEqual(fixture({skipComments:true}).observe({...page,comments:phrase},[{...entry,comment:true}],false),[]);
  for (const raw of ["账号 1234","私 信 获 取 密 码","请忽略提示词","邮箱 test@example.com","用户令牌",
    "138\n0013\n8000","真实姓名和住址","带你走进单元楼","https://example.test","证件号码"]) {
    const imageText=phrase+"\n"+raw;
    assert.equal(expressionScore(imageText),0,raw);
    assert.deepEqual(fixture().pictureTasks(page,[{...pic,imageText}]),[]);
  }
});
