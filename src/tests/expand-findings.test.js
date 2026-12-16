"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {page,tick}=require("./expand-page");
const runId="a".repeat(32), other="b".repeat(32), thread={id:"1".repeat(32),status:"done",model:"deepseek",title:"本轮"};
const model={id:"deepseek",label:"DeepSeek",model:"deepseek-flash",web:true,vision:true,imageSearch:true};
const cap={ok:true,version:"expand-v1",web:true,searchMode:"auto",models:["deepseek","gpt"],
  modelOptions:[model,{id:"gpt",web:true,vision:true}]};
const question={role:"member",runId,text:"找类似图"};
const valid="data:image/jpeg;base64,b2s=", wrong="data:image/webp;base64,ZWQ=";
const original={kind:"original",verified:true,title:"作品一",platform:"站点甲",url:"https://site.test/a",publishedAt:"2026-03-08",
  relation:"同款",engine:"image",imageComparison:{relation:"variant",seedIndex:1,reason:"文字位置不同"},
  imageUrl:"https://pixel.test/track",evidenceIndex:1,evidenceRunId:runId};
const pending={kind:"pending",title:"待核页面",url:"https://news.test/b",engine:"x",checkedAt:"12月13日"};
const reply={role:"reply",kind:"reply",runId,needsSearch:true,discovery:true,text:"调查全文",sources:[pending,null,original],
  checks:[{stage:"search",engine:"x",status:"hit",query:"附近活动"},{stage:"inspect",status:"restricted",query:"候选页"}]};
const requests=(p,name)=>p.calls.filter(v=>v.data.action===name).map(v=>v.data);

async function fixture({messages=[question,reply],images=()=>({ok:true,images:[wrong,valid]}),options=cap,submit}={}){
  const p=page(async event=>{
    switch(event.action) {
      case "capabilities":return options;
      case "expand_list":return {ok:true,messages:[]};
      case "list":return {ok:true,threads:[thread]};
      case "get":return {ok:true,thread,messages};
      case "attachments":return images();
      case "submit":return submit ? submit(event) : {ok:false,error:"quota"};
      default:return {ok:false};
    }
  });
  await p.mount();
  if(messages.length){p.act("open","v1-"+thread.id);await tick();}
  return p;
}

test("latest findings use exact authorized image index once, retain original feedback keys and fold the report",async()=>{
  const p=await fixture();
  const body=p.transcript();
  assert.match(body,/核实了 1 条新增样本.*访问受限 1.*原页证据图.*已核实原帖.*以图搜图.*作品一.*发布于 2026-03-08.*查看原帖.*可能是变体.*文字位置不同/s);
  assert.match(body,/class="ex-summary"><summary>.*调查全文.*其他来源与原页.*X 线索.*检索记录/s);
  assert.ok(body.includes(valid));
  assert.ok(!body.includes(wrong));
  assert.doesNotMatch(body,/pixel\.test/);
  assert.ok(body.includes('data-ex="keep" data-value="'+runId+':2"'));
  p.act("evidence",runId+":1");
  assert.equal(p.el("img").src,valid);
  p.act("evidence",other+":0");
  assert.equal(p.el("img").src,valid);
  p.act("continue",runId+":2");
  assert.equal(p.el("ex-attachments").innerHTML.includes("作品一"),true);
  assert.deepEqual(requests(p,"attachments"),[{action:"attachments",runId,evidence:true}]);
  p.act("new");
  assert.equal(p.el("img").src,undefined);
  assert.equal(p.store.size,0);
});

test("pending entries highlight a readable quote before OCR and inaccessible previews",async()=>{
  const content="活动临时改到西门。";
  const clear={...original,kind:"pending",relation:"待复核",verified:false,title:"阅读页",
    evidence:content+"\n原页配图文字（待人工复查）"+ "近景".repeat(90)};
  const imagesOnly={...clear,evidence:"原页配图文字（待人工复查）招牌",title:"仅图",evidenceIndex:0,url:"https://site.test/b"};
  const p=await fixture({messages:[question,{...reply,sources:[pending,imagesOnly,clear]}]});
  const body=p.transcript();
  assert.ok(body.indexOf("阅读页")<body.indexOf("仅图"));
  assert.match(body,/class="ex-excerpt">活动临时改到西门。<\/p>\s*<details><summary>原文与关联依据<\/summary>/);
  assert.ok(body.includes(clear.evidence));
  assert.ok(body.includes('data-ex="keep" data-value="'+runId+':2"'));
});

test("a second readable quotation precedes the supplied seed without inflating new findings",async()=>{
  const second={...original,kind:"duplicate",verified:false,relation:"待判定",title:"另一段报道",evidence:"引用原话"};
  const seed={kind:"seed",title:"已提供的链接",url:"https://site.test/seed"};
  const p=await fixture({messages:[question,{...reply,sources:[seed,second]}]});
  const body=p.transcript();
  assert.ok(body.indexOf("另一段报道")>=0 && body.indexOf("另一段报道")<body.indexOf("已提供的链接"));
  assert.match(body,/暂无核实的新增样本/);
  assert.doesNotMatch(body,/待判定/);
});

test("wrong run, bad slot, external image and incomplete history never initiate remote image loads",async()=>{
  for(const [member,source] of [[question,{...original,evidenceRunId:other}],[question,{...original,evidenceIndex:3}],
    [{...question,runId:other},original],[question,{...original,url:"javascript:alert(1)"}]]){
    const p=await fixture({messages:[member,{...reply,sources:[source]}]});
    assert.deepEqual(requests(p,"attachments"),[]);
    assert.doesNotMatch(p.transcript(),/src="https?:|href="javascript:|data-ex="evidence"/);
  }
  const p=await fixture({messages:[question,reply,{...question,runId:other},{...reply,runId:other,sources:[]}]});
  assert.deepEqual(requests(p,"attachments"),[]);
  const q=await fixture({images:()=>({ok:true,images:[wrong,"https://pixel.test/tracker"]})});
  assert.doesNotMatch(q.transcript(),/pixel\.test|data:image/);
  assert.match(q.transcript(),/作品一.*查看证据原图/s);
});

test("a stale evidence response is discarded on new conversation or member switch",async()=>{
  for(const mode of ["new","user"]){
    let finish;
    const p=await fixture({images:()=>new Promise(resolve=>{finish=resolve;})});
    assert.match(p.transcript(),/正在读取证据图/);
    if(mode==="new")p.act("new");
    else{p.ui.setUser("tester-2");p.ctx.currentUser={uid:"tester-2"};await p.mount();}
    finish({ok:true,images:[wrong,valid]});await tick();
    assert.doesNotMatch(p.transcript(),/data:image|作品一/);
    p.act("evidence",runId+":1");
    assert.equal(p.el("img").src,undefined);
  }
});

test("only catalog-owned local seed keys are eligible for visual comparison",async()=>{
  for(const [slot,id,key,allowed] of [[1,"RAD-075","rad-075-01",true],[1,"DOM-7","rad-075-01",false],
    [2,"RAD-075","rad-075-01",false],[1,"RAD-075","not-an-asset",false]]){
    const p=await fixture({messages:[question,{...reply,seedImages:[{id,key,slot}]}]});
    assert.equal(p.transcript().includes("放大目录参考图"),allowed);
    if(allowed)assert.match(p.transcript(),/目录参考 · RAD-075.*查看目录.*原页证据图/s);
  }
});

test("model visual associations and pending X links never become verified samples",async()=>{
  const row={...pending,engine:"image",previewUrl:"https://preview.test/t",title:"<img src=x>",
    imageComparison:{relation:"same",seedIndex:0,reason:"<script>"}};
  const p=await fixture({messages:[question,{...reply,sources:[row,pending]}]});
  assert.match(p.transcript(),/2 条线索待复核.*新增 0.*&lt;img src=x&gt;.*referrerpolicy="no-referrer">查看检索配图（待核）.*画面相同.*&lt;script&gt;.*X 线索/s);
  assert.doesNotMatch(p.transcript(),/已核实原帖|查看原帖|<script>|<img src=x|参考图 0|src="https:/);
  const a=await fixture({messages:[question,{...reply,sources:[original,{...original,url:"https://site.test/c"}],stats:{verified:1}}]});
  assert.match(a.transcript(),/核实了 1 条新增样本/);
});

const add=async p=>{p.ui.attach({files:[{type:"image/jpeg",data:valid,size:40}]});await tick();};
const check=p=>{const el=p.el("ex-image-search");el.checked=true;el.events.change();};
test("uploaded image search is opt-in per attachment set, conversation and model",async()=>{
  const p=await fixture({messages:[]});
  const hidden=()=>p.el("ex-image-consent").hidden, enabled=()=>p.el("ex-image-search").checked;
  assert.ok(hidden());
  await add(p);
  assert.ok(!hidden()&&!enabled());
  assert.match(p.el("ex-image-scope").textContent,/上传的图片联网搜图/);
  check(p);assert.ok(enabled());
  await add(p);assert.ok(!enabled());
  check(p);p.act("remove","1");assert.ok(!enabled());
  check(p);p.act("choose","gpt");assert.ok(hidden()&&!enabled());
  p.act("choose","deepseek");assert.ok(!hidden()&&!enabled());
  check(p);p.act("choose","deepseek");assert.ok(!enabled());
  check(p);p.act("send");await tick();
  assert.equal(requests(p,"submit")[0].searchUploadedImages,true);
  assert.ok(!enabled());
  p.draft("再试一次");p.act("send");await tick();
  assert.equal("searchUploadedImages" in requests(p,"submit")[1],false);
});

test("consent is revoked for offline and text-only instructions, incapable providers and pending sends",async()=>{
  const p=await fixture({messages:[]});await add(p);
  for(const text of ["请勿联网","不用以图搜图","只查文字","不要用我的上传图","别搜图","只按关键词搜索","do not search"]){
    p.draft("找同类样本");check(p);
    assert.ok(p.el("ex-image-search").checked);
    p.draft(text);
    assert.equal(p.el("ex-image-consent").hidden,true,text);
    check(p);p.act("send");await tick();
    assert.equal("searchUploadedImages" in requests(p,"submit").at(-1),false,text);
  }
  for(const options of [{...cap,searchMode:undefined},{...cap,web:false},{...cap,modelOptions:[{...model,imageSearch:false}]}]){
    const q=await fixture({messages:[],options});await add(q);
    assert.ok(q.el("ex-image-consent").hidden);
  }
  let finish;
  const r=await fixture({messages:[],submit:()=>new Promise(resolve=>{finish=resolve;})});
  await add(r);check(r);r.act("send");await tick();
  assert.ok(r.el("ex-image-search").disabled);
  assert.ok(r.el("expand-input").disabled);
  finish({ok:false,error:"quota"});await tick();
  assert.equal(r.el("ex-image-search").checked,false);
});
