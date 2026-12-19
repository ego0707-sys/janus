"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");
const {selectExperience}=require("../functions/expandAgent/learning");

const request="从民谣歌曲评论区涉海博那个样本出发，请查查还有哪些歌曲被用于相关短视频，提供同页评论原话和作品链接。";
const known=["晚风","海岸","云端","秋末","芳香","海浪"];
const simple="site:youtube.com 海博 BGM";
const strong="site:youtube.com 海博の小曲 民谣DJ";
const film={url:"https://www.youtube.com/watch?v=heboDemo123",title:"【海博】潮声入梦"};
const credit="平台配乐《孤帆晚照》",comment="海博上还能亲手搭建帆船吗？";
const mixed=[
  {url:"https://www.youtube.com/@test",title:"【海博】频道"},
  {url:"https://www.youtube.com/playlist?list=heboDemo123",title:"【海博】作品集"},
  {url:"https://youtube.com.invalid/watch?v=test0000000",title:"【海博】海鸟归航"},
  {url:"https://www.youtube.com/watch?v=heboDemo456",title:"【海博】@示例名 潮声入梦"},
  film
];
const ok=(results=[])=>({status:"ok",results});

async function run({first=ok(),second=ok(mixed),publicWorks=known,blocked=false,enabled=true,
  text=request,extra=false,firstPage=false}={}) {
  const input={text,clueIds:[],images:[],autoSearch:true,web:true,discovery:true};
  const skills=enabled?selectExperience(input,[],[],[]).skills:[];
  const calls=[],seen=[];
  const result=await investigate({input,skills,publicOnly:true,publicWorks,tools:{
    plan:async()=>({needsSearch:true,focus:extra?"相关历史事件":"核查音乐和同页讨论",
      queries:["民谣歌曲 海博 评论区"],eventTerms:["海博","民谣歌曲"],requireComments:true}),
    search:async({query,round})=>{
      calls.push({query,round});
      if (query===strong) return first;
      if (query===simple) return second;
      if (!query.startsWith("site:") && round===1) {
        if (firstPage) return ok([film]);
        if (extra) return ok([
          {url:"https://baike.baidu.com/item/"+encodeURIComponent("海上风车")+"/12345",topicTitles:["海上风车","彩灯入港"]},
          {url:"https://baijiahao.baidu.com/s?id=12345678",topicTitles:["海上风车","彩灯入港"]}
        ]);
      }
      return ok();
    },
    searchClips:async({query})=>{calls.push({query});return ok();},
    defineTopic:async({query})=>{calls.push({query});return {...ok(),entries:[]};},
    findEvents:async({query})=>{calls.push({query});return {...ok(),events:["六二三会议"]};},
    chooseScene:async()=>({}),
    inspect:async({url})=>{
      seen.push(url);
      if (url!==film.url) return {status:"ok",url,text:"公开介绍"};
      if (blocked) return {url,status:"restricted",reason:"原页限制"};
      return {url,status:"ok",title:film.title,text:credit,comments:comment,commentQuotes:[comment],duration:38,
        musicCard:{name:"孤帆晚照",evidence:credit,workId:"heboDemo123"}};
    },
    assess:async({pages})=>({queries:[],findings:pages.map(p=>p.musicCard ? {
      url:p.url,relation:"same_method",isOriginal:true,matchKind:"scene",surface:"comment",
      eventKey:"sailing",evidence:credit,commentEvidence:comment,reason:"展览与单曲同页"
    }:{url:p.url,relation:"unrelated",reason:"只有介绍"})})
  }});
  const words=calls.map(c=>c.query);
  assert.equal(new Set(words).size,words.length);
  assert.ok(words.length<=8 && words.length<=result.investigation.budget.searches);
  assert.doesNotMatch(words.join(" "),/示例名|潮声入梦|孤帆晚照|搭建帆船|heboDemo|site:youtube\.com\//);
  return {result,words,seen,calls};
}

test("域名检索为空时仅放宽一次，旧歌不能挤掉新曲路线，只核实同页实证",async()=>{
  for (const publicWorks of [known,[]]) {
    const {result,words,seen,calls}=await run({publicWorks});
    assert.deepEqual(words.filter(q=>q.startsWith("site:youtube.")),[strong,simple]);
    assert.ok(calls.find(c=>c.query===simple).round>calls.find(c=>c.query===strong).round);
    assert.deepEqual(seen,[film.url]);
    assert.equal(result.stats.verified,1,JSON.stringify(result.checks));
    assert.equal(result.sources.find(s=>s.verified).songName,"孤帆晚照");
    assert.equal((await run({publicWorks,blocked:true})).result.stats.verified,0);
    const miss=await run({publicWorks,second:ok()});
    assert.equal(miss.result.stats.verified,0);
    assert.equal(miss.words.filter(q=>q===simple).length,1);
  }
});

test("原检索出错、受限、已有返回或原页已封闭时不放宽，技能和平台限制继续生效",async()=>{
  for (const first of [{status:"failed",results:[]},{status:"restricted",results:[]},{status:"ok"},
    ok(mixed),ok(mixed.slice(0,-1))]) {
    const {words}=await run({first,publicWorks:[]});
    assert.ok(words.includes(strong));
    assert.ok(!words.includes(simple));
  }
  for (const blocked of [true,false]) {
    const parallel=await run({firstPage:true,blocked});
    assert.ok(parallel.seen.includes(film.url));
    assert.ok(!parallel.words.includes(simple));
  }
  for (const options of [{enabled:false},{text:"只在境内查，"+request},{text:"不要查YouTube，"+request}]) {
    const {words}=await run(options);
    assert.ok(!words.includes(strong) && !words.includes(simple));
  }
});

test("检索配额已排满时保留公开材料支撑的历史核对，让位一条推测性检索",async()=>{
  const {result,words}=await run({extra:true});
  assert.ok(words.includes("海博 重大历史事件"),JSON.stringify(words));
  assert.ok(words.includes("六二三会议 混剪"),JSON.stringify(words));
  assert.ok(words.includes(simple));
  assert.equal(result.stats.verified,1);
});
