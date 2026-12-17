"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {scan,sampleComments}=require("../browser/douyin");
const {createBudget}=require("../browser/budget");
const url="https://www.douyin.com/video/7310000000000000000";
const body="小镇展览的记录";
const row=(i,text="展出作品序号"+i)=>({text,time:"昨天",position:"评论 "+i});
const view=comments=>({state:"work",result:{url,title:body,text:body,comments,time:""}});
const batches=(from,count=10)=>Array.from({length:count},(_,i)=>row(i+from));
const options={url,samePage:()=>true,query:"展览"};

test("重叠窗口只计算安全可见的不同评论，保留后续批次的高价值回复，回传至多十条",async()=>{
  for (const limit of [50,100]) {
    const seen=[];
    let cursor=1;
    const page={waitForTimeout:async()=>{},evaluate:async(_,args)=>{
      if (args.advanceComments) {cursor+=8;return {state:"advanced"};}
      const rows=batches(cursor,args.commentLimit);
      return view(rows.map(r=>r.position==="评论 13"?row(13,"联系方式 12345678"):
        r.position==="评论 26"?{...r,position:"评论 25 · 回复 1",text:"小镇把整条小河都装进了画框里"}:r));
    }};
    const sampled=await sampleComments(page,view(batches(1)),{...options,limit,onSample:s=>seen.push(s)});
    assert.equal(sampled.result.comments.length,10);
    assert.ok(sampled.result.comments.some(c=>c.position==="评论 25 · 回复 1"));
    assert.deepEqual(seen,[{comments:Math.min(limit,99),images:0}]);
    assert.doesNotMatch(JSON.stringify(sampled),/联系方式|12345678|verified/);
  }
});

test("登录、验证、正文变化、取消与超时立即停止，不将错页评论拼回原页",async()=>{
  for (const change of [{state:"login"},{state:"challenge"},view([row(4)])]) {
    if (change.result) change.result.text="另一件作品";
    const page={waitForTimeout:async()=>{},evaluate:async(_,args)=>args.advanceComments?{state:"advanced"}:change};
    const sampled=await sampleComments(page,view([row(1)]),options);
    assert.equal(sampled.state,change.result?"mismatch":change.state);
    assert.equal(sampled.result,undefined);
  }
  let read=0;
  const page={evaluate:()=>{read++;return {state:"finished"};}};
  const sampled=await sampleComments(page,view([row(1)]),{...options,deadline:Date.now()-1});
  assert.equal(sampled.result.comments.length,1);
  assert.equal(read,0);
  await assert.rejects(sampleComments(page,view([row(1)]),{...options,signal:AbortSignal.abort()}),{name:"AbortError"});
  assert.equal(read,0);
});

test("实际 scan 仅在开启评论的探索任务抽样，动态位置不覆盖，空窗口按时结束",async()=>{
  for (const bodyOnly of [true,false]) {
    let turns=0;
    const page={url:()=>url,waitForTimeout:async()=>{},goto:async()=>({status:()=>200}),
      evaluate:async(_,args)=>{
        if (args.advanceComments) {
          turns++;
          return {state:"advanced"};
        }
        return view(bodyOnly?[]:[row(1,turns?"晚钟落在小河里":"松果收在午后的口袋里")]);
      }};
    const result=await scan(page,{urls:[url],mode:"explore",bodyOnly,budget:createBudget().group("")});
    assert.equal(result.status,"done");
    assert.equal(result.coverage.comments,bodyOnly?0:2);
    assert.equal(turns,bodyOnly?0:3);
    assert.deepEqual(result.results[0].comments.map(c=>c.position).sort(),bodyOnly?[]:["评论 1","评论 2"]);
  }
});

// A real layout engine can distinguish text below the scroller from a
// painted line. The ephemeral context fulfils the synthetic page locally,
// with offline networking and no persistent profile or platform account.
let chromium;
try { ({chromium}=require("../browser/node_modules/playwright-core")); } catch {}
test("离线页面只打开当前作品的评论，分批滚动，逐条定位可见配图并核对遮挡和归属",
  {skip:!chromium || process.env.JANUS_TEST_VISION!=="1"},async t=>{
  let browser;
  try {browser=await chromium.launch({channel:"chrome",headless:true,chromiumSandbox:true,args:["--disable-background-networking"]});}
  catch (err) {
    if (/not found|doesn't exist/i.test(err.message)) return t.skip("未安装 Chrome");
    throw err;
  }
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width:850,height:650}});
  const pic='<img width="112" height="84" src="data:image/svg+xml,%3Csvg%20width=%22112%22%20height=%2284%22%20xmlns=%22http://www.w3.org/2000/svg%22%3E%3Crect%20width=%22112%22%20height=%2284%22%20fill=%22black%22/%3E%3C/svg%3E">';
  const entries=Array.from({length:16},(_,i)=>
    '<div data-e2e="comment-level-1" style="min-height:60px">'+
    '<a href="/user/test">测试昵称</a><span data-e2e="comment-content">展品'+i+
    '<span style="display:none">隐藏逸文</span></span><time>昨天</time>'+
    (i===6?'<div data-e2e="comment-image">'+pic+'</div><div data-e2e="comment-avatar">'+pic+'</div>':"")+
    (i===8?'<div data-e2e="comment-level-2"><span data-e2e="comment-content">纸上的船头露出半个下午</span></div>':"")+'</div>').join("");
  const html='<meta charset=utf-8><h1>'+body+'</h1>'+
    '<button aria-label="查看评论" onclick="document.querySelector(\'section\').hidden=false">查看</button>'+
    '<section data-e2e="comment-list" hidden style="height:280px;overflow:auto">'+entries+
    '<div data-video-id="7310000000000000001"><div data-e2e="comment-level-1">别处的留言</div></div></section>'+
    '<div data-e2e="recommend-list"><div data-e2e="comment-list"><div data-e2e="comment-item"><div data-e2e="comment-content">推荐内容</div></div></div></div>';
  await page.route("**/*",route=>route.request().url()===url?
    route.fulfill({contentType:"text/html; charset=utf-8",body:html}):route.abort());
  await page.goto(url);
  const counts=[],targets=[];
  let readPage;
  const local={
    url:()=>url,goto:async()=>({status:()=>200}),
    evaluate:async(fn,args)=>{readPage=fn;return page.evaluate(fn,args);},
    waitForTimeout:()=>page.waitForTimeout(20)
  };
  const skipped=await scan(local,{urls:[url],bodyOnly:true,mode:"explore"});
  assert.equal(skipped.results[0].comments.length,0);
  assert.equal(await page.locator("section").isVisible(),false);
  const args={url,explore:true,commentsOnly:true};
  const opening=await page.evaluate(readPage,{...args,reveal:true});
  assert.equal(opening.state,"waiting");
  const first=await page.evaluate(readPage,args);
  assert.ok(first.result.comments.length>=3 && first.result.comments.length<7);
  const sampled=await sampleComments(local,first,{...options,visual:true,maxVisuals:2,onSample:n=>counts.push(n),
    readVisuals:async(_,args)=>{
      for (const target of args.targets) {
        assert.equal(await args.validateTarget(target),true);
        targets.push(target.position);
      }
      return args.targets.map(t=>({...t,text:"配图中的留言"}));
    }});
  assert.equal(sampled.state,"work");
  assert.deepEqual(targets,["评论 7 配图 1"]);
  assert.deepEqual(counts,[{comments:17,images:1}]);
  assert.equal(sampled.result.comments.length,10);
  assert.ok(sampled.result.comments.some(r=>r.position==="评论 9 · 回复 1"));
  assert.equal(sampled.result.visuals[0].position,"评论 7 配图 1");
  assert.doesNotMatch(JSON.stringify(sampled.result),/测试昵称|隐藏逸文|别处的留言|推荐内容|clip|base64/);
  await page.evaluate(()=>document.querySelector('section').innerHTML='<div data-e2e="comment-status">登录后查看评论</div>');
  assert.equal((await page.evaluate(readPage,args)).state,"login");
});
