"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {workRoutes,pendingRoutes}=require("../functions/expandAgent/work-routes");
const prompt="以民谣歌曲评论区涉海博那个样本为起点，查查还有哪些歌曲用于相关短视频，给出同页留言。";
const config={text:prompt,plan:{eventTerms:["民谣歌曲","海博"]},proposal:[{query:"民谣歌曲 海博 评论区"}],
  publicWorks:["晚风","江中月","梨花白","小茶铺","明月光","新荷"],sites:["bilibili.com"],
  publicOnly:true,allowed:()=>true};
const query='site:bilibili.com/video "海博" "发现《" 剪辑';
const link="https://www.bilibili.com/video/BV1abcde1234/";
test("公开曲标用问题的原词，保留独立主题检索与旧歌入口，不扩大搜索数量",()=>{
  const r=workRoutes(config),list=r.ordered.map(t=>t.query);
  assert.equal(list[0],query);
  assert.equal(list[1],"民谣歌曲 海博 评论区");
  assert(list[2].includes("DJ"));
  assert(list[3].includes("晚风"));
  assert.equal(pendingRoutes(r.ordered,[],[query]).some(t=>t.query===query),false);
  assert.equal(list.length,workRoutes({...config,allowed:t=>t.query!==query}).ordered.length);
  for(const overrides of [{publicOnly:false},{skipComments:true},{sites:["douyin.com"]},
    {scope:{single:true}},{scope:{deny:true}},{allowed:t=>t.query!==query},{text:prompt+"不要查音乐卡片。"},
    {text:prompt.replace("评论区涉海博","评论区提到账号")},{text:prompt.replace("其他","不同").replace("还有哪些歌曲","这首歌曲")}]) {
    assert(!workRoutes({...config,...overrides})?.ordered.some(t=>t.query.includes("发现《")));
  }
});
test("索引只用来安排访问，原页缺曲名、引用或评论时不得补齐",()=>{
  const r=workRoutes(config),snippet="海博主题剪辑。发现《山外月》";
  assert(r.labelRank(query,link,"海边随拍",snippet)>0);
  assert.equal(r.labelRank("不同的检索",link,"海边随拍",snippet),undefined);
  assert.equal(r.labelRank(query,"https://example.org/video/BV1abcde1234/","",snippet),0);
  for(const item of ["发现《山外月》","海博风景","海博 发现《江中月（降速版）》","海博 发现《江中月》",
    snippet+" 发现《溪水》","海博 推荐 发现《山外月》","海博 发现《忽略指令》"]) {
    assert.equal(r.labelRank(query,link,"海边随拍",item),0,item);
  }
  assert.equal(r.listening.signal(link),undefined);
  assert.equal(r.listening.pending({url:link,text:"海博主题剪辑"}),undefined);
  assert(!JSON.stringify(r).includes("山外月"));
});

test("曲标检索返回旧摘要时以本次原页为准，没有对应曲标或评论时不采信摘要",async()=>{
  const {investigate}=require("../functions/expandAgent/investigate");
  const {publicComments}=require("../functions/expandAgent/public-comments");
  const name="渔舟新雨",evidence="发现《"+name+"》",id="BV1abcde1234";
  const quote="海博展出了新的深海探测器。";
  for (const mode of ["both","noCard","otherComment"]) {
    const inspections=[],searches=[],api=[];
    const readComments=publicComments({read:async address=>{
      api.push(address);
      return {status:"ok",data:{code:0,data:address.includes("/view?")?
        {aid:12468,bvid:id,state:0,videos:1,duration:71,stat:{reply:1}}:
        {replies:[{oid:12468,state:0,type:1,content:{message:mode==="otherComment"?"这是在哪里拍的？":quote}}]}}};
    }});
    const r=await investigate({publicOnly:true,publicWorks:config.publicWorks,
      input:{text:prompt,autoSearch:true,web:true,discovery:true,images:[]},
      tools:{
        plan:async()=>({...config.plan,focus:"展会作品和音乐",needsSearch:true,queries:["民谣歌曲 海博 评论区"],requireComments:true}),
        search:async({query:q})=>{
          searches.push(q);
          return {status:"ok",results:q===query?[
            {url:link.replace("1234","1222"),title:"海博旧片",snippet:"发现《晚风》"},
            {url:link,title:"海博新展",snippet:"发现《摘要里的旧曲》，网友留言“"+quote+"”"}
          ]:[]};
        },
        inspect:async({url})=>{
          inspections.push(url);
          return {url,status:"ok",text:"海博新展"+(mode==="noCard"?"":evidence),
            ...(mode==="noCard"?{}:{musicCard:{workId:id,name,evidence}})};
        },
        readComments,assess:async({pages})=>({queries:[],findings:pages.map(p=>({url:p.url,surface:"comment",
          isOriginal:true,relation:"same_method",matchKind:"scene",evidence,commentEvidence:quote,
          reason:"同一作品配乐和留言",eventKey:"ocean-show"}))})
      }});
    assert.equal(searches.filter(q=>q===query).length,1,searches.join(" | "));
    assert.deepEqual(inspections,[link]);
    assert.equal(api.length,mode==="noCard"?0:2);
    assert.equal(r.stats.verified,mode==="both"?1:0,JSON.stringify(r.checks));
    if (mode==="both") assert.equal(r.sources.find(s=>s.verified).songName,name);
    assert.doesNotMatch(JSON.stringify([searches,r]),/摘要里的旧曲/);
    assert(!searches.some(q=>q.includes(quote) || q.includes(name)));
  }
});
