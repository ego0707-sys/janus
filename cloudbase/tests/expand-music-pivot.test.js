"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {screenTitles,screenSearch}=require("../functions/expandAgent/music-pivot");
const article="https://mp.weixin.qq.com/s/aaaaaaaaaaaaaa";
const known=["星河岸"];
const body="民谣歌曲《星河岸》与《海潮》常被用作影视剪辑的配乐，例如电影《群山之间》和剧集《窑火不息》。";
const titles=["海潮","群山之间","窑火不息"];
const link=n=>"https://www.bilibili.com/video/BV1W2m3t4x5"+n+"/";
const item=(n,title,duration=120)=>({url:link(n),title,duration});
const good={scene:titles[1],track:titles[0],alternate:titles[2]};
function start({choice=good,allowed=()=>true,status="ok"}={}) {
  const calls=[],inputs=[];
  const src=screenSearch({subject:"青瓷",known,allowed,
    choose:async args=>{inputs.push(args);return choice;},
    reader:async({query})=>{calls.push(query);return {status,results:[
      item(1,"群山之间 混剪"),item(2,"《海潮》纯歌词版"),item(3,"群山之间×海潮",200),
      item(4,"群山之间《星河岸》"),item(5,"群山之间 合集"),item(6,"群山之间 片尾曲换成《海潮》"),
      item(7,"窑火不息 换成新主题曲"),
      {...item(8,"群山之间"),url:"https://example.net/video/BV1W2m3t4x51/"}
    ]};}});
  src.add(article,titles,["海潮","无出处的曲名"]);
  return {src,calls,inputs};
}
test("仅从含已知歌名、配乐与剪辑语境的公开文章提取标题，不包含正文、地址和身份",()=>{
  assert.deepEqual(screenTitles({content:body},article,known),titles);
  assert.deepEqual(screenTitles({content:body},"https://example.org/",known),[]);
  assert.deepEqual(screenTitles({content:body},article,["夏梦"]),[]);
  assert.deepEqual(screenTitles({content:body+" 点击登录后获取结果"},article,known),[]);
  assert.deepEqual(screenTitles({content:body.replace("影视剪辑","作品")},article,known),[]);
});
test("公开文章只作导航，独立复核同一作品，首屏不浪费在同名歌、长视频和非原页",async()=>{
  const {src,inputs,calls}=start();
  const a=await src.next(1,()=>false);
  assert.deepEqual(inputs,[{subject:"青瓷",titles,songs:["海潮"]}]);
  assert.deepEqual((await src.search(a.query)).results.map(t=>t.url),[link(6),link(1)]);
  const b=await src.next(2,()=>false);
  assert.deepEqual((await src.search(b.query)).results.map(t=>t.url),[link(7)]);
  assert.deepEqual(calls,["群山之间 海潮","窑火不息 片头曲"]);
  assert.equal(inputs.length,1);
  assert.equal(await src.next(3,()=>false),undefined);
});
test("拒绝生成新标题，已排除来源、禁止搜索、平台受限后不再发起访问",async()=>{
  assert.equal(await start({choice:{scene:"另一个名字"}}).src.next(1,()=>false),undefined);
  assert.equal(await start({choice:{scene:"海潮"}}).src.next(1,()=>false),undefined);
  assert.equal(await start().src.next(1,()=>true),undefined);
  assert.equal(await start({allowed:()=>false}).src.next(1,()=>false),undefined);
  const {src,calls}=start({status:"restricted"});
  const a=await src.next(1,()=>false);
  assert.equal((await src.search("自造未知查询")).status,"restricted");
  assert.equal((await src.search(a.query)).status,"restricted");
  assert.equal(await src.next(2,()=>false),undefined);
  assert.equal(calls.length,1);
});
