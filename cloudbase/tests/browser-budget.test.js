"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter}=require("node:events");
const {createBudget}=require("../browser/budget");
const {createReader}=require("../browser/server");
const {scan}=require("../browser/douyin");
const song="远山灯影",query=encodeURIComponent(song);
const work=i=>"https://www.douyin.com/video/"+(800000000000+i);
const id={threadId:"d".repeat(32),runId:"e".repeat(32),clientId:"f".repeat(32)};
const wait=()=>new Promise(resolve=>setImmediate(resolve));

test("不同名称共用基础预算，空结果不占用未访问的名额，跨词不重查同一作品",()=>{
  const b=createBudget();
  for(let i=0;i<3;i++) {
    const g=b.group(song+i,3-i);
    if(i===1)continue;
    for(let n=0;n<100;n++) {
      g.preview(n);
      if(g.enter(n))g.observe({text:song+i+"的不同演出版本"+n});
    }
  }
  assert.equal(b.opened.size,20);
  assert.equal(b.captured.size,50);
  assert.equal(b.group(song).enter(21),false);
});

test("重复、无关和泛泛回复不追加，登录重读同页不扣名额",()=>{
  const b=createBudget(),g=b.group(song);
  for(let i=1;i<=4;i++) {
    assert.ok(g.enter(i));
    assert.equal(g.enter(i),false);
    assert.ok(g.enter(i,true));
    g.observe({text:"无关的内容",comments:[{text:"画面如浮云般掠过海岸线"+i}]});
  }
  assert.equal(g.stale,true);assert.equal(g.enter(5),false);
  assert.equal(g.allowance,20);assert.equal(g.comments,50);
  assert.equal(b.opened.size,4);
  const other=b.group(song);
  for (let i=0;i<2;i++) {
    assert.ok(other.enter(20+i));
    other.observe({text:song,comments:[{text:"点赞点赞点赞点赞"},{text:"风铃声响起时镜头已经移到云端"}]});
  }
  assert.equal(other.allowance,18); // 16 launch slots + 2 for one new observation
  assert.equal(other.comments,100);
});

test("同一主题出现多条新的可核对配字时仍有本机硬上限",()=>{
  const b=createBudget(),g=b.group(song);
  for (let n=0;n<125;n++) {
    if(g.preview(n))g.cover(song+"海面上出现新的灯船"+n);
    if(g.enter(n))g.observe({text:song,visuals:[{text:"灯塔旁的船舱亮起新的灯光"+n}]});
  }
  assert.equal(g.visits,30);assert.equal(g.images,100);
  assert.equal(b.group(song).capacity,0);
});

// The fake page returns only rendered observation records. Exercise the
// actual scanner, owner-bound local job, and small report passed to the UI.
function fixture(n,gate){
  const page=Object.assign(new EventEmitter(),{visited:[],current:"",url(){return this.current;},
    async goto(url){this.current=url;this.visited.push(url);return {status:()=>200};},
    async waitForTimeout(){},
    async evaluate(fn,opts){
      if(opts.search)return {state:"cards",cards:Array.from({length:n},(_,i)=>({url:work(i),title:song+"音乐现场"+i}))};
      if(this.current===gate)return {state:"challenge"};
      const i=this.visited.length;
      return {state:"work",result:{url:this.current,title:song,text:song+"场景介绍"+i,comments:[
        {position:"评论 1",time:"",text:"岸边摇曳的灯火映照着孤帆"+i}]}};
    }});
  return page;
}

test("贯穿助手和实际采样循环，能看超过三件作品，云端仅收到有限摘选",async t=>{
  const page=fixture(42);
  const reader=createReader({open:async()=>({page,close:async()=>{}})});
  t.after(()=>reader.close());
  await reader.request("start",{...id,query:song,mode:"explore",textOnly:true,urls:[]});await wait();
  const out=await reader.request("status",id);
  assert.equal(out.status,"done");
  assert.equal(page.visited[0],"https://www.douyin.com/search/"+query);
  assert.equal(page.visited.length,31);
  assert.deepEqual(out.coverage,{works:30,comments:30,frames:0});
  assert.equal(out.results.length,6);assert.ok(out.candidates.length<=12);
});

test("站点要求验证或到达任务时限，保留已经查到的内容并停止访问",async()=>{
  const page=fixture(18,work(5)),args={mode:"explore",query:song,limit:30,textOnly:true,random:()=>0};
  const r=await scan(page,{...args,budget:createBudget().group(song)});
  assert.equal(r.status,"restricted");assert.equal(r.coverage.works,5);
  assert.equal(page.visited.at(-1),work(5));
  const stopped=fixture(18);
  const o=await scan(stopped,{...args,deadline:Date.now()-1,budget:createBudget().group(song)});
  assert.equal(o.status,"failed");assert.equal(stopped.visited.length,0);
});
