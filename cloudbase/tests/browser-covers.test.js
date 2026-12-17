"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createReader } = require("../browser/server");
const { scan } = require("../browser/douyin");
const { createVisualReader,readVisuals } = require("../browser/vision");

const query="春风吹绿了树枝",root="https://www.douyin.com";
const search=root+"/search/"+encodeURIComponent(query);
const work=n=>root+"/video/"+(8100000000000+n);
const identity={threadId:"d".repeat(32),runId:"e".repeat(32),clientId:"f".repeat(32)};
const start={...identity,mode:"exact",query,urls:[],bodyOnly:false};
const done={status:"done",reason:"已查",candidates:[],results:[]};
const pause=()=>new Promise(resolve=>setImmediate(resolve));

test("planned searches record only executed terms, preserve separate cover excerpts and stop on useful material",async t=>{
  const calls=[];
  const sample={url:work(3),title:"公园一角",text:query};
  const page=Object.assign(new EventEmitter(),{url:()=>search});
  const reader=createReader({open:async()=>({page,close:async()=>{}}),
    read:async(_,args)=>{
      calls.push([args.query,args.mode,args.limit,typeof args.readVisuals]);
      if (args.query==="第一组") return done;
      return {...done,candidates:[{url:work(3),title:"公园一角"}],covers:[sample],coverStats:{seen:3,read:1,duplicates:1}};
    }});
  t.after(()=>reader.close());
  for (const patch of [{mode:"invalid"},{queries:[query,"擅自换词"]},{urls:[work(4)]}])
    assert.equal((await reader.request("start",{...start,...patch})).error,"invalid");
  await reader.request("start",start);
  await pause();
  const result=await reader.request("status",identity);
  assert.deepEqual(result.covers,[sample]);
  assert.deepEqual(result.queries,[query]);
  assert.deepEqual(result.coverStats,{seen:3,read:1,duplicates:1});
  assert.deepEqual(result.candidates,[]);
  assert.deepEqual(result.results,[]);
  await reader.request("cancel",identity);
  await reader.request("start",{...start,query:"第一组",mode:"explore",queries:["第一组",query,"无需继续"],urls:[work(2)]});
  await pause();
  const next=await reader.request("status",identity);
  assert.deepEqual(next.queries,["第一组",query]);
  assert.deepEqual(calls,[[query,"exact",3,"function"],["第一组","explore",30,"function"],[query,"explore",30,"function"]]);
});

test("a login resume keeps earlier cover counts and never restarts the keyword",async t=>{
  const page=Object.assign(new EventEmitter(),{url:()=>search});
  const calls=[];
  const reader=createReader({open:async()=>({page,close:async()=>{}}),read:async(_,args)=>{
    calls.push([args.query,args.resume,args.coverBudget]);
    return {...done,status:args.resume?"done":"login",
      covers:[{url:work(calls.length),title:"候选",text:"主图"+calls.length}],coverStats:{seen:1,read:1,duplicates:0}};
  }});
  t.after(()=>reader.close());
  await reader.request("start",start);await pause();
  assert.equal((await reader.request("status",identity)).status,"login");
  assert.equal(calls.length,1);
  await reader.request("resume",identity);await pause();
  const result=await reader.request("status",identity);
  assert.deepEqual(result.queries,[query]);
  assert.deepEqual(result.coverStats,{seen:2,read:2,duplicates:0});
  assert.equal(result.covers.length,2);
  assert.deepEqual(calls,[[query,false,12],[query,true,11]]);
});

test("cover capture accepts only the expected term, exact work ID and validated visible clip",async()=>{
  let reads=0,calls=0;
  const page={url:()=>search,screenshot:async()=>{reads++;return Buffer.from("identical")}};
  const read=createVisualReader(async()=>{calls++;return query;});
  const target={url:work(1),kind:"cover",position:"主图 1",clip:{x:1,y:1,width:200,height:100}};
  const request={url:search,query,targets:[target],validateTarget:async()=>true,coverHashes:new Set()};
  for (const url of [search+"?modal_id=123",search+"?item_id=123",search+"?aweme_id=123",work(1)]) {
    assert.deepEqual(await read({...page,url:()=>url},request),[]);
  }
  for (const patch of [{query:"其他词"},{targets:[{...target,url:"https://bad.example"}]},
    {targets:[{...target,kind:"frame"}]},{validateTarget:async()=>false}])
    assert.deepEqual(await read(page,{...request,...patch}),[]);
  assert.equal(reads,0);
  assert.equal((await read(page,request))[0].text,query);
  assert.equal((await read(page,{...request,targets:[{...target,url:work(2)}]}))[0].duplicate,true);
  assert.equal(calls,1);
});

// Opt-in native integration: JANUS_TEST_VISION=1 node --test cloudbase/tests/browser-covers.test.js
// All requests are intercepted in an isolated browser. No platform, login or model is needed.
test("macOS Vision reads different public cover crops across viewports and skips exact image duplicates",{
  skip:process.platform!=="darwin" || process.env.JANUS_TEST_VISION!=="1"
},async t=>{
  const {chromium}=require("../browser/node_modules/playwright-core");
  const browser=await chromium.launch({channel:"chrome",headless:true,chromiumSandbox:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1050,height:620},serviceWorkers:"block"});
  const page=await context.newPage(), requests=[];
  const image=(label,bg="white")=>{
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="460" height="140"><rect width="100%" height="100%" fill="'+bg+'"/><text x="15" y="88" font-family="PingFang SC" font-size="46" fill="black">'+label+'</text></svg>';
    return '<img src="data:image/svg+xml;base64,'+Buffer.from(svg).toString("base64")+'"/>';
  };
  const makeCard=(n,label,bg)=>'<article data-e2e="search-video-card"><a href="'+work(n)+'">'+image(label,bg)+'</a><div data-e2e="search-title">公园随拍</div></article>';
  const grid='<section data-e2e="search-list" style="display:grid;grid-template-columns:480px 480px;row-gap:240px">'+
    makeCard(1,"雨后天晴")+makeCard(2,query)+makeCard(3,query)+
    '<aside>'+makeCard(5,"不应读取")+'</aside>'+makeCard(4,query,"#fff4cd")+'</section>';
  await context.route("**/*",route=>{
    const url=route.request().url();
    if (url!==search && ![work(1),work(2),work(3),work(4)].includes(url)) return route.abort();
    requests.push(url);
    const body=url===search?grid:"<h1>原页文案</h1>";
    return route.fulfill({status:200,contentType:"text/html; charset=utf-8",body});
  });
  const result=await scan(page,{mode:"exact",query,bodyOnly:true,limit:3,readVisuals});
  assert.equal(result.status,"done",JSON.stringify(result));
  assert.deepEqual(result.coverStats,{seen:4,read:3,duplicates:1});
  assert.deepEqual(result.covers.map(c=>[c.url,c.text]),[[work(1),"雨后天晴"],[work(2),query],[work(4),query]]);
  assert.deepEqual(requests,[search,work(2),work(4)]);
  assert.deepEqual(result.results.map(r=>r.text),["原页文案","原页文案"]);
  assert.doesNotMatch(JSON.stringify(result),/不应读取|clip|digest|base64/);
});
