"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const {scan}=require("../browser/douyin");
const {readVisuals}=require("../browser/vision");
const {cleanReport}=require("../functions/expandAgent/browser");

const root="https://www.douyin.com";
const query="春风吹绿了树枝";
const search=root+"/search/"+encodeURIComponent(query);
const work=n=>root+"/video/"+(7800000000000+n);
const card=n=>({url:work(n),title:"街景",clip:{x:10,y:n*50,width:120,height:50}});
const row=(text,n)=>({text,time:"昨天",position:"评论 "+n});

// Bound the input exactly as the rendered-page reader does. No platform,
// cookie, model or external search API is involved in these ranking tests.
function fixture(captions,makeWork=()=>({})) {
  const visits=[],reads=[];
  let url;
  const page={
    url:()=>url, waitForTimeout:async()=>{},
    goto:async link=>{visits.push(url=link);return {status:()=>200};},
    evaluate:async(_,args)=>args.search?{state:"cards",cards:captions.map((_,n)=>card(n))}:
      {state:"work",result:{url,title:"正文",text:"正文",time:"",comments:[],...makeWork(url,args)}}
  };
  const read=async(_,args)=>{
    const target=args.targets[0];
    if (!await args.validateTarget(target)) throw Error("unbound target");
    reads.push(target.url);
    return [{...target,text:captions.find((_,n)=>work(n)===target.url)}];
  };
  return {page,visits,reads,run:patch=>scan(page,{query,mode:"explore",random:()=>0,readVisuals:read,...patch})};
}

test("单次检索保留同字主图来源，详情优先不同的相关作品，普通推荐不挤掉其余搜索命中",async()=>{
  const captions=[query,query,query,"春风吹绿了街灯","春风吹绿了屋顶","无关图像"];
  const f=fixture(captions);
  const result=await f.run();
  assert.deepEqual(result.queries,[query]);
  assert.deepEqual(f.visits,[search,work(0),work(3),work(4)]);
  assert.deepEqual(result.covers.map(c=>c.text),captions);
  assert.deepEqual(result.coverStats,{seen:6,read:6,duplicates:0});
  assert.doesNotMatch(JSON.stringify(result),/verified|clip|base64/);
  const g=fixture(captions,(url,{includeLinks})=>includeLinks && url===work(0)?{related:[
    {url:work(7),title:"同系列",relation:"series"},{url:work(8),title:"其他推荐",relation:"recommendation"}]}:{});
  await g.run();
  assert.deepEqual(g.visits,[search,work(0),work(3),work(7)]);
  const exact=fixture([...captions,query+"的另一面"]);
  await exact.run({mode:"exact",urls:[work(8)]});
  assert.deepEqual(exact.visits,[search,work(0),work(6),work(1)]);
});

test("不同作品的前五条优先保留新表达和回复，位置和时间保持原样，站内文字不作独立命中",async()=>{
  const shared="车窗被春雨盖上了一层邮戳";
  const alternative="长椅上的时刻表也长出了嫩芽";
  const reply={text:"被风翻过的车票背面就是下一站",position:"评论 4 · 回复 1",time:"今天 12:08"};
  const f=fixture([query,query+"了"],url=>({comments:url===work(0)?
    [row("哈哈哈哈哈",1),row("赶紧点赞关注我",2),row(query,3),row(shared,4),reply,
      row(shared+"！",5),row("不应外传的凭证",6),row("玻璃亭装着去年的雨",7),
      row("车轮把长街卷进了地图",8),row(alternative,9)]:
    [row(shared,1),row("人行道是车站的书签",2),row("迟到的列车在花丛里绕弯",3),
      row("我在车票里藏了一片森林",4),row("小巷里还有另一种锣声",5),row("墙上的灯光会织毛衣",6)]}));
  const result=await f.run();
  const [a,b]=result.results;
  assert.equal(result.status,"done");
  assert.deepEqual(a.comments.find(c=>c.position===reply.position),reply);
  assert.ok(a.comments.slice(0,5).some(c=>c.text===alternative && c.position==="评论 9"));
  assert.ok(a.comments.slice(0,5).some(c=>c.text===reply.text));
  assert.ok(!a.comments.slice(0,5).some(c=>/关注|哈哈/.test(c.text) || c.text===query));
  assert.equal(a.comments.filter(c=>c.text.includes(shared)).length,1);
  assert.equal(b.comments[5].text,shared);
  assert.deepEqual(cleanReport(result,false,false,false,"explore").results,result.results);
  assert.doesNotMatch(JSON.stringify(result),/凭证|verified/);
});

test("主图识别失败或登录后不重试同一批截图，也不超出整个任务的十二次预算",async()=>{
  const attemptedCovers=new Set();
  const f=fixture(Array.from({length:12},()=>query));
  const failed=await f.run({attemptedCovers,readVisuals:async()=>{throw Error("OCR unavailable");}});
  assert.equal(attemptedCovers.size,12);
  assert.equal(failed.coverStats,undefined);
  const resumed=fixture([query,"春风吹绿车票"]);
  await resumed.page.goto(search);
  await resumed.run({attemptedCovers,resume:true});
  assert.deepEqual(resumed.reads,[]);
  assert.equal(resumed.visits.filter(url=>url===search).length,1);
  const restricted=fixture([query,query]);
  restricted.page.goto=async url=>({status:()=>url===search?403:200});
  restricted.page.url=()=>search;
  const result=await restricted.run({urls:[work(8)]});
  assert.equal(result.status,"restricted");
  assert.deepEqual(result.results,[]);
  assert.deepEqual(restricted.reads,[]);
});

// JANUS_TEST_VISION=1 exercises the real browser and local Vision process.
// All requests are intercepted. The test only supplies generated SVG text.
test("同卡片双链接的主图可本机核读，回复配图与评论各自保留原位，刷新后的旧图作废",{
  skip:process.platform!=="darwin" || process.env.JANUS_TEST_VISION!=="1"
},async t=>{
  const {chromium}=require("../browser/node_modules/playwright-core");
  const browser=await chromium.launch({channel:"chrome",headless:true,chromiumSandbox:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1100,height:740},serviceWorkers:"block"});
  const page=await context.newPage(), requests=[];
  const image=label=>{
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="460" height="140"><rect width="100%" height="100%" fill="white"/><text x="15" y="88" font-family="PingFang SC" font-size="46" fill="black">'+label+'</text></svg>';
    return '<img src="data:image/svg+xml;base64,'+Buffer.from(svg).toString("base64")+'"/>';
  };
  const tile=(n,label)=>'<article data-e2e="search-video-card"><a href="'+work(n)+'"><div data-e2e="search-title">公园随拍</div></a>'+
    '<a href="'+work(n)+'?from=feed">'+image(label)+'</a></article>';
  const grid='<section data-e2e="search-list">'+tile(0,"雨后天晴")+tile(1,query)+'</section>';
  const detail='<h1>公园随拍</h1><section data-e2e="comment-list"><div data-e2e="comment-item">'+
    '<div data-e2e="comment-content">树枝是什么颜色</div><div data-e2e="comment-reply-item">'+
    '<div data-e2e="comment-content" id="reply">请看这张图的树荫</div><div data-e2e="comment-image">'+image("夏日树荫")+
    '</div></div></div><div data-e2e="comment-item"><div data-e2e="comment-content">另一条留言</div></div></section>';
  await context.route("**/*",route=>{
    const url=route.request().url();
    if (![search,work(1)].includes(url)) return route.abort();
    requests.push(url);
    return route.fulfill({status:200,contentType:"text/html; charset=utf-8",body:url===search?grid:detail});
  });
  const output=await scan(page,{mode:"explore",query,readVisuals});
  assert.equal(output.status,"done");
  assert.deepEqual(requests,[search,work(1)]);
  assert.deepEqual(output.covers.map(r=>[r.url,r.text]),[[work(0),"雨后天晴"],[work(1),query]]);
  const [detailRow]=output.results;
  assert.equal(detailRow.comments.find(c=>c.text==="请看这张图的树荫").position,"评论 1 · 回复 1");
  assert.deepEqual(detailRow.visuals,[{kind:"commentImage",position:"评论 1 · 回复 1 配图 1",text:"夏日树荫"}]);
  assert.doesNotMatch(JSON.stringify(output),/clip|base64|data:image/);
  const moved=await scan(page,{mode:"explore",urls:[work(1)],readVisuals:async(p,{targets})=>{
    await p.locator("#reply").evaluate(el=>el.textContent="另一条回复");
    return [{...targets[0],text:"不能错绑"}];
  }});
  assert.equal(moved.status,"done");
  assert.doesNotMatch(JSON.stringify(moved),/不能错绑/);
});
