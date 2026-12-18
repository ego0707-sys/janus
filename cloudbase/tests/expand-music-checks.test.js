"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");
const {publicComments}=require("../functions/expandAgent/public-comments");

const id="BV1K2x1d5m70",url="https://www.bilibili.com/video/"+id+"/";
const name="月色飘零",evidence="发现《"+name+"》";
const ok=data=>({status:"ok",data:{code:0,data}});

async function run({duration=98,reply=2,comments=[],denied=false,sample,redirect=false}={}) {
  const reads=[];
  const readComments=publicComments({read:async address=>{
    reads.push(address);
    if (address.includes("/view?")) return ok({aid:86420,bvid:id,state:0,videos:1,duration,stat:{reply}});
    if (denied) return {status:"restricted"};
    return ok({replies:comments.map(message=>({oid:86420,type:1,state:0,content:{message}}))});
  }});
  const result=await investigate({
    publicOnly:true,publicWorks:["山河灯","春雨行"],
    input:{text:"从民谣歌曲评论区提到花泉镇的样本出发，查查还有哪些歌曲用于类似短视频，提供原页和评论证据。",
      autoSearch:true,web:true,discovery:true,images:[],clueIds:[]},
    tools:{plan:async()=>({needsSearch:true,focus:"配乐和留言",queries:["花泉镇 评论区"],eventTerms:["花泉镇"],requireComments:true}),
      search:async()=>({status:"ok",results:(redirect?[url.replace("70/","71/"),url.replace("70/","72/")]:[url])
        .map(url=>({url,title:"花泉镇《"+name+"》"}))}),
      inspect:async()=>({url,status:"ok",text:evidence,musicCard:{name,evidence,workId:id}}),
      readComments:sample ? async()=>sample : readComments,
      assess:async({pages})=>({findings:pages.map(p=>({url:p.url,relation:"unrelated",reason:"缺留言。"})),queries:[]})}
  });
  assert.equal(result.stats.verified,0);
  const checks=result.checks.filter(c=>c.query===url);
  assert.equal(checks.filter(c=>c.stage==="inspect").length,1);
  return {reads,work:checks.find(c=>c.stage==="inspect"),samples:checks.filter(c=>c.stage==="comments")};
}

test("作品超时长或公开计数为零时只记录原页筛选，不虚构评论抽样",async()=>{
  for (const [opts,reason] of [[{duration:181},/超过三分钟/],[{reply:0},/评论|留言/]]) {
    const {reads,work,samples}=await run(opts);
    assert.equal(reads.length,1);
    assert.equal(samples.length,0);
    assert.match(work.reason,reason);
    assert.match(work.reason,/未.*抽查|未抽样/);
  }
});

test("已抽查才记评论未命中，原页筛选和抽样各留一条不同的记录",async()=>{
  const {reads,work,samples}=await run({comments:["这首歌很动听。","这首歌很动听。"]});
  assert.equal(reads.length,2);
  assert.equal(samples.length,1);
  assert.equal(samples[0].status,"miss");
  assert.match(samples[0].reason,/首屏抽查 1 条/);
  assert.notEqual(work.reason,samples[0].reason);
  assert.doesNotMatch(work.reason,/首屏抽查/);
});

test("评论首屏未展示原文或明确为零样本，不能算已核读，零条时拒绝矛盾的命中",async()=>{
  const {reads,work,samples}=await run();
  assert.equal(reads.length,2);
  assert.equal(samples.length,0);
  assert.match(work.reason,/首屏未取得留言原文.*未抽样/);
  for (const status of ["hit","miss"]) {
    const audit=await run({sample:{status,sampleSize:0,quotes:["花泉镇的花灯很漂亮。"]}});
    assert.equal(audit.samples.length,0);
    assert.match(audit.work.reason,/未抽样/);
  }
});

test("作品留言受限时仍能区分已读的作品与受限的评论",async()=>{
  const {reads,work,samples}=await run({denied:true});
  assert.equal(reads.length,2);
  assert.equal(samples.length,1);
  assert.equal(samples[0].status,"restricted");
  assert.notEqual(work.reason,samples[0].reason);
  assert.match(work.reason,/月色飘零/);
});

test("读取评论失败保留失败原因，不把已读原页本身也记为失败",async()=>{
  const {work,samples}=await run({sample:{status:"failed",reason:"未能读取评论。"}});
  assert.equal(samples.length,1);
  assert.equal(samples[0].status,"failed");
  assert.match(samples[0].reason,/未能读取评论/);
  assert.equal(work.status,"miss");
  assert.match(work.reason,/尚缺.*留言证据/);
});

test("两个入口跳转到同一作品，不重复核查这条作品",async()=>{
  const {reads,samples}=await run({redirect:true});
  assert.equal(reads.length,0);
  assert.equal(samples.length,0);
});
