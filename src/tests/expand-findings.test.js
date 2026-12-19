"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {page,tick}=require("./expand-page");
const runId="a".repeat(32), other="b".repeat(32), thread={id:"1".repeat(32),status:"done",model:"deepseek",title:"本轮"};
const model={id:"deepseek",label:"DeepSeek",model:"deepseek-flash",web:true,vision:true,imageSearch:true};
const cap={ok:true,version:"expand-v1",web:true,searchMode:"auto",models:["deepseek","gpt"],
  modelOptions:[model,{id:"gpt",web:true,vision:true}]};
const question={role:"member",runId,text:"找类似图"};
const catalogRevision="a1b2c3d4e5f60789", oldRevision="f".repeat(16);
const valid="data:image/jpeg;base64,b2s=", wrong="data:image/webp;base64,ZWQ=";
const original={kind:"original",verified:true,title:"作品一",platform:"站点甲",url:"https://site.test/a",publishedAt:"2026-03-08",
  relation:"同款",engine:"image",imageComparison:{relation:"variant",seedIndex:1,reason:"文字位置不同"},
  imageUrl:"https://pixel.test/track",evidenceIndex:1,evidenceRunId:runId};
const pending={kind:"pending",title:"待核页面",url:"https://news.test/b",engine:"x",checkedAt:"12月13日"};
const reply={role:"reply",kind:"reply",runId,needsSearch:true,discovery:true,text:"调查全文",sources:[pending,null,original],
  checks:[{stage:"search",engine:"x",status:"hit",query:"附近活动"},{stage:"inspect",status:"restricted",query:"候选页"}]};
const requests=(p,name)=>p.calls.filter(v=>v.data.action===name).map(v=>v.data);

async function fixture({messages=[question,reply],images=()=>({ok:true,images:[wrong,valid]}),options=cap,submit,revision}={}){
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
  if (revision!==undefined) p.ctx.META={revision};
  await p.mount();
  if(messages.length){p.act("open","v1-"+thread.id);await tick();}
  return p;
}

test("latest findings use exact authorized image index once, retain original feedback keys and omit investigation logs",async()=>{
  const p=await fixture();
  const body=p.transcript();
  assert.match(body,/核实了 1 条新增样本.*原页证据图.*已核实原帖.*作品一.*发布于 2026-03-08.*查看原帖.*可能是变体.*文字位置不同/s);
  assert.doesNotMatch(body,/访问受限|以图搜图|X 线索|调查全文|附近活动|候选页|检索记录|ex-counts|ex-summary|查看调查依据|待核页面/);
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

const third="data:image/png;base64,dHdv";
const extra=(index,patch={})=>({evidenceRunId:runId,evidenceIndex:index,change:"none",imageText:"附图字"+index,...patch});
const illustrated={...original,evidenceIndex:0,extraPictures:[
  extra(1,{change:"caption",imageText:"<b>独立识别</b>"}),extra(2,{change:"redraw"})
]};
const pictures=()=>({ok:true,images:[valid,wrong,third]});

const explore={...reply,investigation:{intent:"explore",steps:[]},synthesized:true};
test("优先展示经复核的附图和逐行配字，原始来源、追查及反馈索引保持不变",async()=>{
  const text="山谷里听见松涛\n灯塔下看见潮汐\n<svg>晚霞</svg>";
  const item={...illustrated,kind:"pending",verified:false,surface:"article",title:"配图所在报道",extraPictures:[
    extra(1,{imageText:text,reviewStatus:"partial",change:"caption"}),extra(2,{reviewStatus:"agreement"})
  ]};
  const row={...explore,sources:[{...pending,kind:"seed",originalSeed:true},null,item],highlights:[
    {kind:"image",text,sourceIndex:2,pictureIndex:1}
  ]};
  const p=await fixture({messages:[question,row],images:pictures});
  const body=p.transcript(), first=body.split("<details><summary>来源详情")[0];
  assert.match(first,/暂无已核实的新增样本.*放大页内附图 2.*待复核.*文章配图.*山谷里听见松涛\n灯塔下看见潮汐\n&lt;svg&gt;晚霞&lt;\/svg&gt;.*仅展示两次识别都一致的行.*查看文章/s);
  assert.ok(first.includes(wrong));
  assert.doesNotMatch(first,/已核实原帖|访问受限|检索记录|配图所在报道|放大页内附图 3|<svg>晚霞/);
  assert.match(body,/来源详情.*配图所在报道.*放大原页证据图.*页内附图 3/s);
  assert.doesNotMatch(body,/已提供|查看完整答复|调查全文|调查依据/);
  assert.equal((body.match(/放大页内附图 2/g)||[]).length,1);
  assert.equal((body.match(/山谷里听见松涛/g)||[]).length,1);
  assert.ok(body.includes('data-ex="keep" data-value="'+runId+':2"'));
  p.act("evidence",runId+":1");
  assert.equal(p.el("img").src,wrong);
  p.act("continue",runId+":2");
  assert.match(p.el("ex-attachments").innerHTML,/配图所在报道/);
});
test("精确匹配原文和评论，已核实新作品优先于转载，去掉重复摘录但保留原始来源",async()=>{
  const quote="清晨的风吹开了门。", feedback="评论里的另一种写法。";
  const item={...original,evidence:quote,evidenceRunId:undefined,evidenceIndex:undefined};
  const row={...explore,sources:[{...pending,kind:"repost",evidence:"正文\n评论原文："+feedback},item,
    {...pending,evidence:quote,title:"同一句转述"}],highlights:[
      {kind:"comment",text:feedback,sourceIndex:0},{kind:"body",text:quote,sourceIndex:1},
      {kind:"body",text:quote,sourceIndex:2}
    ]};
  const p=await fixture({messages:[question,row]});
  const body=p.transcript();
  assert.match(body,/核实了 1 条新增样本.*已核实原帖.*原页摘录.*清晨的风.*查看原帖.*转载.*评论原话.*评论里的另一种写法.*查看转帖.*其他来源与原页.*同一句转述/s);
  assert.equal((body.match(/class="ex-quote"/g)||[]).length,2);
  assert.deepEqual(requests(p,"attachments"),[]);
});
test("不从伪造摘录、错位或缺失的图片、核读冲突及原始起点提取新发现",async()=>{
  const text="不应展示的识别内容";
  const item={...illustrated,kind:"pending",verified:false,reviewStatus:"conflict",imageText:text,evidence:"正文",
    extraPictures:[extra(1,{imageText:"缺图内容",reviewStatus:"agreement"})]};
  const row={...explore,sources:[item,{...pending,kind:"seed",evidence:"用户原话"}],highlights:[
    {sourceIndex:0,kind:"image",pictureIndex:0,text},{sourceIndex:0,kind:"image",pictureIndex:1,text:"缺图内容"},
    {sourceIndex:0,kind:"comment",text:"正文"},{sourceIndex:0,kind:"body",text:"并不存在的原话"},
    {sourceIndex:1,kind:"body",text:"用户原话"}
  ]};
  const p=await fixture({messages:[question,row],images:()=>({ok:true,images:[valid]})});
  assert.doesNotMatch(p.transcript(),/ex-expression|不应展示的识别内容|缺图内容|并不存在的原话/);
});
test("旧探索记录优先显示后面的可辨识配字，其他任务仍沿用原有顺序",async()=>{
  const text="路口的灯亮了\n夜市又开始了";
  const item={...pending,surface:"article",evidenceIndex:1,evidenceRunId:runId,imageText:text,reviewStatus:"agreement"};
  const row={...explore,synthesized:false,sources:[{...pending,title:"一般配图",matchKind:"topic",url:"https://site.test/a",
    evidenceIndex:0,evidenceRunId:runId,imageText:"一行无关的宣传文字",reviewStatus:"agreement"},item]};
  const p=await fixture({messages:[question,row]});
  assert.match(p.transcript(),/class="ex-quote">路口的灯亮了\n夜市又开始了<\/p>.*其他来源与原页.*一般配图/s);
  assert.ok(p.transcript().includes('data-ex="continue" data-value="'+runId+':1"'));
  const exact=await fixture({messages:[question,{...row,investigation:{intent:"exact"}}]});
  assert.doesNotMatch(exact.transcript(),/ex-expression/);
  const known=await fixture({messages:[question,{...row,highlights:[]}]});
  assert.doesNotMatch(known.transcript(),/ex-expression/);
});
test("历史识别文字只在取得本人本轮授权图片后展示，限文字任务不请求图证",async()=>{
  const text="车站亮灯，晚风也到了。";
  const item={...pending,evidenceIndex:1,evidenceRunId:runId,imageText:text,reviewStatus:"agreement",
    evidence:"正文\n原页配图文字（待人工复查）"+text};
  const row={...explore,synthesized:false,sources:[item]};
  for (const [messages,reads] of [
    [[question,row],1],[[{...question,runId:other},row],0],
    [[question,{...row,browserTask:{mode:"explore",textOnly:true,query:"车站",urls:[]}}],0]
  ]) {
    const p=await fixture({messages,images:()=>({ok:false,error:"not_found"})});
    assert.doesNotMatch(p.transcript(),/ex-expression|车站亮灯/);
    assert.equal(requests(p,"attachments").length,reads);
  }
  const p=await fixture({messages:[question,row,{...question,runId:other},{...reply,runId:other,sources:[]}]});
  assert.doesNotMatch(p.transcript(),/ex-expression|车站亮灯/);
  p.act("photos",runId+":1");await tick();
  assert.match(p.transcript(),/ex-expression.*车站亮灯/s);
});
test("只突出起点中新发现的评论，已提供的起点不计新增",async()=>{
  const text="同样的画面，我听到了别的旁白。";
  const item={...pending,kind:"seed",originalSeed:true,platform:"www.site.test",evidence:"正文\n评论原文："+text};
  const p=await fixture({messages:[question,{...explore,sources:[item],highlights:[{sourceIndex:0,kind:"comment",text}]}]});
  assert.match(p.transcript(),/暂无已核实的新增样本.*起点作品.*评论原话.*同样的画面.*site.test · 查看原页/s);
  assert.doesNotMatch(p.transcript(),/已核实原帖|已提供|正文|www.site.test · 查看/);
});

const decision=status=>({status,policyVersion:"test-policy",ruleIds:["test-rule"]});
const finalText="**结论**　先核对时间。\n\n**依据**　海报未写年份。\n\n还缺主办方公告，能补充吗？";
test("三种判断和联网综合回答都直接展示一次，保留图证、来源和追查入口，不再展示检索过程",async()=>{
  for (const fields of [...["hold","exclude","accept"].map(status=>({decision:decision(status)})),{synthesized:true}]) {
    const empty={...pending,title:"没有原文的空页面",reason:"只有页面标题"};
    const quoted={...pending,url:"https://site.test/t",title:"活动转述",evidence:"此处为摘录"};
    const message={...reply,...fields,text:finalText,body:"旧版正文",sources:[empty,null,illustrated,quoted],
      focus:"核对海报",investigation:{intent:"decision",goal:"阅读原件",steps:[]},
      browserTask:{mode:"exact",query:"周末活动",urls:[]}};
    const p=await fixture({messages:[question,message],images:pictures});
    const body=p.transcript();
    assert.match(body,/data-ex-final><p><strong>结论<\/strong>.*<strong>依据<\/strong>.*还缺主办方公告.*放大原页证据图.*页内附图 3.*活动转述/s);
    assert.doesNotMatch(body,/查看调查依据|阅读原件|检索记录/);
    assert.doesNotMatch(body,/带回结果|换设备继续|用本机助手核查/);
    assert.equal(body.split("先核对时间").length,2);
    assert.equal(body.split("作品一").length,2);
    assert.equal(body.includes("为本轮判断补充证据"),!!fields.decision);
    assert.doesNotMatch(body,/旧版正文|查看完整答复|核实了 1 条|条线索待复核|没有原文的空页面|test-rule|test-policy/);
    assert.ok(body.includes('data-ex="keep" data-value="'+runId+':2"'));
    assert.deepEqual(requests(p,"attachments"),[{action:"attachments",runId,evidence:true}]);
    p.act("evidence",runId+":2");
    assert.equal(p.el("img").src,third);
    p.act("continue",runId+":0");
    assert.equal(p.el("ex-attachments").innerHTML.includes("空页面"),false);
  }
});

test("无来源时不生成候选或空折叠，补证可用纯文字，草稿可撤回且不会自动发送",async()=>{
  const message={role:"reply",kind:"reply",runId,text:finalText,decision:decision("hold"),needsSearch:false,
    sources:[pending],stats:{pending:1}};
  const p=await fixture({messages:[question,message]});
  const body=p.transcript();
  assert.match(body,/data-ex-final.*还缺主办方公告.*补充证据/s);
  assert.doesNotMatch(body,/待复核|待核页面|查看调查依据|查看完整答复|ex-findings|ex-summary|反馈本轮|browser-start/);
  p.act("continue",runId+":0");
  p.act("continue",other+":-1");
  p.act("review",runId+":-1");
  assert.ok(!p.el("ex-review").open);
  assert.equal(p.el("ex-attachments").innerHTML,"");
  p.draft("场地已经确认");
  p.act("continue",runId+":-1");
  assert.match(p.el("ex-attachments").innerHTML,/补证 · 本轮判断/);
  assert.match(p.el("expand-input").placeholder,/补充说明/);
  p.act("detach-source");
  assert.equal(p.el("expand-input").value,"场地已经确认");
  assert.doesNotMatch(p.el("expand-input").placeholder,/补充说明/);
  assert.deepEqual(requests(p,"submit"),[]);
  p.act("continue",runId+":-1");p.act("send");await tick();
  const [submitted]=requests(p,"submit");
  assert.equal(submitted.sourceIndex,-1);
  assert.equal(submitted.continueRunId,runId);
  assert.equal(submitted.threadId,thread.id);
  assert.equal(submitted.text,"场地已经确认");
  assert.doesNotMatch(JSON.stringify(submitted),/test-policy|test-rule|useBrowserReport/);
});

test("历史离线判断可以仅补一张图，保持原轮次，检索图片需另行授权",async()=>{
  const earlier={role:"reply",kind:"reply",runId,text:finalText,decision:decision("exclude"),needsSearch:false};
  const later=[{...question,runId:other},{...reply,runId:other,sources:[],synthesized:true}];
  const p=await fixture({messages:[question,earlier,...later]});
  p.act("new");p.act("open","v1-"+thread.id);await tick();
  p.act("continue",runId+":-1");
  assert.equal(p.el("expand-input").value,"");
  p.act("send");await tick();
  assert.deepEqual(requests(p,"submit"),[]);
  await add(p);
  assert.deepEqual(requests(p,"submit"),[]);
  p.act("send");await tick();
  const [submitted]=requests(p,"submit");
  assert.equal(submitted.sourceIndex,-1);
  assert.equal(submitted.continueRunId,runId);
  assert.deepEqual(submitted.images,[valid]);
  assert.equal(submitted.text,"");
  assert.equal(submitted.searchUploadedImages,undefined);
});

test("非扩线的联网答复仍检查引用权限，不重复正文和来源标签",async()=>{
  const text="[原文](https://site.test/a) [转述](https://news.test/b) <svg onload=bad>";
  const p=await fixture({messages:[question,{...reply,synthesized:true,discovery:false,text,sources:[
    {...original,evidenceRunId:undefined,evidenceIndex:undefined},{...pending,evidence:"转述原句"}]}]});
  const [main,details]=p.transcript().split('<div class="ex-information">');
  assert.match(main,/data-ex-final.*href="https:\/\/site\.test\/a".*&lt;svg onload=bad&gt;/s);
  assert.doesNotMatch(main,/href="https:\/\/news|<svg onload|ex-source-links|反馈本轮|补充证据|检索记录/);
  assert.match(details,/转述原句/);
  assert.doesNotMatch(details,/查看调查依据|检索记录/);
  for (const extra of [{synthesized:"true"},{decision:decision("invalid")},{decision:decision("hold"),text:" "}]){
    const q=await fixture({messages:[question,{...reply,...extra}]});
    assert.doesNotMatch(q.transcript(),/data-ex-final|补充证据/);
    assert.match(q.transcript(),/核实了 1 条新增样本/);
    assert.doesNotMatch(q.transcript(),/查看完整答复与调查依据/);
  }
});

test("主图逐张复核只展示已核对的文字，正文和图片仍可独立查看",async()=>{
  const statuses=[
    ["agreement","单图复核一致 · 图中文字待人工确认",true],
    ["partial","单图复核部分一致 · 仅保留一致文字",true],
    ["conflict","单图复核不一致 · 未采用图中文字",false],
    ["unverified","单图复核未完成 · 未采用图中文字",false],
    ["__proto__","单图复核未完成 · 未采用图中文字",false]
  ];
  for (const [reviewStatus,label,retained] of statuses) {
    const item={...original,verified:false,kind:"pending",reviewStatus,
      evidence:"公示栏移至东侧。\n原页配图文字（待人工复查）已丢弃的初读",imageText:"<b>独立核读</b>"};
    const p=await fixture({messages:[question,{...reply,sources:[item]}]});
    const body=p.transcript();
    assert.ok(body.includes(label),reviewStatus);
    assert.match(body,/暂无已核实的新增样本.*放大原页证据图.*待复核.*公示栏移至东侧。.*单图复核/s);
    assert.doesNotMatch(body,/已丢弃的初读|核实了 1 条|<b>独立核读|__proto__/);
    assert.equal((body.match(/&lt;b&gt;独立核读&lt;\/b&gt;/g)||[]).length,retained?1:0);
    p.act("evidence",runId+":1");
    assert.equal(p.el("img").src,valid);
  }
});

test("附图允许合法摘要，未完成和不一致的核读都不泄漏识别文字，历史无状态仍兼容",async()=>{
  for (const [reviewStatus,label] of [["conflict","复核不一致"],["unverified","复核未完成"]]) {
    const extraPictures=[extra(1,{imageHash:"b".repeat(64),reviewStatus:"partial"}),
      extra(2,{imageHash:"c".repeat(64),reviewStatus})];
    const p=await fixture({messages:[question,{...reply,sources:[{...illustrated,extraPictures}]}],images:pictures});
    const body=p.transcript();
    assert.match(body,/放大页内附图 2.*单图复核部分一致.*附图字1.*放大页内附图 3/s);
    assert.ok(body.includes(label));
    assert.doesNotMatch(body,/附图字2|b{64}|c{64}/);
    p.act("evidence",runId+":2");
    assert.equal(p.el("img").src,third);
  }
});

test("同一来源的两张页内附图共享一次附件读取，放大各自的原图，计数和反馈仍只对应原来源",async()=>{
  const p=await fixture({messages:[question,{...reply,sources:[illustrated]}],images:pictures});
  const body=p.transcript();
  assert.match(body,/核实了 1 条新增样本.*作品一.*放大页内附图 2.*疑似重新配字.*单图识别 · 图中文字待复核.*&lt;b&gt;独立识别&lt;\/b&gt;.*放大页内附图 3.*疑似重绘.*附图字2/s);
  assert.doesNotMatch(body,/<b>独立识别|src="https?:|核实了 [23] 条新增样本/);
  assert.equal((body.match(/data-ex="keep"/g)||[]).length,1);
  assert.ok(body.includes('data-ex="keep" data-value="'+runId+':0"'));
  for (const [i,image] of pictures().images.entries()) {
    p.act("evidence",runId+":"+i);
    assert.equal(p.el("img").src,image);
  }
  p.act("evidence",runId+":1:bad");
  assert.equal(p.el("img").src,third);
  assert.deepEqual(requests(p,"attachments"),[{action:"attachments",runId,evidence:true}]);
  assert.equal(p.store.size,0);
});

test("附件缺图不移动槽位，第三张保留图文归属，第二张的文字及远端地址不显示",async()=>{
  const p=await fixture({messages:[question,{...reply,sources:[illustrated]}],
    images:()=>({ok:true,images:[valid,"https://pixel.test/untrusted",third]})});
  const body=p.transcript();
  assert.doesNotMatch(body,/独立识别|页内附图 2|pixel\.test/);
  assert.match(body,/放大页内附图 3.*附图字2/s);
  p.act("evidence",runId+":1");
  assert.equal(p.el("img").src,undefined);
  p.act("evidence",runId+":2");
  assert.equal(p.el("img").src,third);
});

test("跨轮、重复、与其他来源主图重叠或字段不可信的附图不展示，伪造按键也无法读取未归属槽位",async()=>{
  const bad=[
    [extra(1,{evidenceRunId:other})],[extra(1,{evidenceIndex:"1"})],[extra(3)],
    [extra(0)],[extra(1),extra(1)],[extra(2),extra(1)],[extra(1,{change:"__proto__"})],
    [extra(1,{imageText:{text:"错位"}})],[extra(1,{imageUrl:"https://pixel.test/bad"})],
    [extra(1,{imageHash:"A".repeat(64)})],[extra(1,{imageHash:"a".repeat(63)})],
    [extra(1,{reviewStatus:"__proto__"})],[extra(1,{reviewStatus:["partial"]})],
    [null,null,extra(1)]
  ];
  for (const extraPictures of bad) {
    const p=await fixture({messages:[question,{...reply,sources:[{...illustrated,extraPictures}]}],images:pictures});
    assert.doesNotMatch(p.transcript(),/页内附图|附图字|错位|pixel\.test/);
    p.act("evidence",runId+":1");
    p.act("photos",runId+":1");
    await tick();
    assert.equal(p.el("img").src,undefined);
    assert.equal(requests(p,"attachments").length,1);
  }
  const p=await fixture({messages:[question,{...reply,sources:[{...illustrated,extraPictures:[extra(1)]},
    {...pending,evidenceRunId:runId,evidenceIndex:1}]}],images:pictures});
  assert.doesNotMatch(p.transcript(),/页内附图|附图字/);
  p.act("evidence",runId+":1");
  assert.equal(p.el("img").src,wrong);
});

test("旧轮次按需读取附图，切换对话后不保留图片，错位的问答不能请求下载",async()=>{
  const later=[{...question,runId:other},{...reply,runId:other,sources:[]}];
  const message={...reply,sources:[illustrated]};
  const p=await fixture({messages:[question,message,...later],images:pictures});
  assert.equal(requests(p,"attachments").length,0);
  assert.match(p.transcript(),/查看页内附图 2.*查看页内附图 3/s);
  assert.doesNotMatch(p.transcript(),/附图字2/);
  for (const i of [1,2]) {
    p.act("photos",runId+":"+i);
    await tick();
    assert.equal(p.el("img").src,pictures().images[i]);
  }
  assert.match(p.transcript(),/单图识别 · 图中文字待复核.*附图字2/s);
  p.act("new");
  p.act("photos",runId+":1");
  await tick();
  assert.equal(p.el("img").src,undefined);
  assert.equal(requests(p,"attachments").length,2);
  const mismatch=await fixture({messages:[{...question,runId:other},message],images:pictures});
  assert.doesNotMatch(mismatch.transcript(),/页内附图/);
  mismatch.act("photos",runId+":2");
  await tick();
  assert.equal(requests(mismatch,"attachments").length,0);
  assert.equal(mismatch.el("img").src,undefined);
});

test("pending entries highlight a readable quote before OCR and inaccessible previews",async()=>{
  const content="活动临时改到西门。";
  const clear={...original,kind:"pending",relation:"待复核",verified:false,title:"阅读页",
    evidence:content+"\n原页配图文字（待人工复查）"+ "近景".repeat(90)};
  const imagesOnly={...clear,evidence:"原页配图文字（待人工复查）招牌",title:"仅图",evidenceIndex:0,url:"https://site.test/b"};
  const p=await fixture({messages:[question,{...reply,sources:[pending,imagesOnly,clear]}]});
  const body=p.transcript();
  assert.ok(body.indexOf("阅读页")<body.indexOf("仅图"));
  assert.match(body,/class="ex-excerpt">活动临时改到西门。<\/p>\s*<details><summary>查看完整原文<\/summary>/);
  assert.ok(body.includes(clear.evidence));
  assert.ok(body.includes('data-ex="keep" data-value="'+runId+':2"'));
});

test("supplied seeds and confirmed duplicates are not returned as findings",async()=>{
  const second={...original,kind:"duplicate",verified:false,relation:"待判定",title:"另一段报道",evidence:"引用原话"};
  const seed={kind:"seed",title:"已提供的链接",url:"https://site.test/seed"};
  const p=await fixture({messages:[question,{...reply,sources:[seed,second]}]});
  const body=p.transcript();
  assert.match(body,/暂无已核实的新增样本/);
  assert.doesNotMatch(body,/已提供的链接|另一段报道|已收录或重复|已提供|ex-record|其他来源与原页/);
  assert.doesNotMatch(body,/待判定/);
});

test("已核实原文优先于待核配图，次要来源仍可查看逐图状态，反馈索引保持不变",async()=>{
  const text={...original,title:"可核实的原文",url:"https://site.test/original",
    evidence:"当日开放到傍晚。",evidenceIndex:undefined,evidenceRunId:undefined,imageComparison:undefined};
  const photo={...original,kind:"pending",verified:false,title:"其他配图",reviewStatus:"conflict",
    evidence:"原页配图文字（待人工复查）未确认旧文案",imageText:"识别有误"};
  const p=await fixture({messages:[question,{...reply,sources:[photo,text]}]});
  const body=p.transcript();
  assert.match(body,/可核实的原文.*当日开放到傍晚。.*其他来源与原页.*其他配图.*单图复核不一致/s);
  assert.doesNotMatch(body,/未确认旧文案|识别有误/);
  assert.ok(body.split('class="ex-information"')[0].includes('data-ex="keep" data-value="'+runId+':1"'));
});

test("历史中无关、评估失败及仅受限的页面不作为发现或触发附件读取，结果不展示统计",async()=>{
  const sources=[
    {...original,title:"无关文章",matchKind:"unrelated"},
    {...original,title:"仅主题类似",matchKind:"topic_only",url:"https://site.test/topic"},
    {...original,title:"未完成评估",kind:"pending",verified:false,url:"https://site.test/incomplete"},
    {...pending,title:"无正文的受限链接"}
  ];
  const checks=sources.map(({url},i)=>({stage:"inspect",query:url,status:["miss","miss","failed","restricted"][i]}));
  const p=await fixture({messages:[question,{...reply,sources,checks,stats:{verified:1,pending:2}}]});
  const body=p.transcript();
  assert.match(body,/暂无已核实的新增样本/);
  assert.doesNotMatch(body,/已查未命中|原页访问受限|原页核查失败|查看完整答复与调查依据|检索记录/);
  assert.doesNotMatch(body,/无关文章|仅主题类似|未完成评估|无正文的受限链接|条线索待复核|核实来源|data-ex="keep"/);
  p.act("photos",runId+":1");
  await tick();
  assert.deepEqual(requests(p,"attachments"),[]);
});

test("无证据时只给出尚未核实的结论，执行出错时直接说明，不展示检索过程",async()=>{
  for (const kind of ["reply","error"]) {
    const empty={...reply,kind,text:"本轮未能核完",sources:[],checks:[
      {stage:"search",status:"hit",query:"检索词甲"},
      {stage:"inspect",status:"restricted",query:"https://site.test/doc"},
      {stage:"assess",status:"failed",reason:"缺少评估"}
    ],trails:[{kind:"variant",query:"追查词乙",url:"https://site.test/old",evidence:"旧记录摘录",fromHistory:true}]};
    const p=await fixture({messages:[question,empty]});
    const main=p.transcript();
    assert.doesNotMatch(main,/检索词甲|追查词乙|缺少评估|旧记录摘录|已查未命中|条线索待复核|访问受限|评估失败|ex-summary/);
    if (kind==="reply") assert.match(main,/暂无已核实的新增样本/);
    else assert.match(main,/ex-error.*本轮未能核完/s);
  }
  for (const stats of [undefined,{searches:0,rounds:0}]) {
    const old=await fixture({messages:[question,{...reply,text:"历史原文",sources:[],checks:[],stats}]});
    assert.match(old.transcript(),/历史原文/);
    assert.doesNotMatch(old.transcript(),/核查未完成|ex-summary|aria-label="本轮发现"/);
  }
});

test("visual changes appear only for a valid variant, without promoting the source to verified",async()=>{
  for (const [change,label] of [["redraw","疑似重绘"],["caption","疑似重新配字"],["layout","疑似裁剪拼接"],["<img src=x>","可能是变体"]]){
    const item={...original,kind:"pending",verified:false,imageComparison:{...original.imageComparison,change}};
    const p=await fixture({messages:[question,{...reply,sources:[item]}]});
    const body=p.transcript();
    assert.ok(body.includes("图像比对 · "+label));
    assert.match(body,/暂无已核实的新增样本.*待复核/s);
    assert.doesNotMatch(body,/<img src=x>|已核实原帖/);
  }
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
    const p=await fixture({revision:catalogRevision,messages:[question,{...reply,catalogRevision,seedImages:[{id,key,slot}]}]});
    assert.equal(p.transcript().includes("放大目录参考图"),allowed);
    if(allowed)assert.match(p.transcript(),/目录参考 · RAD-075.*查看目录.*原页证据图/s);
  }
});

test("提交选择、正文编号和接续时，目录版本取自页面并与模型版本分开，冲突保留草稿",async()=>{
  const ask={...question,clueIds:["RAD-075"],catalogRevision};
  for (const mode of ["picked","typed","follow"]) {
    const p=await fixture({messages:mode==="follow"?[ask,reply]:[],revision:catalogRevision,
      options:{...cap,catalogRevision:oldRevision},submit:()=>({ok:false,error:"catalog_changed"})});
    if (mode==="picked") {p.act("pick");p.act("option","RAD-075");p.act("confirm");}
    if (mode==="follow") p.act("continue",runId+":-1");
    const draft=mode==="typed" ? "查看 ＲＡＤ—０７５" : "找相同画面";
    p.draft(draft);p.act("send");await tick();
    const [event]=requests(p,"submit");
    assert.equal(event.catalogRevision,catalogRevision);
    assert.notEqual(event.modelRevision,catalogRevision);
    assert.equal(event.text,draft);
    if (mode==="follow") assert.equal(event.continueRunId,runId);
    if (mode==="picked") {
      assert.deepEqual(event.clueIds,["RAD-075"]);
      assert.match(p.el("ex-attachments").innerHTML,/RAD-075/);
    }
    assert.match(p.el("ex-status").innerHTML,/目录已更新.*刷新/);
    assert.equal(p.el("expand-input").value,draft);
  }
  for (const revision of [undefined,null,0,[],[catalogRevision],"ABCDEF0123456789","1234",catalogRevision+" "]) {
    const p=await fixture({messages:[],revision});
    p.draft("请查 DOM-4");p.act("send");await tick();
    assert.equal(Object.hasOwn(requests(p,"submit")[0],"catalogRevision"),false);
  }
});

test("同号重排或版本不明时不拼当前目录的标题、链接和缩略图，也不能重用提问或接着查",async()=>{
  const asked={...question,clueIds:["RAD-075"]};
  const result={...reply,seedImages:[{id:"RAD-075",key:"rad-075-01",slot:1}]};
  for (const [q,a] of [[{},{}],[{catalogRevision:oldRevision},{}],[{},{catalogRevision:oldRevision}],
    [{catalogRevision:oldRevision},{catalogRevision}],[{catalogRevision},{catalogRevision:oldRevision}],
    [{},{catalogRevision,runId:other}],[{catalogRevision},{kind:"error",code:"catalog_changed",text:"目录已更新，请重新选择。"}]]) {
    const p=await fixture({revision:catalogRevision,messages:[{...asked,...q},{...result,...a}]});
    const body=p.transcript();
    assert.match(body,/历史编号 · RAD-075/);
    assert.doesNotMatch(body,/小红书颜值打分|href="#RAD-075"|rad-075-01|目录参考|查看目录截图|data-ex="(?:reuse|continue)"/);
    if (a.kind!=="error" && !a.runId) assert.match(body,/查看原帖.*反馈本轮/s);
    p.act("reuse","0");p.act("continue",(a.runId || runId)+":-1");p.act("send");await tick();
    assert.equal(p.el("expand-input").value,"");
    assert.equal(p.el("ex-attachments").innerHTML,"");
    assert.equal(requests(p,"submit").length,0);
  }
  for (const [q,a] of [[{catalogRevision},{}],[{},{catalogRevision}]]) {
    const p=await fixture({revision:catalogRevision,messages:[{...asked,...q},{...result,...a}]});
    assert.match(p.transcript(),/href="#RAD-075".*小红书颜值打分.*查看目录截图.*目录参考 · RAD-075.*接着查/s);
    p.act("reuse","0");
    assert.match(p.el("ex-attachments").innerHTML,/RAD-075/);
    assert.equal(p.el("expand-input").value,asked.text);
  }
});

test("若旧公开链接会跳转到其他条目，扩线仍按本版精确编号显示和提交，但不生成误导链接",async()=>{
  const id="RAD-075", ask={...question,clueIds:[id],catalogRevision};
  const result={...reply,seedImages:[{id,key:"rad-075-01",slot:1}]};
  const p=await fixture({revision:catalogRevision,messages:[],submit:()=>({ok:true,thread,messages:[ask,result]})});
  const resolve=p.ctx.findClue;
  p.ctx.findClue=key=>resolve(key===id?"DOM-4":key);
  p.act("pick");p.act("option",id);p.act("confirm");
  assert.match(p.el("ex-attachments").innerHTML,/RAD-075 · 小红书颜值打分/);
  p.act("send");await tick();
  assert.deepEqual(requests(p,"submit")[0].clueIds,[id]);
  assert.match(p.transcript(),/RAD-075 · 小红书颜值打分.*目录参考 · RAD-075/s);
  assert.doesNotMatch(p.transcript(),/DOM-4|评论互动|href="#RAD-075"|>查看目录<|历史编号/);
});

test("只限制明确依赖历史编号的轮次，同对话的普通提问仍可用",async()=>{
  for (const q of [{text:"复查 ｄｏｍ — ４ 的内容"},{text:"接着查",catalogBound:true},{text:"查看 RAD-075",catalogRevision:oldRevision}]) {
    const p=await fixture({revision:catalogRevision,messages:[{...question,...q},reply]});
    assert.match(p.transcript(),/历史编号可能已变更/);
    assert.doesNotMatch(p.transcript(),/data-ex="(?:reuse|continue)"/);
    p.act("reuse","0");p.act("continue",runId+":-1");
    assert.equal(p.el("expand-input").value,"");
  }
  for (const text of ["看看原帖","请打开 https://site.test/DOM-4","联系 @RAD-075","不用查目录，单独解释 RAD-075"]) {
    const p=await fixture({revision:catalogRevision,messages:[
      {...question,runId:other,text:"复查 DOM-4"},{...reply,runId:other,catalogRevision:oldRevision},
      {...question,text},{...reply,catalogRevision:oldRevision}]});
    assert.match(p.transcript(),/data-ex="reuse"[^>]*data-value="2"/);
    p.act("continue",runId+":-1");
    assert.match(p.el("ex-attachments").innerHTML,/接着查/);
  }
});

test("model visual associations and pending X links never become verified samples",async()=>{
  const row={...pending,engine:"image",previewUrl:"https://preview.test/t",title:"<img src=x>",
    imageComparison:{relation:"same",seedIndex:0,reason:"<script>"}};
  const p=await fixture({messages:[question,{...reply,sources:[row,pending]}]});
  assert.match(p.transcript(),/暂无已核实的新增样本.*待复核.*&lt;img src=x&gt;.*referrerpolicy="no-referrer">查看检索配图（待核）.*画面相同.*&lt;script&gt;/s);
  assert.doesNotMatch(p.transcript(),/X 线索/);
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

test("联网综合答复只展示发现和可核查原页，去除重复线索、过程、统计与诊断",async()=>{
  const text="未经核查的冗长答复。".repeat(90);
  const a={...reply,synthesized:true,sourceRefs:[1],text,stats:{verified:1},sources:[
    {kind:"original",verified:true,title:"原作者作品",evidence:"灯光秀将于周末举办",url:"https://site.test/a"},
    {kind:"repost",title:"转载页",evidence:"当日转发",url:"https://site.test/b"},
    {kind:"duplicate",title:"旧记录",evidence:"已知作品",url:"https://site.test/c"},
  ],guidance:{checks:[{label:"活动时间",status:"supported",note:"有作品原文。"},
    {label:"原始截图",status:"missing",note:"还缺当日截图。"}],summary:"还缺当日截图。"},
  investigation:{intent:"explore",goal:"内部方向",steps:[{action:"search",query:"内部检索内容"}]},
  browserTask:{mode:"explore",query:"站内专用检索词",urls:[]}};
  const p=await fixture({messages:[question,a]});
  const html=p.transcript();
  assert.match(html,/核实了 1 条新增样本.*原作者作品.*查看原帖.*灯光秀将于周末举办.*追查这条.*转载页/s);
  assert.doesNotMatch(html,/还缺当日截图|还需要什么证据|活动时间|原始截图|旧记录|访问受限|转载 1|已收录或重复/);
  assert.doesNotMatch(html,/ex-douyin-options|站内专用检索词|用本机助手核查/);
  assert.doesNotMatch(html,/冗长答复|内部方向|内部检索内容|检索记录|<details[^>]* open|ex-summary/);
});

test("口径核查不重复在正文已有的提示，缺少核查记录不能算已查未命中",async()=>{
  const summary="还缺清晰海报。";
  const a={...reply,sources:[],checks:[],guidance:{summary,checks:[
    {label:"图片<海报>",status:"unknown",note:"仅有文字。"},
    {label:"不可信状态",status:"constructor",note:"忽略"}]}};
  const p=await fixture({messages:[question,{...a,synthesized:true,text:summary}]});
  assert.equal(p.transcript().split(summary).length,2);
  assert.match(p.transcript(),/图片&lt;海报&gt;.*尚未确认.*仅有文字/s);
  assert.doesNotMatch(p.transcript(),/不可信状态|<海报>/);
  const v=await fixture({messages:[question,{...a,text:"检索草案".repeat(120)}]});
  assert.match(v.transcript(),/暂无已核实的新增样本/);
  assert.doesNotMatch(v.transcript(),/还缺清晰海报。|ex-summary|检索草案/);
  assert.doesNotMatch(v.transcript(),/已查未命中|核实了 1 条新增样本/);
});

test("仅同一轮的单张上传图和目录对照图可以并排放大，不重取附件或错配后续图片",async()=>{
  const seed={id:"DEMO-1",key:"example-shot",slot:2};
  for (const [patch,shown] of [[{},true],[{runId:other},false],[{seedImages:[{...seed,slot:3}]},false],
      [{seedImages:[{...seed,key:"unrelated"}]},false],[{browserTask:{textOnly:true}},false]]) {
    const asked={...question,hasImage:true,clueIds:[seed.id],catalogRevision};
    const p=await fixture({revision:catalogRevision,messages:[],submit:()=>({ok:true,thread,
      messages:[asked,{...reply,sources:[],seedImages:[seed],...patch}]})});
    p.ctx.CLUES.push({id:seed.id,title:"本地示例",images:[seed.key]});
    p.ctx.IMAGES[seed.key]="media/example-shot.jpg";
    p.act("pick");p.act("option",seed.id);p.act("confirm");await add(p);
    p.draft("比较两张图");p.act("send");await tick();
    const result=p.transcript();
    assert.equal(result.includes("本轮提供的两张图片"),shown);
    if(shown){
      assert.match(result,/ex-pair.*放大目录参考图.*目录参考 · DEMO-1.*放大你补充的图片/s);
      p.act("photo","0");assert.equal(p.el("img").src,valid);
    }
    assert.equal(requests(p,"attachments").length,0);
    p.ui.setUser("member-b");assert.equal(p.el("app").innerHTML,"");
  }
});

test("只有用户给的起点和过程记录时，结果与复制都只给一句未核实结论，不读取起点原图",async()=>{
  const seed={...original,kind:"seed",originalSeed:true,title:"原来提供的作品",evidence:"用户给的原文"};
  const row={...explore,sources:[seed],text:"内部过程，请尝试新的关键词。",stats:{searches:5,verified:0},
    debrief:{outcome:"restricted",summary:"部分原页访问受限。"},
    historical:{only:false,requested:false,status:"matched",items:[{kind:"report",title:"内部历史",source:{title:"报告"}}]},
    investigation:{intent:"explore",steps:[{action:"search",query:"旧检索词"}]}};
  const p=await fixture({messages:[question,row]});
  assert.match(p.transcript(),/<h3>暂无已核实的新增样本。<\/h3>.*复制回复.*重新编辑上一条提问.*反馈本轮/s);
  assert.doesNotMatch(p.transcript(),/<details|已提供|原来提供|用户给的原文|内部过程|旧检索词|原页访问受限|历史材料|内部历史|ex-record|site\.test/);
  assert.deepEqual(requests(p,"attachments"),[]);
  const copied=[];
  p.ctx.navigator={clipboard:{writeText:async text=>copied.push(text)}};
  const button={dataset:{ex:"copy",value:"1"},parentElement:{querySelector:()=>({})}};
  p.ui.action({preventDefault(){},target:{closest:k=>k==="[data-ex]"?button:null}});
  await tick();
  assert.deepEqual(copied,["暂无已核实的新增样本。"]);
});

test("核实的新作品和起点新增评论同时保留，同一摘录只出现一次且可追溯",async()=>{
  const text="这里还提到夜场和周末开放。";
  const seed={...pending,kind:"seed",originalSeed:true,title:"已经提供的起点",evidence:"旧说明\n评论原文："+text};
  const item={...original,evidenceRunId:undefined,evidence:"市集新增了周末夜场。"};
  const row={...explore,sources:[seed,item],highlights:[{sourceIndex:0,kind:"comment",text}],
    commentLeads:[{url:seed.url,phrases:[text,text]}]};
  const p=await fixture({messages:[question,row]});
  const body=p.transcript();
  assert.match(body,/核实了 1 条新增样本.*市集新增了周末夜场。.*起点作品.*评论原话.*这里还提到夜场和周末开放。.*href="https:\/\/news\.test\/b"/s);
  assert.equal(body.split(text).length,2);
  assert.doesNotMatch(body,/旧说明|已经提供的起点|原页评论摘录/);
  for(const i of [0,1]) assert.ok(body.includes('data-ex="keep" data-value="'+runId+':'+i+'"'));
});

test("配乐与同页留言一起展示，网页问答和收录判断保留正文",async()=>{
  const text="留言中提到了夜场。";
  const item={...original,evidenceRunId:undefined,songName:"小镇之夜",evidence:"平台配乐标注\n评论原文："+text};
  const row={...explore,sources:[item],highlights:[{sourceIndex:0,kind:"comment",text}]};
  const p=await fixture({messages:[question,row]});
  assert.match(p.transcript(),/核实了 1 条新增样本.*《小镇之夜》.*留言中提到了夜场。.*查看原帖/s);
  for (const intent of ["analysis","decision","other"]) {
    const plain=await fixture({messages:[question,{...row,investigation:{intent},text:"**答复** 已按要求说明。"}]});
    assert.match(plain.transcript(),/<strong>答复<\/strong>.*已按要求说明/s);
    assert.doesNotMatch(plain.transcript(),/核实了 1 条新增样本|调查依据|检索记录/);
  }
});

test("旧版归入其他的空结果也不重复起点，保留普通提问的实际答复",async()=>{
  const old={...reply,investigation:{intent:"other"},stats:{searches:5,verified:0,traced:0},
    text:"暂未核实新的原帖或独立样本。\n\n部分来源访问受限，未能核完。",
    sources:[{kind:"seed",url:"https://site.test/old-post",title:"已提供的链接"}]};
  const p=await fixture({messages:[question,old]});
  assert.match(p.transcript(),/暂无已核实的新增样本/);
  assert.doesNotMatch(p.transcript(),/已提供的链接|部分来源访问受限|来源与原页|old-post/);
  const other=await fixture({messages:[question,{...old,text:"这里的比喻指的是春风。"}]});
  assert.match(other.transcript(),/这里的比喻指的是春风/);
});
