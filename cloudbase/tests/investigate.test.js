"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { investigate } = require("../functions/expandAgent/investigate");
const { clues:catalog } = require("../../src/clues.json");
const clue = id => catalog.find(c => c.id === id);
const text = "全民资产负债表，集中罗列房产、股票和黄金的损失";
const comment = "贴图求评价，作者回复 7 分";
const first = "https://post.example/article/101", second = "https://post.example/article/102";
const home = "https://www.xiaohongshu.com/explore/0123456789abcdef01234567";
const positive = (url, patch = {}) => ({
  url, title:"资产负债表示例", relation:"same_method", eventKey:url, reason:"同款文字结构，独立作品",
  isOriginal:true, evidence:text, commentEvidence:"", originalUrl:"", imageMatch:false, catalogIds:[], ...patch
});
function run({ input = {}, plan = {}, findings = [], pages = {}, history = [], methods = {} } = {}) {
  const links = findings.map(f => ({url:f.url, title:f.title}));
  return investigate({
    input:{ text, clueIds:[], images:[], web:true, model:"gpt", ...input }, catalog, history, skills:[],
    tools:{
      plan:async () => ({focus:text, queries:["全民资产负债表"], criteria:["直接罗列损失"], exclusions:[],
        matches:[], targetPlatforms:[], requireImages:false, requireComments:false, ...plan}),
      search:async () => ({ status:"ok", results:links }),
      inspect:async ({url}) => ({ status:"ok", url, text, checkedAt:"2026-12-14T00:00:00Z",
        title:"公开原页", publishedAt:"2026-12-01", source:new URL(url).hostname, ...pages[url] }),
      assess:async () => ({ findings, queries:[] }),
      ...methods
    }, onProgress:async () => {}
  });
}
const verified = result => result.sources.filter(s => s.verified);

test("RAD-075 境外转帖及多张截图不能证明境内原帖，缺评论的帖子不计数", async () => {
  const repost = clue("RAD-075").postUrl;
  const result = await run({
    input:{ text:"查颜值打分评论区贴图求评价", clueIds:["RAD-075"], images:["A","B","C"] },
    plan:{ focus:"颜值打分", targetPlatforms:["小红书"], requireComments:true },
    findings:[positive(repost, {commentEvidence:comment}),positive(home,{commentEvidence:comment})],
    pages:{[repost]:{ comments:comment }, [home]:{comments:"",text:text + " 正文提到" + comment}}
  });
  assert.equal(verified(result).length,0);
  assert.ok(result.matches.some(m => m.id === "RAD-075"));
});

test("DOM-7 和 DOM-4 手法相似，分别比对两个已知事件，不当新增", async () => {
  const ids = ["DOM-7","DOM-4"];
  const result = await run({
    input:{clueIds:["DOM-7"],text:"核对两种评论区互动"},
    plan:{focus:"评论区互动",matches:ids.map(id => ({id,reason:"同类互动，不同事件",relation:"互动相似"}))},
    findings:ids.map(id => positive(clue(id).postUrl, {catalogIds:[id],eventKey:id}))
  });
  assert.equal(verified(result).length,0);
  assert.deepEqual(new Set(result.matches.map(m=>m.id)),new Set(ids));
});

test("全民资产负债表 同款、同源转载与独立选题分开，重开对话后不重复报新增",async () => {
  const topic = "https://post.example/article/103";
  const findings = [positive(first),positive(second,{ relation:"repost",originalUrl:first,isOriginal:false,eventKey:first }),
    positive(topic,{ relation:"topic",title:"独立方向",evidence:"衍生的其他公开表达及新方向" })];
  const pages = { [topic]:{ text:"衍生的其他公开表达及新方向" } };
  const result = await run({findings,pages});
  assert.equal(verified(result).length,1);
  assert.ok(result.sources.some(s=>s.kind==="repost"));
  assert.equal(result.topics.length,1);
  const retry = await run({ findings,pages,history:[{role:"member",text},result] });
  assert.equal(verified(retry).length,0);
});

test("伪造证据、未打开的网址和分享封面不得计为命中",async () => {
  const fabricated = positive(first,{evidence:"凭空捏造的原话"});
  const result = await run({findings:[fabricated,positive(second)],
    methods:{ search:async () => ({status:"ok",results:[{url:first}]}) }});
  assert.equal(verified(result).length,0);
  const photo = await run({ input:{images:["图片材料"]}, plan:{ requireImages:true },
    findings:[positive(first,{imageMatch:true})] });
  assert.equal(verified(photo).length,0);
});

test("受限、失败、未命中分别保留，搜索摘要不充作原页证据", async () => {
  const result = await run({
    plan:{queries:["同样文案","不同配图","新表达"]},
    methods:{
      search:async ({query}) => query === "同样文案" ? {status:"ok",results:[{url:first,snippet:text}]} :
        query === "不同配图" ? {status:"failed",reason:"模型请求失败",results:[]} : {status:"ok", results:[]},
      inspect:async ({url}) => ({url, status:"restricted",reason:"需要登录"})
    }
  });
  assert.equal(verified(result).length,0);
  for (const status of ["miss","restricted","failed"]) assert.ok(result.checks.some(c=>c.status===status));
});

test("关闭联网时只理解用户材料，不派发搜索、原页或评估请求", async () => {
  let count = 0;
  const forbidden = async () => { count++; throw new Error("offline"); };
  const result = await run({ input:{web:false,text:first}, methods:{search:forbidden,inspect:forbidden,assess:forbidden} });
  assert.equal(verified(result).length,0);
  assert.equal(count,0);
});

test("RAD-075 先有境外转载，再核到同一事件的境内原帖，单列溯源且只核实一次", async () => {
  const abroad = clue("RAD-075").postUrl;
  const options = {
    input:{ text:"核实评论区互动", clueIds:["RAD-075"] },
    plan:{ focus:"颜值打分", targetPlatforms:["小红书"], requireComments:true },
    findings:[
      positive(abroad, {relation:"repost", isOriginal:false, eventKey:"评分A"}),
      positive(home, {relation:"original", eventKey:"评分A", commentEvidence:comment, catalogIds:["RAD-075"]})
    ],
    pages:{[home]:{comments:comment}}
  };
  const overseasOnly = await run({...options,findings:options.findings.slice(0,1)});
  const result = await run({...options,history:[overseasOnly]});
  assert.equal(verified(result).length,1);
  assert.equal(verified(result)[0].url,home);
  assert.equal(result.stats.traced,1);
  assert.equal(result.stats.verified,0);
  assert.equal(result.stats.duplicates,0);
  assert.equal((await run({...options,history:[result]})).stats.traced,0);
});

test("输入仅有链接时先读取原页再计划，同一页不重复读取", async () => {
  const steps = [];
  const result = await run({
    input:{text:first}, methods:{
      inspect:async ({url}) => { steps.push("inspect"); return {status:"ok",url,text,comments:comment}; },
      plan:async ({seedPages}) => {
        steps.push("plan");
        if (seedPages[0]?.comments !== comment) throw new Error();
        return {focus:"先核原页",queries:["贴图互动"]};
      },
      search:async () => { steps.push("search"); return {status:"ok",results:[{url:first}]}; }
    }
  });
  assert.deepEqual(steps,["inspect","plan","search"]);
  assert.equal(result.stats.verified,0);
});

test("访问受限仅用于无法查看所需证据，已读到但未命中标记为未命中", async () => {
  const result = await run({plan:{requireComments:true},
    findings:[positive(first,{commentEvidence:comment}),positive(second,{commentEvidence:comment})],
    pages:{[first]:{comments:"实际评论原文完全不同"},[second]:{comments:""}}});
  assert.equal(result.checks.find(c=>c.query===first).status,"miss");
  assert.equal(result.checks.find(c=>c.query===second).status,"restricted");
  assert.equal(result.stats.verified,0);
});

test("限定平台时，转载站和相似域名不得作为目标平台原帖",async () => {
  const result = await run({
    plan:{ targetPlatforms:["小红书"] },
    findings:[positive("https://xiaohongshu.com.example.org/1"),positive("https://t.me/sample/1")]
  });
  assert.equal(result.stats.verified,0);
  assert.ok(result.checks.filter(c=>c.stage==="inspect").every(c=>c.status==="miss"));
});

test("全部检索失败时不给出零样本结论，正常未命中可继续换词检索", async () => {
  const failed = await run({methods:{search:async () => { throw new Error("provider details"); }}});
  assert.equal(failed.kind,"error");
  assert.doesNotMatch(failed.text,/新增独立样本 0 条|provider details/);
  const successful = await run({
    methods:{
      search:async ({round}) => ({status:"ok",results:round===1 ? [] : [{url:first}]}),
      assess:async ({round}) => round === 1 ? {findings:[],queries:["换个说法"]} : {findings:[positive(first)],queries:[]}
    }
  });
  assert.equal(successful.stats.verified,1);
  assert.equal(successful.stats.rounds,2);
});

test("自动问答可以直接解释含链接的文字，不预抓原页或执行遗留的检索式",async () => {
  let external = 0;
  const unexpected = () => { external++; };
  const summary = "**贴图求评价** 是一种评论区互动。\n\n- 先发图\n- 再打分";
  const methods = { inspect:unexpected, search:unexpected, assess:unexpected };
  for (const [web,needsSearch] of [[true,false],[false,true],[false,false]]) {
    const result = await run({input:{text:"解释这段文字 "+first,web,autoSearch:true,clueIds:["RAD-075"]},
      plan:{needsSearch,summary,focus:""},methods});
    assert.equal(result.kind,"reply");
    assert.equal(result.searchUsed,false);
    assert.deepEqual(result.sources,[]);
    if (needsSearch) assert.match(result.text,/本次未联网/);
    else assert.equal(result.text,summary);
  }
  assert.equal(external,0);
});

test("自动查链接先判断是否需联网，再读原文并追查，已提供的链接不计新增",async () => {
  const calls = [];
  const result = await run({input:{text:first,autoSearch:true},methods:{
    plan:async () => { calls.push("plan"); return {focus:text,needsSearch:true,queries:[]}; },
    inspect:async ({url}) => { calls.push(url); return {status:"ok",url,text}; },
    search:async () => { calls.push("search"); return {status:"ok",results:[{url:first},{url:second}]}; },
    assess:async ({round,pages}) => {
      calls.push("assess");
      return {findings:pages.map(p => positive(p.url)),queries:round===1 ? ["查找同款"] : []};
    }
  }});
  assert.deepEqual(calls,["plan",first,"assess","search",second,"assess"]);
  assert.equal(result.searchUsed,true);
  assert.equal(result.stats.verified,1);
  assert.match(result.text,/1 条新增独立样本/);
  assert.doesNotMatch(result.text,/本次调查关注|检索和核查记录共/);
});

test("自动模式缺少有效的检索判断时停止，不访问用户网址", async () => {
  let visits = 0;
  for (const needsSearch of [undefined,1,"false"]) {
    const result = await run({input:{autoSearch:true,text:first},plan:{needsSearch},
      methods:{inspect:()=>{visits++;},search:()=>{visits++;}}});
    assert.equal(result.kind,"error");
  }
  assert.equal(visits,0);
});
