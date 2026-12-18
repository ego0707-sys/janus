"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {page,tick}=require("./expand-page");

const thread={id:"1".repeat(32),status:"done",model:"deepseek",title:"本轮"};
const runId="a".repeat(32), nextId="b".repeat(32);
const work="https://www.douyin.com/video/6100000000000000012", note="https://www.douyin.com/note/6200000000000000034";
const model={id:"deepseek",label:"DeepSeek",model:"example",revision:"c".repeat(64),vision:true,web:true,imageSearch:true};
const task={mode:"explore",query:"码头 渡轮",urls:[]};
const question={role:"member",text:"找找其他表达",model:model.id,runId};
const reply={role:"reply",kind:"reply",runId,text:"未能核实",needsSearch:true,discovery:true,
  requestedModel:model.id,requestedVersion:model.model,browserTask:task};
const files=["YQ==","Yg==","Yw=="].map(key=>({type:"image/png",size:1,data:"data:image/png;base64,"+key}));
const prompt="巡查抖音截图，筛选值得追查的线索";
const shots=[{kind:"search"},{kind:"work",url:work},{kind:"comments",url:note}];
const uploaded={...question,text:prompt,runId:nextId,hasImage:true,stationReview:{shots:[
  {...shots[0],imageIndex:0},shots[1],{...shots[2],imageIndex:1}
]}};
const reviewed={...reply,runId:nextId,text:"筛出了待核内容。",sources:[],stationReview:{
  status:"partial",query:"渡轮又出发了",
  items:[
    {shotIndex:0,kind:"candidate",text:"山谷里的灯塔",position:"图 1 · 封面 2",url:work},
    {shotIndex:1,kind:"work",text:"被丢弃的画面",position:"图 2 · 正文 1",url:work},
    {shotIndex:2,kind:"comment",text:"渡轮又出发了\n松涛响起来了",position:"图 3 · 回复 2",url:note,reason:"原话待核"}
  ],
  checks:[{shotIndex:0,status:"hit"},{shotIndex:1,status:"restricted",reason:"请裁掉登录信息"},
    {shotIndex:2,status:"hit"}]
}};
const calls=(p,name)=>p.calls.filter(v=>v.data.action===name).map(v=>v.data);
async function open({messages=[question,reply],request=()=>undefined}={}){
  const p=page(async event=>{
    const data=await request(event);
    if (data) return data;
    switch(event.action) {
      case "capabilities":return {ok:true,version:"expand-v1",web:true,searchMode:"auto",models:[model.id],
        modelOptions:[model],stationReview:true};
      case "expand_list":return {ok:true,messages:[]};
      case "list":return {ok:true,threads:[thread]};
      case "get":return {ok:true,thread,messages};
      case "attachments":return {ok:true,images:[files[0].data,files[2].data]};
      default:return {ok:false};
    }
  });
  await p.mount();
  p.act("open","v1-"+thread.id);
  await tick();
  return p;
}

test("旧任务和服务能力均不能启用设备接管、手动巡查或替换普通提问",async()=>{
  const p=await open();
  assert.doesNotMatch(p.transcript(),/换设备继续|巡查截图|带回结果|更多核查方式|站内核查|browser-|collect-/);
  assert.equal(p.ui.continueReview,undefined);
  const text="查阅其他公开页面";
  p.draft(text);
  for (const a of ["browser-transfer","browser-station","browser-collect","collect-add"]) p.act(a,runId);
  await tick();
  assert.equal(p.el("expand-input").value,text);
  assert.equal(calls(p,"submit").length,0);
  assert.equal(calls(p,"attachments").length,0);
  p.act("send");await tick();
  const [submitted]=calls(p,"submit");
  assert.equal(submitted.text,text);
  assert.equal(submitted.stationReview,undefined);
  assert.equal(submitted.useBrowserReport,undefined);
  assert.doesNotMatch(JSON.stringify(p.calls),/handoff|saveBrowserReport/);
});

test("历史截图按服务器保留下标归属，丢弃的图和异轮图片不可放大",async()=>{
  const p=await open({messages:[uploaded,reviewed]});
  assert.deepEqual(calls(p,"attachments"),[{action:"attachments",runId:nextId,evidence:false}]);
  p.act("station-view",nextId+":2");
  assert.equal(p.el("img").src,files[2].data);
  p.act("station-view",nextId+":1");p.act("station-view",runId+":0");
  assert.equal(p.el("img").src,files[2].data);
  p.act("station-view",nextId+":0");
  assert.equal(p.el("img").src,files[0].data);
  p.act("new");p.act("station-view",nextId+":0");
  assert.equal(p.el("img").src,undefined);
  assert.equal(calls(p,"attachments").length,1);
  const old=await open({messages:[uploaded,reviewed,question,reply]});
  assert.equal(calls(old,"attachments").length,0);
  old.act("station-view",nextId+":2");await tick();
  assert.equal(old.el("img").src,files[2].data);
  const mismatch=await open({messages:[question,reviewed]});
  assert.equal(calls(mismatch,"attachments").length,0);
  assert.doesNotMatch(mismatch.transcript(),/松涛响起来了/);
});
test("切换对话时丢弃迟到的截图，不渲染错位链接或缺少权限的图",async()=>{
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const p=await open({messages:[uploaded,reviewed],request:e=>e.action==="attachments"?pending:undefined});
  p.act("new");release({ok:true,images:[files[0].data,files[2].data]});await tick();
  assert.doesNotMatch(p.transcript(),/data:image/);
  const changed={...reviewed,stationReview:{...reviewed.stationReview,items:[
    {...reviewed.stationReview.items[2],url:work,text:"<script>alert(1)</script>"}
  ]}};
  const old=await open({messages:[uploaded,changed],request:e=>e.action==="attachments"?
    {ok:true,images:[files[2].data]}:undefined});
  assert.doesNotMatch(old.transcript(),/查看对应作品|data:image|<script>alert/);
  assert.match(old.transcript(),/&lt;script&gt;alert/);
});
