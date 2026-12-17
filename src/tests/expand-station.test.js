"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {page,tick}=require("./expand-page");

const thread={id:"1".repeat(32),status:"done",model:"deepseek",title:"本轮"};
const other={...thread,id:"2".repeat(32)};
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
async function open({cap={},messages=[question,reply],request=()=>undefined,select=true}={}){
  const transfers=[];
  const p=page(async event=>{
    const data=await request(event);
    if (data) return data;
    switch(event.action) {
      case "capabilities":return {ok:true,version:"expand-v1",web:true,searchMode:"auto",models:[model.id],
        modelOptions:[model],stationReview:true,...cap};
      case "expand_list":return {ok:true,messages:[]};
      case "list":return {ok:true,threads:[thread]};
      case "get":return {ok:true,thread,messages};
      case "attachments":return {ok:true,images:[files[0].data,files[2].data]};
      default:return {ok:false};
    }
  });
  p.ctx.window.expandAlerts={transfer:async data=>{transfers.push(JSON.parse(JSON.stringify(data)));return {ok:true};}};
  p.ctx.AbortController=AbortController;
  p.ctx.window.expandTabCapture={available:()=>true,capture:async()=>files[1]};
  await p.mount();
  if (select) {p.act("open","v1-"+thread.id);await tick();}
  const dialog=p.el("ex-collect");
  return Object.assign(p,{transfers,
    paste:async(...images)=>{dialog.events.paste({clipboardData:{files:images},preventDefault(){}});await tick();},
    set:(i,kind,url)=>{
      dialog.events.input({target:{value:kind,dataset:{shotKind:String(i)}}});
      if (url) dialog.events.input({target:{value:url,dataset:{shotUrl:String(i)}}});
    },
    confirm:async()=>{p.el("ex-collect-safe").checked=true;p.act("collect-add");await tick();}
  });
}

test("只发送逐图确认的截图及各自长链，原模型原对话执行，保留输入中的其他草稿",async()=>{
  let submitted=false;
  const p=await open({request:e=>{
    if (e.action==="submit") {submitted=true;return {ok:true,thread:{...thread,status:"queued"},messages:[question,reply,uploaded]};}
    if (e.action==="get" && submitted) return {ok:true,thread,messages:[question,reply,uploaded,reviewed]};
  }});
  p.draft("正在写的另一段话");
  assert.match(p.transcript(),/<header>.*换设备继续<\/button><\/header>.*巡查截图.*带回结果.*更多核查方式/s);
  p.act("browser-station",runId);
  assert.equal(p.el("ex-collect-manual").hidden,true);
  p.el("ex-collect-text").value="其他摘录";
  p.el("ex-collect-link").value=work;
  await p.paste(files[0]);
  p.act("collect-capture");await tick();
  p.el("ex-collect-file").files=[files[2]];
  p.el("ex-collect-file").events.change();await tick();
  assert.match(p.el("ex-collect-preview").innerHTML,/搜索页.*作品.*评论区.*截图 3/s);
  p.set(1,"work",work+"?tracking=private");
  p.set(2,"comments",note);
  p.act("collect-add");await tick();
  assert.match(p.el("ex-collect-status").textContent,/请检查截图/);
  assert.equal(calls(p,"submit").length,0);
  await p.confirm();
  const [sent]=calls(p,"submit");
  assert.deepEqual(sent.stationReview,{shots});
  assert.deepEqual(sent.images,files.map(f=>f.data));
  assert.equal(sent.text,prompt);
  assert.deepEqual([sent.model,sent.modelRevision,sent.searchWeb],[model.id,model.revision,"auto"]);
  assert.deepEqual([sent.threadId,sent.continueRunId,sent.sourceIndex],[thread.id,runId,-1]);
  assert.doesNotMatch(JSON.stringify(sent),/其他摘录|另一段话|tracking|private|searchUploadedImages|useBrowserReport/);
  assert.equal(calls(p,"execute").length,1);
  await p.poll();
  assert.equal(p.el("expand-input").value,"正在写的另一段话");
  assert.match(p.transcript(),/筛出 2 条待复核内容.*来源待核.*图 3 · 回复 2.*渡轮又出发了\n松涛响起来了.*查看对应作品.*山谷里的灯塔.*请裁掉登录信息.*抖音站内核查/s);
  assert.doesNotMatch(p.transcript(),/被丢弃的画面|已核实原帖|暂无核实的新增样本/);
  assert.ok(!p.transcript().includes(files[1].data));
  assert.ok(!p.transcript().includes(work));
  assert.equal(p.store.size,0);
});

test("截图与模型的限制覆盖伪造按钮，正文模式禁止评论，保留手动带回",async()=>{
  for (const opts of [{cap:{stationReview:false}},{cap:{modelOptions:[{...model,vision:false}]}},
    {messages:[question,{...reply,requestedVersion:"old"}]},
    {messages:[question,{...reply,browserTask:{...task,textOnly:true}}]},
    {messages:[{...question,searchWeb:false},reply]}]) {
    const p=await open(opts);
    p.act("browser-station",runId);
    assert.doesNotMatch(p.transcript(),/巡查截图/);
    assert.equal(!!p.el("ex-collect").open,false);
    if (opts.cap?.stationReview===false) {
      p.act("browser-transfer",runId);assert.deepEqual(p.transfers,[]);
      p.act("browser-collect",runId);
      assert.equal(p.el("ex-collect-manual").hidden,false);
    }
  }
  const p=await open({messages:[question,{...reply,browserTask:{...task,bodyOnly:true}}]});
  p.act("browser-station",runId);await p.paste(files[0]);
  assert.doesNotMatch(p.el("ex-collect-preview").innerHTML,/评论区/);
  p.set(0,"comments",work);await p.confirm();
  assert.match(p.el("ex-collect-status").textContent,/类型/);
  for (const bad of [work.replace("www.douyin.com","other.test"),"https://v.douyin.com/abcde/",work+"?modal_id=999",work+"/more"]) {
    p.set(0,"work",bad);await p.confirm();
    assert.match(p.el("ex-collect-status").textContent,/长链接/);
  }
  assert.equal(calls(p,"submit").length,0);
});
test("失败后重试复用请求号，删除截图不串联其他截图的绑定，重新编辑须再确认",async()=>{
  const p=await open();
  p.act("browser-station",runId);await p.paste(...files);
  p.set(0,"work",work);p.set(2,"comments",note);
  p.act("collect-remove","0");await p.confirm();
  await p.confirm();
  let requests=calls(p,"submit");
  assert.deepEqual(requests[0].stationReview.shots,[{kind:"search"},{kind:"comments",url:note}]);
  assert.equal(requests[0].requestId,requests[1].requestId);
  p.set(1,"search");
  assert.equal(p.el("ex-collect-safe").checked,false);
  await p.confirm();requests=calls(p,"submit");
  assert.notEqual(requests[1].requestId,requests[2].requestId);
  assert.deepEqual(requests[2].stationReview.shots,[{kind:"search"},{kind:"search"}]);
  p.act("collect-close");
  assert.equal(p.el("ex-collect-preview").innerHTML,"");
});
test("只有作品没有检索词时默认作品，不能选搜索页或注入搜索截图",async()=>{
  const p=await open({messages:[question,{...reply,browserTask:{...task,urls:[work],query:""}}]});
  p.act("browser-station",runId);await p.paste(files[0]);
  assert.match(p.el("ex-collect-preview").innerHTML,/value="work" selected>作品/);
  assert.doesNotMatch(p.el("ex-collect-preview").innerHTML,/搜索页/);
  p.set(0,"search");await p.confirm();
  assert.equal(calls(p,"submit").length,0);
  assert.match(p.el("ex-collect-status").textContent,/类型/);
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
test("换设备只传对话标识，接收后可以找回列表外旧对话的指定轮次，不触发核查或提交",async()=>{
  const p=await open({request:e=>e.action==="get" && e.threadId===other.id ?
    {ok:true,thread:other,messages:e.before?[question,reply]:[uploaded,reviewed],before:e.before?0:8}:undefined});
  p.draft("保留这段草稿");
  p.act("browser-transfer",runId);await tick();
  assert.deepEqual(p.transfers,[{threadId:thread.id,runId}]);
  assert.equal(p.ui.continueReview({threadId:other.id,runId:"x"}),false);
  assert.equal(p.ui.continueReview({threadId:other.id,runId}),true);
  await tick();
  assert.deepEqual(calls(p,"get").slice(-2).map(d=>d.before),[undefined,8]);
  assert.equal(p.el("ex-browser-"+runId).hasAttribute("data-target"),true);
  assert.equal(calls(p,"submit").length,0);
  p.act("open","v1-"+thread.id);await tick();
  assert.equal(p.el("expand-input").value,"保留这段草稿");
});
test("恢复登录时接续提醒等待能力加载，用户切换后旧提醒不能触发跳转",async()=>{
  for (const changeUser of [false,true]) {
    let provide;
    const loading=new Promise(resolve=>{provide=resolve;});
    const p=page(e=>{
      if (e.action==="capabilities") return loading;
      if (e.action==="get") return {ok:true,thread,messages:[question,reply]};
      return {ok:true,messages:[],threads:[]};
    });
    await p.mount();
    assert.equal(p.ui.continueReview({threadId:thread.id,runId}),true);
    if (changeUser) {
      p.ctx.currentUser={uid:"other-user"};
      p.ui.setUser("other-user");
    }
    provide({ok:true,version:"expand-v1",web:true,searchMode:"auto",models:[model.id],
      modelOptions:[model],stationReview:true});
    await tick();
    assert.equal(calls(p,"get").length,changeUser?0:1);
    assert.equal(p.el("ex-browser-"+runId).hasAttribute("data-target"),!changeUser);
  }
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
