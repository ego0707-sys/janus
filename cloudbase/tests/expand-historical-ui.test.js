"use strict";

// Exercise the actual template with synthetic, member-scoped records only.
const test=require("node:test");
const assert=require("node:assert/strict");
const {page,tick}=require("../../src/tests/expand-page");

const thread={id:"1".repeat(32),status:"done",model:"gpt",title:"本轮查阅"};
const key="v1-"+thread.id, runId="a".repeat(32);
const q={role:"member",model:"gpt",text:"对照以往记录",runId};
const reply={role:"reply",kind:"reply",text:"本轮公开作品已有一条原帖。",runId,requestedModel:"gpt",
  discovery:true,needsSearch:true,sources:[null,{kind:"original",verified:true,title:"集市海报",platform:"测试站点",
    url:"https://site.test/post/2",evidence:"花市开幕时刻"}]};
const drive="https://drive.google.com/file/d/"+"f".repeat(28)+"/view";
const item={kind:"report",title:"记录里的海报",summary:"曾有二次转载。",reason:"只有当时的参考依据",
  comparison:"两份海报的署名不同。",
  evidence:["原文中的日期","另一项旁证"],limits:["缺少原始图片"],
  source:{title:"留存材料",pages:"1–3",date:"2026-03-01",url:drive}};
const historical={only:false,status:"matched",boundary:"只作对照，不计入本轮新发现。",items:[
  item,{...item,kind:"reject",title:"缺少上下文",reason:"无法核对原发布者",source:{title:"过往记录",pages:"6"}},
  {...item,kind:"pending",title:"需补正日期",reason:"需要完整日期",source:{title:"补证材料",url:drive+"?usp=drivesdk"}}
]};
const privateDetails=/记录里的海报|留存材料|无法核对原发布者|原文中的日期|另一项旁证|缺少原始图片|需要完整日期|drive\.google\.com/;

async function open(messages,earlier,request) {
  const p=page(e=>{
    const response=request?.(e);
    if (response) return response;
    switch(e.action) {
      case "capabilities":return {ok:true,version:"expand-v1",models:["gpt"],web:true,searchMode:"auto"};
      case "expand_list":return {ok:true,messages:[]};
      case "list":return {ok:true,threads:[thread]};
      case "get":return {ok:true,thread,messages:e.before?earlier:messages,before:earlier && !e.before ? 2 : 0};
      default:return {ok:false};
    }
  });
  await p.mount();p.act("open",key);await tick();
  p.copies=[];
  p.ctx.navigator={clipboard:{writeText:async text=>{p.copies.push(text);}}};
  p.copy=index=>{
    const b={dataset:{ex:"copy",value:String(index)},parentElement:{querySelector:()=>({})}};
    p.ui.action({preventDefault(){},target:{closest:selector=>selector==="[data-ex]"?b:null}});
  };
  p.export=async()=>{
    let file;
    p.ctx.Blob=Blob;p.ctx.URL=class extends URL {static createObjectURL(v){file=v;return "blob:test";}};
    p.ctx.document.createElement=()=>({click(){}});
    p.act("thread-menu",key);p.act("thread-export",key);await tick();
    return file.text();
  };
  return p;
}

const older=[q,{role:"reply",kind:"reply",historyOnly:true,text:"上一页的历史查阅",historical:{...historical,only:true}}];
const current=[{...q,runId:"b".repeat(32)},{...older[1],text:"当前页的历史查阅"}];
const revoked=[current[0],{role:"reply",kind:"reply",historyOnly:true,text:"无权限查阅资料"}];
const fresh=[{...q,runId:"c".repeat(32),text:"新问题"},{role:"reply",kind:"reply",text:"新问题的答案"}];
const view=(messages,before,historyScope)=>({ok:true,thread,messages,before,historyScope});
const first="1".repeat(64), changed="2".repeat(64);

test("提交后撤权或资料换版清空旧分页，兼容缺少版本标记的同轮历史撤回",async()=>{
  for (const [before,after] of [[first,""],[first,changed],[undefined,undefined],[first,first]]) {
    const p=await open([],null,e=>{
      if (e.action==="get") return e.before?view(older,0,before):view(current,2,before);
      if (e.action==="submit") return view([...revoked,...fresh],2,after);
    });
    p.act("more-messages");await tick();
    assert.equal((p.transcript().match(/class="ex-historical"/g)||[]).length,2);
    p.draft("新问题");p.act("send");await tick();
    assert.match(p.transcript(),/加载更早消息.*无权限查阅资料.*新问题的答案/s);
    assert.doesNotMatch(p.transcript(),privateDetails);
    assert.doesNotMatch(p.transcript(),/上一页的历史查阅|ex-historical/);
    assert.equal(p.store.size,0);
  }
});

test("只有旧页有材料时权限摘要变化也会失效，同一授权下正常保留已读页",async()=>{
  for (const scope of [first,"",changed]) {
    const p=await open([],null,e=>{
      if (e.action==="get") return e.before?view(older,0,first):view(revoked,2,first);
      if (e.action==="submit") return view([...revoked,...fresh],2,scope);
    });
    p.act("more-messages");await tick();
    assert.match(p.transcript(),privateDetails);
    p.draft("新问题");p.act("send");await tick();
    assert.equal(privateDetails.test(p.transcript()),scope===first);
    assert.equal(p.transcript().includes("加载更早消息"),scope!==first);
  }
});

test("向前翻页时发现权限变化，重新读取最新一页，保留草稿且不接受失效卡片",async()=>{
  let latest=0;
  const p=await open([],null,e=>{
    if (e.action!=="get") return;
    if (e.before) return view(older,0,"");
    return ++latest===1?view(current,2,first):view(revoked,2,"");
  });
  assert.match(p.transcript(),privateDetails);
  p.draft("保留我的草稿");
  p.act("more-messages");await tick();
  assert.equal(latest,2);
  assert.match(p.transcript(),/加载更早消息.*无权限查阅资料/s);
  assert.doesNotMatch(p.transcript(),privateDetails);
  assert.equal(p.el("expand-input").value,"保留我的草稿");
  p.act("more-messages");await tick();
  assert.doesNotMatch(p.transcript(),privateDetails);
});

test("迟到的旧分页响应不能恢复已撤回卡片，执行返回撤权时不等待下一次轮询",async()=>{
  let finish;
  const delayed=new Promise(resolve=>{finish=resolve;});
  const p=await open([],null,e=>{
    if (e.action==="get") return e.before?delayed:view(current,2,first);
    if (e.action==="submit") return {...view([...current,fresh[0]],2,first),thread:{...thread,status:"queued"}};
    if (e.action==="execute") return view([...revoked,...fresh],2,"");
  });
  p.act("more-messages");await tick();
  p.draft("新问题");p.act("send");await tick();
  assert.equal(p.calls.some(c=>c.data.action==="execute"),true);
  assert.doesNotMatch(p.transcript(),privateDetails);
  finish(view(older,0,first));await tick();
  assert.doesNotMatch(p.transcript(),privateDetails);
  assert.match(p.transcript(),/加载更早消息/);
});

test("独立展示历史交回、不收、补证及各自依据，保留真实原帖计数和索引",async()=>{
  const p=await open([q,{...reply,historical}]);
  const body=p.transcript();
  assert.match(body,/核实了 1 条新增样本.*集市海报.*aria-label="历史材料".*不计入本轮新发现.*查看完整答复与调查依据.*本轮公开作品/s);
  const card=body.match(/<section class="ex-historical".*?<\/section>/s)[0];
  assert.match(card,/历史报告.*记录里的海报.*留存材料 · 2026-03-01 · 第 1–3 页.*事实依据.*原文中的日期.*另一项旁证.*证据局限.*缺少原始图片.*研判参考/s);
  assert.match(card,/不收反例.*第 6 页.*不收理由.*无法核对原发布者.*待补证.*补证要求.*需要完整日期/s);
  assert.equal((card.match(/<details>/g)||[]).length,3);
  assert.match(card,/<details class="ex-archive"><summary>历史材料 · 不计新增<\/summary>.*曾有二次转载。/s);
  assert.doesNotMatch(card.split("<details")[0],privateDetails);
  assert.match(card,/本轮对照.*两份海报的署名不同/s);
  assert.equal((card.match(/referrerpolicy="no-referrer"/g)||[]).length,2);
  assert.doesNotMatch(card,/已收录|已核实原帖|data-ex=|<img|<details open/);
  assert.equal((body.match(/data-ex="keep"/g)||[]).length,1);
  assert.ok(body.includes('data-ex="keep" data-value="'+runId+':1"'));
  assert.equal(p.calls.some(c=>c.data.action==="attachments"),false);
  assert.equal(p.store.size,0);
});

test("混合查档时先说明本轮实际结果，历史摘要独立，长答与依据只折叠一次",async()=>{
  const text="仅凭现有信息无法确认。"+"还缺少材料。".repeat(220);
  for (const synthesized of [false,true]) {
    const mixed={...reply,text,synthesized,discovery:false,needsSearch:false,searchUsed:false,
      sources:[],historical:{...historical,requested:true}};
    const p=await open([q,mixed]);
    const body=p.transcript(), parts=body.split('<details class="ex-summary"><summary>查看完整答复与调查依据</summary>');
    assert.equal(parts.length,2);
    assert.match(parts[0],/本轮未联网检索，也未核查原页，暂无已核实的新增样本。.*历史报告.*曾有二次转载。/s);
    assert.doesNotMatch(body,/未使用历史材料的模型答复/);
    assert.doesNotMatch(parts[0],/仅凭现有信息|补充材料|已查未命中|交回依据|历史交回参考/);
    assert.equal(body.split(text).length,2);
    p.copy(1);await tick();
    assert.deepEqual(p.copies,[text]);
  }
});
test("混合查档保留受限、执行失败和原页尝试，忽略旧版站内任务",async()=>{
  const current={...reply,text:"独立回答。",sources:[],historical:{...historical,requested:true},searchUsed:true,
    checks:[{stage:"search",query:"开放时间",status:"restricted"},{stage:"search",query:"其他时段",status:"failed"}],
    browserTask:{mode:"explore",query:"海报开放时间",urls:[]}};
  const p=await open([q,current]);
  assert.match(p.transcript(),/本轮未核查原页，暂无已核实的新增样本。.*访问受限 1.*检索失败 1.*历史报告.*查看完整答复与调查依据.*独立回答。.*检索记录/s);
  assert.equal(p.transcript().split('class="ex-summary"').length,2);
  assert.doesNotMatch(p.transcript(),/未联网检索|已查未命中|打开抖音|带回结果|海报开放时间|data-ex="browser-/);
  const inspected=await open([q,{...current,checks:[{stage:"inspect",query:"测试页",status:"restricted"}]}]);
  assert.match(inspected.transcript(),/本轮暂无已核实的新增样本。.*访问受限 1/s);
  assert.doesNotMatch(inspected.transcript(),/未核查原页/);
});
test("旧版未执行的站内检索不再要求用户启动，复制和导出一致，保留用户原文",async()=>{
  const notice="已准备在抖音直接搜「海报开放时间」。启动站内核查后才能确认结果。";
  const m={...reply,text:"原有说明。\n\n"+notice,sources:[],browserTask:{mode:"exact",query:"海报开放时间",urls:[]},
    investigation:{intent:"exact",steps:[{action:"browser",reason:"已准备站内核查，需由你启动。"}],
      stopReason:"原话和平台已明确，等你启动一次站内检索。"}};
  const p=await open([q,m]);
  assert.match(p.transcript(),/原有说明。.*该轮未执行站内检索，结果未核实。/s);
  p.copy(1);await tick();
  assert.deepEqual(p.copies,["原有说明。\n\n该轮未执行站内检索，结果未核实。"]);
  for (const body of [p.transcript(),await p.export()]) {
    assert.doesNotMatch(body,/等你启动|启动站内核查|需由你启动|打开抖音|带回结果|data-ex="browser-/);
  }
  const old=await open([{...q,text:notice},{...m,text:"公开调查已结束。",browserTask:undefined,
    investigation:{...m.investigation,intent:"explore",stopReason:"未发现更多可追查的公开线索，已准备站内核查。"}}]);
  assert.ok(old.transcript().includes(notice));
  assert.match(old.transcript(),/未发现更多可追查的公开线索。/);
  assert.doesNotMatch(old.transcript(),/已准备站内核查/);
});
test("普通答复、核实过的来源、收录决定及未命中查档不改变原来排序",async()=>{
  const base={...reply,discovery:false,synthesized:true,sources:[],historical:{...historical,requested:true}};
  for (const patch of [{historical},{historical:{...base.historical,status:"empty",items:[]}},
    {sources:reply.sources},{sources:[{url:"https://site.test/a",originalSeed:true}]},
    ...["hold","exclude","accept"].map(status=>({decision:{status}}))]) {
    const p=await open([q,{...base,...patch}]);
    assert.match(p.transcript(),/本轮公开作品已有一条原帖。.*aria-label="历史材料"/s);
    assert.doesNotMatch(p.transcript(),/查看未使用历史材料的模型答复|暂无已核实的新增样本/);
  }
});

test("联网调查报错时独立查档仍可阅读，保留错误、检查状态及原有权限边界",async()=>{
  const error={...reply,kind:"error",text:"本轮模型未能完成核查。",sources:[],historical:{...historical,requested:true},
    checks:[{stage:"inspect",query:"测试页",status:"restricted"},{stage:"search",query:"备用检索",status:"failed"}]};
  const p=await open([q,error]);
  assert.match(p.transcript(),/ex-error.*本轮模型未能完成核查。.*访问受限 1.*检索失败 1.*历史材料.*历史报告.*事实依据.*查看调查依据/s);
  assert.doesNotMatch(p.transcript(),/新增样本|已核实原帖|已查未命中/);
  p.copy(1);await tick();
  assert.deepEqual(p.copies,[error.text]);
  const mismatch=await open([q,{...error,runId:"b".repeat(32)}]);
  assert.doesNotMatch(mismatch.transcript(),privateDetails);
});

test("混合任务复制、导出和接续只用正常答复，历史材料不能变成来源",async()=>{
  const p=await open([q,{...reply,historical}]);
  p.copy(1);await tick();
  assert.deepEqual(p.copies,[reply.text]);
  const exported=await p.export();
  assert.match(exported,/本轮公开作品.*集市海报/s);
  assert.doesNotMatch(exported,privateDetails);
  p.act("continue",runId+":2");
  assert.equal(p.el("expand-input").value,"");
  p.act("continue",runId+":1");p.act("send");await tick();
  const sent=p.calls.find(c=>c.data.action==="submit").data;
  assert.deepEqual([sent.continueRunId,sent.sourceIndex],[runId,1]);
  assert.doesNotMatch(JSON.stringify(sent),privateDetails);
  assert.equal(sent.historical,undefined);
});

test("纯历史只读回复保留简短说明，禁止误计、复制、导出、接续与误用回复作草稿",async()=>{
  const p=await open([q,{...reply,text:"仅供当前成员看的简短说明",historical:{...historical,only:true}}]);
  assert.match(p.transcript(),/仅供当前成员看的简短说明.*历史材料.*待补证/s);
  assert.doesNotMatch(p.transcript(),/本轮对照|核实了|集市海报|data-ex="(?:copy|continue|keep|review|reuse)"/);
  p.copy(1);p.act("reuse","1");p.act("continue",runId+":1");p.act("continue",runId+":-1");await tick();
  assert.deepEqual(p.copies,[]);
  assert.equal(p.el("expand-input").value,"");
  const exported=await p.export();
  assert.doesNotMatch(exported,privateDetails);
  assert.doesNotMatch(exported,/仅供当前成员看的简短说明|集市海报/);
  const revoked=await open([q,{...reply,text:"当前无法查阅历史材料。",historyOnly:true}]);
  assert.match(revoked.transcript(),/历史查阅.*当前无法查阅历史材料/s);
  assert.doesNotMatch(revoked.transcript(),/data-ex="copy"|ex-historical|集市海报/);
});

test("分页恢复纯查阅记录，未命中和读取失败分开说明，账户切换清理旧记录",async()=>{
  const earlierReply={role:"reply",kind:"reply",text:"以往有一条交回参考。",historical:{...historical,only:true}};
  const p=await open([{...q,runId:"b".repeat(32)}, {...reply,runId:"b".repeat(32)}],[q,earlierReply]);
  assert.doesNotMatch(p.transcript(),privateDetails);
  p.act("more-messages");await tick();
  assert.match(p.transcript(),/以往有一条交回参考.*历史报告.*集市海报/s);
  p.ui.setUser("new-member");
  assert.equal(p.el("app").innerHTML,"");
  for (const [status,text] of [["empty","未找到匹配的历史材料。"],["unavailable","历史材料暂时无法读取。"]]) {
    const state={...historical,status};
    const mixed=await open([q,{...reply,historical:state}]);
    assert.ok(mixed.transcript().includes(text));
    const only=await open([q,{...earlierReply,text,historical:{...state,only:true}}]);
    assert.equal(only.transcript().split(text).length,2);
    assert.doesNotMatch(mixed.transcript()+only.transcript(),privateDetails);
  }
});

test("卡片不拼接来源、不展示无关轮次，只放行无凭据的材料查看链接",async()=>{
  const bad=["javascript:bad()",drive+"?token=sample",drive+"#comment",drive.replace("https:","http:"),
    drive.replace("drive.google.com","drive.google.com.example"),drive.replace("drive.","user@drive."),
    drive.replace("file/d","open"),"https://short.test/demo"];
  for (const url of bad) {
    const h={...historical,items:[{...item,title:"<script>记录</script>",source:{title:"材料",url},
      summary:"<img src=x onerror=alert()>",evidence:["[链接](javascript:bad())"],limits:[null,{}]}]};
    const p=await open([q,{...reply,historical:h}]);
    const card=p.transcript().match(/<section class="ex-historical".*?<\/section>/s)[0];
    assert.match(card,/&lt;script&gt;记录.*&lt;img src=x/s);
    assert.doesNotMatch(card,/href=|<script>|<img|查看原始材料/);
  }
  const unrelated=await open([{...q,runId:"b".repeat(32)},{...reply,historical}]);
  assert.doesNotMatch(unrelated.transcript(),privateDetails);
});

test("纯历史风险原话突出正文，授权风险页码与普通页码分开显示，错轮或撤权不展示、复制和导出",async()=>{
  const doc="https://docs.google.com/document/d/"+"a".repeat(24)+"/edit";
  const risk="曾经标过【临时_海报】。需要核实正式公告。";
  const text="原报告的风险表述（第4、5页）为「"+risk.replace("_","\\_")+"」\n\n找到历史报告 1 条。";
  const row={...item,risk,riskPage:"4、5",source:{...item.source,url:doc+"?usp=drivesdk"}};
  const msg={...reply,text,historyOnly:true,historical:{...historical,only:true,items:[row]}};
  const p=await open([q,msg]);
  const [lead,details]=p.transcript().split('<details class="ex-archive">');
  assert.match(lead,/历史查阅.*<h3>原报告的风险表述（第4、5页）<\/h3>.*「曾经标过【临时_海报】。需要核实正式公告。」/s);
  assert.doesNotMatch(lead,/docs.google|查看原始材料|第 1–3 页|data-ex="copy"/);
  assert.match(details,/核对原始证据.*第 1–3 页.*报告中的风险说明 · 第 4、5 页.*docs\.google\.com.*\/edit\?usp=drivesdk/s);
  p.copy(1);await tick();assert.deepEqual(p.copies,[]);
  assert.doesNotMatch(await p.export(),/临时|docs.google|需要核实正式公告/);
  const mismatch=await open([q,{...msg,runId:"b".repeat(32)}]);
  assert.doesNotMatch(mismatch.transcript(),/临时|docs.google|需要核实正式公告/);
  for(const url of [doc+"?token=bad",doc.replace("docs.google.com","docs.google.com.test"),doc.replace("/edit","/view")]){
    const bad={...row,source:{...row.source,url},riskPage:"坏页码"};
    const r=await open([q,{...msg,historical:{...msg.historical,items:[bad]}}]);
    assert.doesNotMatch(r.transcript(),/坏页码|docs.google|查看原始材料/);
  }
});

test("重复查同一原页只计一次，评估失败不并入原页数量，历史材料不能充当核实结果",async()=>{
  const first={stage:"inspect",query:"https://site.test/a",status:"failed"};
  const current={...reply,sources:[],text:"普通答复",synthesized:true,sourceRefs:[],searchUsed:true,
    historical:{...historical,requested:true},checks:[first,first,{...first,query:"https://site.test/b"},
      {stage:"assess",query:"评估两条材料",status:"failed"}]};
  const p=await open([q,current]);
  const [main,details]=p.transcript().split('<details class="ex-summary">');
  assert.match(main,/本轮暂无已核实的新增样本。.*原页核查失败 2 · 评估失败 1.*历史报告.*曾有二次转载/s);
  assert.doesNotMatch(main,/失败 [34]|普通答复|检索记录|已查未命中/);
  assert.match(details,/查看完整答复与调查依据.*普通答复.*检索记录/s);
  const found=await open([q,{...current,sources:[{kind:"pending",url:first.query+"1",title:"候选原页",evidence:"作品摘录"}]}]);
  assert.match(found.transcript(),/1 条线索待复核.*候选原页.*历史报告/s);
  assert.equal(found.transcript().split("评估失败 1").length,2);
});
