"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {publicComments}=require("../functions/expandAgent/public-comments");
const {workRoutes,primaryTrack}=require("../functions/expandAgent/work-routes");
const text="从民谣歌曲评论区谈论青瓷的样本出发，查查还有哪些歌曲被用于同类短视频。";
const routes=workRoutes({text,publicWorks:["山外山","春夜灯"],plan:{eventTerms:["青瓷"]},publicOnly:true,
  proposal:[{query:"民谣歌曲 评论区 青瓷"}],sites:["bilibili.com"],allowed:()=>true});
const message="青瓷的颜色原来并不只是天青色。";
function sample(n=1) {
  const workId="BV1W2m3t4x5"+n,name="栖 岸",evidence="发现《"+name+"》";
  const url="https://www.bilibili.com/video/"+workId+"/";
  const page={url,requestedUrl:url,status:"ok",text:"作品介绍 "+evidence,musicCard:{workId,name,evidence}};
  return {page,known:routes.names,accept:routes.listening.relevantComment,shortVideo:true};
}
const success=data=>({status:"ok",data:{code:0,data}});
const comment=(body,more)=>({rpid:555,oid:7654,state:0,type:1,content:{message:body},member:{uname:"不得保留"},...more});
function reader(replies,video={},opts={}) {
  const seen=[];
  const run=publicComments({read:async url=>{
    seen.push(url);
    if (url.includes("/view?")) return success({aid:7654,state:0,bvid:url.split("=")[1],videos:1,duration:48,...video});
    return success({replies});
  },...opts});
  return {run,seen};
}
test("只读取有精确归属的作品首屏，逐条提取主题句，去重且不返回身份或上下文",async()=>{
  const other=comment("青瓷里的另一种颜色。",{oid:900});
  const replies=[other,comment("路过。"+message+"多谢分享！"),comment(message),comment("青瓷查询请联系我"),comment("@测试 青瓷有很多种颜色。"),
    comment("剧情太精彩了"),comment("青瓷本身的生长",{state:2}),comment("无关",{
      replies:[comment("青瓷的发色还有其他区别吗？",{root:555}),comment("其他青瓷有什么特点",{root:1})]})];
  const {run,seen}=reader(replies);
  const input=sample(),x=await run(input);
  assert.equal(x.status,"hit");assert.equal(x.duration,48);
  assert.deepEqual(x.quotes,[message,"青瓷的发色还有其他区别吗？"]);
  assert.deepEqual(seen,["https://api.bilibili.com/x/web-interface/view?bvid=BV1W2m3t4x51",
    "https://api.bilibili.com/x/v2/reply?type=1&oid=7654&pn=1&ps=20&sort=2"]);
  assert.doesNotMatch(JSON.stringify(x),/不得保留|路过|多谢|rpid|member|7654|555|测试/);
  assert.equal(await run(input),undefined);
});
test("跨页、未标注、旧曲、受限和已经读到评论的作品不会再请求",async()=>{
  const {run,seen}=reader([]);
  for (const patch of [{url:"https://example.net/item/1"},{requestedUrl:sample(2).page.url},{text:"同名视频"},
      {status:"restricted"},{musicCard:null},{comments:message},{commentStatus:"restricted"},{commentStatus:"empty"},
      {externalLead:true},{url:"https://www.bilibili.com/video/BV1W2m3t4x52/"}]) {
    const input=sample(); Object.assign(input.page,patch);
    assert.equal(await run(input),undefined);
  }
  assert.equal(await run({...sample(),known:["栖岸"]}),undefined);
  assert.deepEqual(seen,[]);
});
test("仅在作品唯一且时长匹配时读取评论，不把读取失败当作没有评论",async()=>{
  for(const patch of [{bvid:"BV1W2m3t4x52"},{aid:0},{videos:2},{state:-2},{duration:0},{duration:3600},{rights:{pay:1}}]) {
    const {run,seen}=reader([comment(message)],patch);
    const result=await run(sample());
    assert.ok(["failed","restricted","skip"].includes(result.status)); assert.equal(seen.length,1);
  }
  assert.equal((await reader([]).run(sample())).status,"empty");
  assert.equal((await reader([comment(message,{oid:2})]).run(sample())).status,"failed");
  assert.equal((await reader([comment("谢谢你的分享。")]).run(sample())).status,"miss");
  const {run,seen}=reader([],{},{read:async url=>{seen.push(url);return {status:"restricted"};}});
  assert.equal((await run(sample())).status,"restricted");
  assert.equal(await run(sample(2)),undefined);assert.equal(seen.length,1);
});
test("公开评论读取总量有限，曲名来自当前作品的单曲标识",async()=>{
  const {run,seen}=reader([comment("普通音乐讨论")]);
  for(let i=1;i<=6;i++)await run(sample(i));
  assert.equal(seen.length,8);
  const {page}=sample();assert.equal(primaryTrack(page).name,"栖岸");
  assert.equal(routes.listening.evidence("作品介绍",page,message),undefined);
  assert.equal(routes.listening.evidence(page.musicCard.evidence,page,message),"栖岸");
  assert.equal(routes.listening.evidence(page.musicCard.evidence,page,"这剧情很好看"),undefined);
});

test("保留有疑问或感叹语气的连续原话，拒绝回复对象及署名",async()=>{
  const quote="青瓷的窑口原来在江南吗?";
  const {run}=reader(["回复小青：青瓷产地在北方。","小青：青瓷产地在北方。","网友小青说青瓷产地在北方。","[疑惑]"+quote+"[笑哭]"].map(q=>comment(q)));
  assert.deepEqual((await run(sample())).quotes,[quote]);
});
