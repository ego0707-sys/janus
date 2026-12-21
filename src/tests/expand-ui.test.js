"use strict";

// Run with node --test src/tests/expand-ui.test.js. No SDK, real member, network or browser session required.
const test = require("node:test");
const assert = require("node:assert/strict");
const { page, tick, html } = require("./expand-page");

test("guest sees the real empty composer; no history query or send before login", async () => {
  const p = page(()=>({ok:false}), "");
  await p.mount();
  assert.match(p.el("app").innerHTML,/有什么可以帮你/);
  assert.match(p.el("app").innerHTML,/ex-art/);
  assert.match(p.el("ex-menu").innerHTML,/登录后查看可用模型/);
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/GPT|Grok|data-ex="choose"/);
  p.draft("查原帖");
  p.act("send");
  assert.equal(p.logins(),1);
  assert.equal(p.calls.length,0);
  assert.doesNotMatch(p.history(),/RAD-075/);
  assert.match(html,/data:image\/webp;base64,UklG/);
});

test("legacy submit, poll, restore and re-open independent local groups without storing message content", async () => {
  const first = [{role:"member",body:"第一条原问题"},{role:"alan",body:"第一条原答复"}];
  const all = first.slice();
  const reply = async data => {
    if (data.action === "capabilities") throw Error("not deployed");
    if (data.action === "expand_submit") all.push({role:"member",body:data.text});
    if (data.action === "expand_get" && all.length === 3) all.push({role:"reply",body:"<img src=x onerror=alert()>",matches:[{id:"DOM-4"},{id:"DOM-7"}]});
    return {ok:true,thread:{id:"old"},messages:all};
  };
  const p = page(reply);
  await p.mount();
  assert.equal(p.transcript(),"");
  assert.match(p.history(),/第一条原问题/);
  p.draft("第二条原问题");
  p.act("send"); p.act("send");
  await tick();
  assert.equal(p.calls.filter(c=>c.data.action === "expand_submit").length,1);
  assert.equal(p.calls.at(-1).name,"experienceApi");
  assert.equal(p.calls.at(-1).data.threadId,"old");
  assert.match(p.transcript(),/等待回复/);
  assert.doesNotMatch(p.transcript(),/第一条/);
  await p.poll();
  assert.match(p.transcript(),/&lt;img/);
  assert.doesNotMatch(p.transcript(),/<img src=x/);
  assert.match(p.transcript(),/目录比对，不计入新增.*DOM-4.*DOM-7/s);
  assert.equal(p.timers.size,0);
  assert.equal(p.store.size,1);
  assert.doesNotMatch(JSON.stringify([...p.store]),/原问题|原答复|data:image/);
  assert.deepEqual(Object.keys(JSON.parse([...p.store.values()][0])[0]).sort(), ["at","start"]);
  p.act("new");
  assert.equal(p.transcript(),"");
  const restored = page(reply, "member-a", p.store);
  await restored.mount();
  assert.match(restored.history(),/第二条原问题.*第一条原问题/s);
  restored.act("open","legacy-0"); await tick();
  assert.match(restored.transcript(),/第一条原答复/);
  assert.doesNotMatch(restored.transcript(),/第二条/);
  restored.act("open","legacy-2"); await tick();
  assert.match(restored.transcript(),/第二条/);
  assert.doesNotMatch(restored.transcript(),/第一条/);
});

test("old image-only GIF, 1.5 MB guard, IME-safe Enter, and pending history recovery", async () => {
  const p = page(data => {
    if (data.action === "capabilities") return {ok:false};
    const messages = data.action === "expand_list" ? [] : [{role:"member",hasImage:true}];
    if (data.action === "expand_get") messages.push({role:"reply",text:"已检查"});
    return {ok:true,threadId:"old",messages};
  });
  await p.mount();
  p.ui.attach({files:[{type:"image/gif",size:1600000}]});
  assert.match(p.el("ex-status").innerHTML,/1.5 MB/);
  p.ui.attach({files:[{type:"image/gif",size:100}]});
  await tick();
  const keydown = p.el("expand-input").events.keydown;
  keydown({key:"Enter",isComposing:true});
  keydown({key:"Enter",shiftKey:true});
  assert.equal(p.calls.length,2);
  keydown({key:"Enter",preventDefault(){}});
  await tick();
  assert.match(p.calls.at(-1).data.images[0],/^data:image\/gif;/);
  p.act("new");
  assert.match(p.history(),/等待回复/);
  p.act("open","legacy-0"); await tick();
  assert.match(p.transcript(),/已检查/);
});

test("account transition invalidates in-flight history and attachment state", async () => {
  let release;
  const p = page(data => data.action === "capabilities" ? {ok:false} : new Promise(resolve => { release = resolve; }));
  await p.mount();
  p.draft("旧用户");
  p.ui.setUser(""); p.ctx.currentUser = null;
  await p.mount();
  release({ok:true, messages:[{role:"member",text:"私密历史"}]});
  await tick();
  assert.equal(p.transcript(),"");
  assert.doesNotMatch(p.history(),/私密历史/);
  assert.doesNotMatch(p.el("app").innerHTML,/旧用户|私密历史/);
});

test("v1 runs one queued task, rejects duplicate submit, keeps model attribution after switching and limits protocols", async () => {
  const question = {role:"member",text:"请查同款",clueIds:["RAD-075"]};
  const p = page(data => {
    if (data.action === "capabilities") return {ok:true,version:"expand-v1",models:["gpt","grok"],web:true};
    if (data.action === "expand_list" || data.action === "list") return {ok:true,threads:[]};
    if (data.action === "submit" || data.action === "execute") return {ok:true,thread:{id:"one",status:"queued",model:"gpt"},messages:[question]};
    if (data.action === "get") return {ok:true,thread:{id:"one",status:"done"},messages:[question,
      {role:"reply",text:"核实 0 条",requestedModel:"gpt",model:"gpt-xyz",sources:[
        {url:"javascript:alert(0)",title:"bad"},{url:"https://example.org/post",title:"ok"}],
        checks:["hit","miss","restricted","failed"].map(status=>({status}))}]};
  });
  await p.mount();
  p.draft("请查同款"); p.act("send"); await tick(); p.act("send");
  p.act("choose","grok");
  await p.poll();
  assert.equal(p.calls.filter(r=>r.data.action === "submit").length,1);
  assert.equal("modelRevision" in p.calls.find(r=>r.data.action === "submit").data,false);
  assert.equal(p.calls.filter(r=>r.data.action === "execute").length,1);
  assert.match(p.el("ex-model").innerHTML,/Grok/);
  assert.match(p.transcript(),/>GPT-Xyz</);
  assert.match(p.transcript(),/核实 0 条/);
  assert.doesNotMatch(p.transcript(),/命中|已查未命中|访问受限|执行失败/);
  assert.match(p.transcript(),/https:\/\/example.org\/post/);
  assert.doesNotMatch(p.transcript(),/javascript:alert/);
  assert.equal(p.timers.size,0);
});

const thread = { id:"active", status:"done", model:"gpt", title:"当前调查" };
function modern(reply) {
  return page(data => {
    if (data.action === "capabilities") return { ok:true, version:"expand-v1", models:["gpt"], web:true };
    if (data.action === "expand_list") return { ok:true, messages:[{role:"member", text:"旧版记录"}] };
    if (data.action === "list" && !data.before) return { ok:true, threads:[thread], before:200 };
    return reply(data);
  });
}

test("v1 retains source types but omits every stage of the query log", async () => {
  const p = modern(() => ({
    ok:true, thread, messages:[{
      role:"reply", text:"核查结果",
      sources:[
        {kind:"trace", verified:true}, {kind:"duplicate"}, {kind:"topic"}, {kind:"pending"},
        {kind:"repost"}, {kind:"seed"}, {kind:"original", verified:true}
      ],
      checks:[
        {round:1, stage:"search", status:"hit", query:"量表 <b>检索</b>"},
        {round:2, stage:"inspect", status:"restricted", query:"https://example.org/a?x=1&y=2", reason:"请登录"},
        {round:2, stage:"assess", status:"failed", query:"评估候选", reason:"<img onerror=alert()>"},
        {round:0, stage:"inspect", status:"failed", query:"javascript:alert(1)"},
        {round:"<svg>", stage:"__proto__", status:"constructor", query:"兼容旧记录"}
      ]
    }]
  }));
  await p.mount();
  p.act("open","v1-active"); await tick();
  const log = p.transcript();
  assert.match(log,/已核实溯源.*已收录或重复.*独立选题.*待复核.*转载.*已提供.*已核实原帖/s);
  assert.doesNotMatch(log,/第 1 轮|第 2 轮|量表|检索记录|原页核查|评估候选|兼容旧记录|请登录|example\.org/);
  assert.doesNotMatch(log,/第 0 轮|<img onerror|<svg>|href="javascript:|\[object Object\]/);
});

test("v1 loads earlier threads once, keeps both services, and preserves earlier turns while polling", async () => {
  const first = { role:"member", text:"第一轮", runId:"first" };
  const last = { role:"member", text:"最新追问", runId:"latest" };
  let running = true;
  const p = modern(data => {
    if (data.action === "list") return { ok:true, threads:[thread,{id:"earlier",title:"早期任务"}], before:0 };
    if (data.action === "get" && data.before) return { ok:true, thread, messages:[first], before:0 };
    if (data.action === "get") {
      if (running) return { ok:true, thread:{...thread,status:"running"}, messages:[last], before:2 };
      return { ok:true, thread, messages:[last,{role:"reply",text:"最新结果"}], before:2 };
    }
  });
  await p.mount();
  assert.match(p.history(), /加载更早对话/);
  p.act("more-list"); p.act("more-list"); await tick();
  assert.match(p.history(), /当前调查.*早期任务.*旧版记录/s);
  assert.equal(p.history().split('data-ex="open" data-value="v1-active"').length,2);
  assert.equal(p.history().split('data-ex="thread-menu" data-value="v1-active"').length,2);
  assert.doesNotMatch(p.history(), /加载更早对话/);
  assert.deepEqual(p.calls.filter(c => c.data.before).map(c => c.data.before),[200]);
  p.act("open","v1-active"); await tick();
  assert.match(p.transcript(),/加载更早消息/);
  p.act("more-messages"); p.act("more-messages"); await tick();
  running = false;
  await p.poll();
  assert.match(p.transcript(),/第一轮.*最新追问.*最新结果/s);
  assert.doesNotMatch(p.transcript(),/加载更早消息/);
  assert.equal(p.transcript().split("最新追问").length,2);
  assert.deepEqual(p.calls.find(c => c.data.before === 2).data, {action:"get",threadId:"active",before:2});
});

test("v1 loads only the requested member images and exact evidence index, rejecting external URLs and unsafe data", async () => {
  const good = "data:image/webp;base64,QUJD", first = "data:image/png;base64,REVG";
  const p = modern(data => data.action === "get" ? {
    ok:true, thread, messages:[{role:"member",text:"查图",runId:"question",hasImage:true},
      {role:"reply",text:"找到原页",sources:[{url:"https://example.org/",evidenceRunId:"question",evidenceIndex:1}]}]
  } : {ok:true, images:data.evidence ? [first,good] : ["data:image/svg+xml;base64,YQ==","https://bad.example","data:image/jpg;base64,YQ=="]});
  await p.mount();
  p.act("open","v1-active"); await tick();
  assert.match(p.transcript(),/查看所附图片.*查看证据原图/s);
  assert.equal(p.calls.filter(c=>c.data.action === "attachments").length,0);
  p.act("photos","question:-1"); await tick();
  assert.match(p.transcript(),/data:image\/jpg/);
  assert.doesNotMatch(p.transcript(),/image\/svg|bad\.example/);
  assert.equal(p.calls.at(-1).data.evidence,false);
  p.act("photos","question:1"); await tick();
  assert.deepEqual(p.calls.at(-1).data,{action:"attachments",runId:"question",evidence:true});
  assert.ok(p.transcript().includes(good));
  assert.ok(!p.transcript().includes(first));
  assert.equal(p.el("img").src,good);
  assert.equal(p.store.size,0);
  p.act("new");
  assert.equal(p.el("img").src,undefined);
  assert.equal(p.transcript(),"");
});

test("v1 drops stale images and older messages when the user changes", async () => {
  let photos, older;
  const p = modern(data => {
    if (data.action === "attachments") return new Promise(resolve => { photos = resolve; });
    if (data.before) return new Promise(resolve => { older = resolve; });
    return {ok:true,thread,before:4,messages:[{role:"member",text:"查询",runId:"x",hasImage:true}]};
  });
  await p.mount();
  p.act("open","v1-active"); await tick();
  p.act("photos","x:-1"); p.act("more-messages");
  p.ui.setUser("member-b"); p.ctx.currentUser = {uid:"member-b"};
  await p.mount();
  photos({ok:true,images:["data:image/jpeg;base64,QUJD"]});
  older({ok:true,thread,messages:[{role:"member",text:"私密记录"}]});
  await tick();
  assert.equal(p.transcript(),"");
  assert.equal(p.el("img").src,undefined);
});

test("v1 submission failures display specific messages and retain the draft", async () => {
  for (const [error,hint] of Object.entries({
    quota:/次数已用完/, busy:/消息正在处理/, conflict:/先前记录不一致/, invalid:/检查消息内容/, unavailable:/暂不可用/,
    vision_unavailable:/不支持图片/, web_unavailable:/不支持搜索/
  })) {
    const p = modern(() => ({ok:false,error}));
    await p.mount();
    p.draft("先保留材料"); p.act("send"); await tick();
    assert.match(p.el("ex-status").innerHTML,hint);
    assert.doesNotMatch(p.el("ex-status").innerHTML,/调查|扩线|线索/);
    assert.equal(p.el("expand-input").value,"先保留材料");
    assert.equal(p.transcript(),"");
  }
});

const vision = {id:"laboratory_1",label:"长图 & 识别",vision:true,web:true,enabled:true};
const textOnly = {id:"deepseek",label:"DeepSeek",vision:false,web:false,enabled:true};
const capabilities = () => ({
  ok:true, version:"expand-v1", web:true, models:[vision.id,textOnly.id], modelOptions:[vision,textOnly]
});
function configured(cap, threads = [], messages = []) {
  return page(data => {
    if (data.action === "capabilities") return cap;
    if (data.action === "expand_list") return {ok:true, messages:[{role:"member",text:"旧记录"},{role:"reply",text:"原回复"}]};
    if (data.action === "list") return {ok:true,threads};
    if (data.action === "get") return {ok:true,thread:threads.find(t => t.id === data.threadId),messages};
    return {ok:false,error:"unavailable"};
  });
}
const submissions = p => p.calls.filter(c=>["submit","expand_submit"].includes(c.data.action));

test("model picker shows only model names and a single checkmark across enabled providers", async () => {
  const options = [
    {id:"gpt", label:"GPT", model:"gpt-6.3-astra", web:true, vision:true},
    {id:"grok", label:"Grok", model:"grok-4.7", web:true, vision:true},
    {...textOnly, model:"deepseek-flash"},
    {id:"site", label:"定制模型", model:"vendor/v2.1"},
    {id:"gone", label:"已停用", model:"old-999"}
  ];
  const p = configured({...capabilities(), models:["gpt","grok","deepseek","site"], modelOptions:options});
  await p.mount();
  for (const [id,label,model] of [["gpt","GPT-6.3 Astra","gpt-6.3-astra"], ["grok","Grok 4.7","grok-4.7"],
    ["deepseek","DeepSeek Flash","deepseek-flash"], ["site","定制模型 · vendor/v2.1","vendor/v2.1"]]) {
    p.act("model"); await tick();
    p.act("choose",id);
    const menu = p.el("ex-menu").innerHTML;
    assert.deepEqual([...menu.matchAll(/<span>([^<]+)<\/span>/g)].map(m=>m[1]),
      ["GPT-6.3 Astra","Grok 4.7","DeepSeek Flash","定制模型 · vendor/v2.1"]);
    assert.ok(menu.includes("<span>" + label + "</span><svg"));
    assert.equal(menu.split("<svg").length,2);
    assert.equal(p.el("ex-menu").hidden,true);
    assert.equal(p.el("ex-model")["aria-expanded"],"false");
    assert.ok(p.el("ex-model").innerHTML.includes(label));
    assert.equal(p.el("ex-model").title,model);
    assert.ok(menu.includes('data-value="' + id + '" aria-pressed="true"'));
    assert.equal(menu.split('aria-pressed="true"').length,2);
    assert.doesNotMatch(menu,/<small|文字|网页检索|已停用|old-999|刷新模型列表|从下一条消息生效/);
  }
  assert.doesNotMatch(p.el("app").innerHTML,/data-ex="web"|联网搜索/);
  const old = configured({ok:true,version:"expand-v1",models:["gpt","grok"],web:true});
  await old.mount();
  assert.doesNotMatch(old.el("ex-model").innerHTML + old.el("ex-menu").innerHTML,/6\.3|4\.7|Astra|<small|文字|网页检索/);
});

test("enabling Kimi on an open page preserves the default until selected and keeps its image reply on reopen", async () => {
  const kimi = {id:"kimi",label:"Kimi",model:"kimi-k3.1-pro",displayModel:"Kimi K3.1 Pro",
    enabled:true,revision:"c".repeat(64),vision:true,web:true};
  const cap = {...capabilities(),searchMode:"auto",models:[textOnly.id],
    modelOptions:[textOnly,{id:kimi.id,label:kimi.label,enabled:false}]};
  const active = {...thread,model:kimi.id};
  const question = {role:"member",text:"图中写了什么？",model:kimi.id,hasImage:true};
  const answer = {role:"reply",requestedModel:kimi.id,model:kimi.model,displayModel:kimi.displayModel,text:"春天"};
  const p = page(data => {
    if (data.action === "capabilities") return cap;
    if (data.action === "submit") return {ok:true,thread:{...active,status:"queued"},messages:[question]};
    if (data.action === "get") return {ok:true,thread:active,messages:[question,answer]};
    return {ok:true,threads:[],messages:[]};
  });
  await p.mount();
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/kimi/i);
  cap.models.push(kimi.id);
  cap.modelOptions[1] = kimi;
  p.act("model"); await tick();
  assert.match(p.el("ex-model").innerHTML,/>DeepSeek</);
  assert.match(p.el("ex-menu").innerHTML,/<span>Kimi K3\.1 Pro<\/span>/);
  p.act("choose",kimi.id);
  p.ui.attach({files:[{type:"image/png",size:10}]}); await tick();
  p.draft(question.text);
  p.act("send"); await tick();
  const [{data}] = submissions(p);
  assert.equal(data.model,kimi.id);
  assert.equal(data.modelRevision,kimi.revision);
  assert.equal(data.searchWeb,"auto");
  assert.equal(data.images.length,1);
  assert.ok(p.calls.some(c=>c.data.action === "execute"));
  await p.poll();
  assert.match(p.transcript(),/>Kimi K3\.1 Pro<.*春天/s);
  p.act("new"); p.act("choose",textOnly.id);
  p.act("open","v1-" + active.id); await tick();
  assert.match(p.el("ex-model").innerHTML,/>Kimi K3\.1 Pro</);
  assert.match(p.transcript(),/>Kimi K3\.1 Pro<.*春天/s);
});

test("product versions follow each turn while the picker updates independently and submits the provider ID", async () => {
  const raw = "deepseek-flash", displayModel = "DeepSeek V4.1 Flash · 1214", revision = "d".repeat(64);
  const option = {...textOnly,model:raw,displayModel,revision};
  const cap = {...capabilities(),models:[option.id],modelOptions:[option]};
  const active = {...thread,model:option.id};
  const question = {role:"member",text:"请分析",model:option.id,requestedVersion:raw,displayModel};
  const p = page(data => {
    if (data.action === "capabilities") return cap;
    if (data.action === "submit") return {ok:true,thread:{...active,status:"running"},messages:[question]};
    if (data.action === "get") return {ok:true,thread:active,messages:[
      {role:"reply",model:raw,requestedModel:option.id,text:"旧版回答"},
      question,{role:"reply",model:raw,displayModel,requestedModel:option.id,text:"本轮回答"}
    ]};
    return {ok:true,threads:[],messages:[]};
  });
  await p.mount();
  assert.match(p.el("ex-model").innerHTML,/>DeepSeek V4\.1 Flash</);
  assert.equal(p.el("ex-model").title,raw);
  assert.match(p.el("ex-menu").innerHTML,/title="deepseek-flash">\s*<span>DeepSeek V4\.1 Flash<\/span>/);
  p.draft("请分析"); p.act("send");
  assert.match(p.transcript(),/data-ex-pending.*正在提交/s);
  assert.doesNotMatch(p.transcript(),/DeepSeek|deepseek-flash/);
  await tick();
  const {data} = submissions(p)[0];
  assert.equal(data.model,option.id);
  assert.equal(data.modelRevision,revision);
  assert.equal("displayModel" in data,false);
  assert.equal(option.displayModel,displayModel);
  option.displayModel = "新产品版本";
  p.act("model"); await tick();
  assert.match(p.el("ex-model").innerHTML,/新产品版本/);
  assert.match(p.transcript(),/data-ex-pending.*正在处理/s);
  assert.doesNotMatch(p.transcript(),/DeepSeek|deepseek-flash|新产品版本/);
  await p.poll();
  assert.match(p.transcript(),/title="deepseek-flash">DeepSeek Flash<.*旧版回答.*title="deepseek-flash">DeepSeek V4\.1 Flash<.*本轮回答/s);
  assert.doesNotMatch(p.transcript(),/新产品版本|1214/);
  assert.equal(question.displayModel,displayModel);
});

test("reopened DeepSeek history hides release dates, keeps other labels and never upgrades aliases", async () => {
  const option = {...textOnly,model:"deepseek-v4-pro",displayModel:"DeepSeek V4 Pro · 0813"};
  const cap = {...capabilities(),models:[option.id],modelOptions:[option]};
  const p = configured(cap,[{...thread,status:"running",model:option.id}],[
    {role:"reply",model:option.model,requestedModel:option.id,displayModel:option.displayModel,text:"历史版本"},
    {role:"reply",model:"deepseek-flash",displayModel:"DeepSeek V4.1 Flash · 1214",text:"早期记录"},
    {role:"reply",model:"vendor/v2",requestedModel:"site",displayModel:"自选模型 · 0813",text:"其他供应商"},
    {role:"reply",model:"deepseek-flash",requestedModel:option.id,displayModel:"DeepSeek Flash · 2026",text:"非日期"},
    {role:"member",requestedVersion:"deepseek-flash",model:option.id,text:"旧提问"}
  ]);
  await p.mount();
  p.act("open","v1-active"); await tick();
  assert.match(p.el("ex-model").innerHTML,/>DeepSeek V4 Pro</);
  assert.match(p.el("ex-menu").innerHTML,/title="deepseek-v4-pro">\s*<span>DeepSeek V4 Pro<\/span>/);
  assert.match(p.transcript(),/title="deepseek-v4-pro">DeepSeek V4 Pro<.*title="deepseek-flash">DeepSeek V4\.1 Flash</s);
  assert.match(p.transcript(),/>自选模型 · 0813<.*>DeepSeek Flash · 2026<.*data-ex-pending.*正在处理/s);
  assert.doesNotMatch(p.transcript().split("data-ex-pending")[1],/DeepSeek|deepseek-flash/);
});

test("display names are bounded and escaped, and historical turns do not borrow today's version", async () => {
  const displayModel = '<img src=x> & "型号"' + "名".repeat(80) + "超长尾部";
  const option = {...textOnly,model:"deepseek-flash",displayModel};
  const cap = {...capabilities(),models:[option.id],modelOptions:[option]};
  const p = configured(cap,[{...thread,status:"running",model:option.id}],[
    {role:"reply",model:"deepseek-flash",requestedModel:option.id,displayModel,text:"旧版"},
    {role:"reply",model:"deepseek-v3",requestedModel:option.id,displayModel:{},text:"原始版本"},
    {role:"member",requestedVersion:"deepseek-v2",model:option.id,text:"历史提问"}
  ]);
  await p.mount();
  p.act("open","v1-active"); await tick();
  for (const html of [p.el("ex-model").innerHTML,p.el("ex-menu").innerHTML,p.transcript()]) {
    assert.match(html,/&lt;img src=x&gt; &amp; &quot;型号&quot;/);
    assert.doesNotMatch(html,/<img|超长尾部|\[object Object\]/);
  }
  assert.match(p.transcript(),/>DeepSeek V3<.*data-ex-pending.*正在处理/s);
  assert.doesNotMatch(p.transcript().split("data-ex-pending")[1],/DeepSeek|deepseek-v2/);
});

test("auto mode delegates to the server, old APIs honor explicit offline instructions", async () => {
  for (const text of ["请勿联网","不能联网","不用再帮我搜索","严禁自行打开这些外部网页","仅依据已有材料","只看我提供的截图",
    "禁止访问这个网址","不许抓取公开原帖","不要直接读取原页","no web search","do not  browse","Offline only"]) {
    const p = configured(capabilities());
    await p.mount(); p.draft(text); p.act("send"); await tick();
    assert.equal(submissions(p)[0].data.searchWeb,false,text);
  }
  for (const text of ["你能不能联网查一下","能不能 搜索 一下","你能不能上网查找原帖","能不能检索"]) {
    const p = configured(capabilities());
    await p.mount(); p.draft(text); p.act("send"); await tick();
    assert.equal(submissions(p)[0].data.searchWeb,true,text);
  }
  for (const text of ["请查同款","请勿联网","你好"]) {
    const p = configured({...capabilities(),searchMode:"auto"});
    await p.mount(); p.draft(text); p.act("send"); await tick();
    assert.equal(submissions(p)[0].data.searchWeb,"auto");
  }
});

test("opening the picker refreshes only capabilities, never silently accepts a replacement route while idle", async () => {
  const cap = capabilities();
  cap.modelOptions[0] = {...vision,revision:"1".repeat(64),model:"before"};
  const p = configured(cap);
  await p.mount();
  const count = p.calls.length;
  cap.modelOptions[0] = {...vision,revision:"2".repeat(64),model:"after"};
  p.act("model"); await tick();
  assert.deepEqual(p.calls.slice(count).map(c=>c.data.action),["capabilities"]);
  assert.match(p.el("ex-menu").innerHTML,/after/);
  assert.match(p.el("ex-mode").textContent,/重新选择/);
  p.draft("带入草稿"); p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
  p.act("choose",vision.id); p.act("send"); await tick();
  assert.equal(submissions(p)[0].data.modelRevision,"2".repeat(64));
});

test("dynamic providers use only valid enabled IDs, escape labels and never fall back to legacy submit", async () => {
  const cap = capabilities();
  const id = "other-1";
  cap.models = [id,id,"constructor","__proto__",'bad" onmouseover="evil',42,"x".repeat(41)];
  cap.modelOptions = [
    {id,label:'<img onerror="evil">',web:true,vision:true}, {...vision,enabled:true},
    {id:"constructor",label:"原型"}, {id:'bad" onmouseover="evil',label:"非法"}
  ];
  const p = configured(cap);
  await p.mount();
  const menu = p.el("ex-menu").innerHTML;
  assert.equal(menu.split('data-value="other-1"').length,2);
  assert.doesNotMatch(menu,/data-value="laboratory_1"/);
  assert.doesNotMatch(menu,/原型|非法|<img |onmouseover|constructor|__proto__/);
  assert.match(p.el("ex-model").innerHTML,/&lt;img onerror=&quot;evil&quot;&gt;/);
  p.act("choose",vision.id);
  p.draft("核对目录"); p.act("send"); await tick();
  assert.deepEqual(submissions(p).map(c=>[c.name,c.data.model,c.data.searchWeb]),[["expandAgent",id,true]]);
});

test("switching to a text-only model keeps images, blocks paste and submission, and restores search support", async () => {
  const p = configured(capabilities());
  await p.mount();
  const upload = {type:"image/jpeg",size:10};
  p.ui.attach({files:[upload]}); await tick();
  p.draft("截图补充说明");
  p.act("choose","deepseek");
  assert.match(p.el("ex-mode").textContent,/不支持图片/);
  assert.equal(p.el('[data-ex="attach"]').disabled,true);
  assert.doesNotMatch(p.el("app").innerHTML,/data-ex="web"/);
  assert.equal(p.el("[data-expand-send]").disabled,true);
  p.el("expand-input").events.paste({clipboardData:{files:[upload]},preventDefault(){}});
  p.act("send");
  p.el("expand-input").events.keydown({key:"Enter",preventDefault(){}});
  await tick();
  assert.equal(submissions(p).length,0);
  assert.equal(p.el("ex-attachments").innerHTML.split('data-ex="remove"').length,2);
  p.act("choose",vision.id);
  assert.equal(p.el("[data-expand-send]").disabled,false);
  p.act("send"); await tick();
  const [submitted] = submissions(p);
  assert.equal(submitted.data.images.length,1);
  assert.equal(submitted.data.model,vision.id);
  assert.equal(submitted.data.searchWeb,true);
});

test("text-only models can use the catalog without images and cannot enable web search", async () => {
  const p = configured(capabilities());
  await p.mount();
  p.act("choose","deepseek");
  p.ui.attach({files:[{type:"image/jpeg",size:100}]}); await tick();
  assert.match(p.el("ex-status").innerHTML,/不支持图片/);
  p.act("pick");
  assert.match(p.el("ex-pick-note").textContent,/仅引用目录文字/);
  p.act("option","RAD-075"); p.act("confirm");
  p.act("send"); await tick();
  const [request] = submissions(p);
  assert.equal(request.data.model,"deepseek");
  assert.equal(request.data.searchWeb,false);
  assert.deepEqual(request.data.images,[]);
  assert.deepEqual(request.data.clueIds,["RAD-075"]);
});

test("empty or retired modern providers cannot silently send a draft to another service", async () => {
  const cap = capabilities(), p = configured(cap);
  await p.mount();
  p.draft("保留给原模型");
  cap.models = ["deepseek"];
  p.act("refresh"); await tick();
  assert.match(p.el("ex-mode").textContent,/原模型不可用/);
  p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
  cap.models = [];
  p.act("refresh"); await tick();
  assert.match(p.el("ex-mode").textContent,/暂无可用模型/);
  assert.match(p.el("ex-menu").innerHTML,/暂无可用模型/);
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/data-ex="choose"/);
  assert.equal(p.el("expand-input").disabled,true);
  p.act("choose",vision.id); p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
  cap.ok = false;
  p.act("refresh"); await tick();
  p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
  assert.equal(p.el("expand-input").value,"保留给原模型");
  p.act("open","legacy-0"); await tick();
  assert.match(p.transcript(),/旧记录/);
});

test("history restores dynamic providers, preserves archived model labels and requires explicit replacement", async () => {
  const cap = capabilities();
  const threads = [{...thread,model:"deepseek"},{...thread,id:"former",model:"former-provider"}];
  const p = configured(cap,threads,[
    {role:"reply",modelLabel:"历史模型 <版本一>",model:"native-2026",requestedModel:"former-provider",text:"原文"},
    {role:"reply",model:"grok-4.1",text:"旧版"},
    {role:"reply",model:"engine-x",requestedModel:"deepseek",text:"当前"}
  ]);
  await p.mount();
  p.act("open","v1-active"); await tick();
  assert.match(p.el("ex-model").innerHTML,/DeepSeek/);
  assert.equal(p.el('[data-ex="attach"]').disabled,true);
  p.act("open","v1-former"); await tick();
  assert.match(p.transcript(),/>历史模型 &lt;版本一&gt; · native-2026<.*>Grok 4\.1<.*>DeepSeek · engine-x</s);
  assert.match(p.el("ex-mode").textContent,/原模型不可用/);
  p.draft("继续"); p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
  p.act("choose",vision.id); p.act("send"); await tick();
  assert.equal(submissions(p)[0].data.model,vision.id);
  assert.equal(submissions(p)[0].data.threadId,"former");
});

test("legacy follow-ups never inherit a modern draft's model or images in the submission or pending label", async () => {
  const p = configured(capabilities());
  await p.mount();
  p.ui.attach({files:[{type:"image/jpeg",size:10}]}); await tick();
  p.act("open","legacy-0"); await tick();
  assert.match(p.el("ex-menu").innerHTML,/旧版对话沿用原服务/);
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/data-ex="choose"/);
  p.draft("继续旧调查"); p.act("send");
  assert.match(p.transcript(),/正在提交/);
  assert.doesNotMatch(p.transcript(),/长图|data:image/);
  await tick();
  const [request] = submissions(p);
  assert.equal(request.data.action,"expand_submit");
  assert.equal("model" in request.data,false);
  assert.deepEqual(request.data.images,[]);
  p.act("new");
  assert.match(p.el("ex-attachments").innerHTML,/data:image/);
});

test("retrying a failed history load uses the restored thread's provider and leaves the other draft untouched", async () => {
  const cap = capabilities();
  const revision = "b".repeat(64);
  cap.modelOptions = [{...vision,revision:"a".repeat(64)}, {...textOnly,revision}];
  const restored = {...thread,model:textOnly.id};
  let first = true;
  const p = page(data => {
    if (data.action === "capabilities") return cap;
    if (data.action === "expand_list") return {ok:true,messages:[]};
    if (data.action === "list") return {ok:true,threads:[restored]};
    if (data.action === "get") {
      if (first) { first = false; return {ok:false}; }
      return {ok:true,thread:restored,messages:[{role:"member",model:textOnly.id,text:"已存问题"}]};
    }
    return {ok:false,error:"quota"};
  });
  await p.mount();
  p.draft("留给识图模型的草稿");
  p.ui.attach({files:[{type:"image/jpeg",size:10}]}); await tick();
  p.act("open","v1-active"); await tick();
  assert.match(p.el("ex-status").innerHTML,/重新读取/);
  assert.equal(p.el("ex-model").disabled,true);
  assert.equal(p.el("expand-input").disabled,true);
  assert.equal(p.el("ex-attachments").innerHTML,"");
  p.act("choose",vision.id);
  assert.match(p.el("ex-status").innerHTML,/重新读取/);
  p.act("retry"); await tick();
  assert.match(p.el("ex-model").innerHTML,/DeepSeek/);
  p.draft("追问"); p.act("send"); await tick();
  const [request] = submissions(p);
  assert.equal(request.data.threadId,restored.id);
  assert.equal(request.data.model,textOnly.id);
  assert.equal(request.data.modelRevision,revision);
  assert.deepEqual(request.data.images,[]);
  p.act("new");
  assert.equal(p.el("expand-input").value,"留给识图模型的草稿");
  assert.match(p.el("ex-attachments").innerHTML,/data:image/);
  assert.match(p.el("ex-model").innerHTML,/长图/);
});

test("failed and delayed history reads cannot enable follow-ups on a retired provider or leak an old preview", async () => {
  const restored = {...thread,model:vision.id}, retired = {id:"retired",title:"已停用"};
  let attempts = 0, releaseImage, releaseThread;
  const p = page(data => {
    if (data.action === "capabilities") return capabilities();
    if (data.action === "expand_list") return {ok:true,messages:[]};
    if (data.action === "list") return {ok:true,threads:[restored,retired]};
    if (data.action === "attachments") return new Promise(resolve => { releaseImage = resolve; });
    if (data.threadId === restored.id) return {ok:true,thread:restored,
      messages:[{role:"member",runId:"image",text:"原来问题",hasImage:true}]};
    if (data.action === "get") {
      if (++attempts === 1) return {ok:false};
      if (attempts === 2) return new Promise(resolve => { releaseThread = resolve; });
      return {ok:true,thread:retired,messages:[{role:"member",model:"former",text:"历史问题"}]};
    }
    return {ok:false,error:"quota"};
  });
  await p.mount();
  p.act("open","v1-active"); await tick();
  p.draft("图文草稿");
  p.act("photos","image:-1");
  p.act("open","v1-retired"); await tick();
  p.act("retry");
  p.act("open","v1-active"); await tick();
  releaseThread({ok:true,thread:retired,messages:[{role:"member",text:"失效回复",model:textOnly.id}]});
  releaseImage({ok:true,images:["data:image/jpeg;base64,QUJD"]});
  await tick();
  assert.equal(p.el("expand-input").value,"图文草稿");
  assert.doesNotMatch(p.transcript(),/失效回复|data:image/);
  assert.equal(p.el("img").src,undefined);
  p.act("open","v1-retired"); await tick();
  assert.match(p.el("ex-mode").textContent,/原模型不可用/);
  assert.equal(p.el("expand-input").value,"");
  p.draft("继续"); p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
});

test("same ID with changed provider cannot receive a draft after refresh or history navigation until explicitly picked", async () => {
  const cap = capabilities(), previous = "a".repeat(64), next = "b".repeat(64);
  cap.modelOptions[0] = {...vision,label:"原服务",revision:previous};
  const p = configured(cap,[{...thread,model:"deepseek"}]);
  await p.mount();
  p.draft("仅供原服务的草稿");
  cap.modelOptions[0] = {...vision,label:"新服务",revision:next};
  p.act("refresh"); await tick();
  assert.match(p.el("ex-mode").textContent,/重新选择/);
  p.act("send");
  p.act("open","v1-active"); await tick();
  p.act("new"); await tick();
  assert.equal(p.el("expand-input").value,"仅供原服务的草稿");
  p.act("send"); await tick();
  assert.equal(submissions(p).length,0);
  p.act("choose",vision.id); p.act("send"); await tick();
  assert.equal(submissions(p)[0].data.modelRevision,next);
});

test("model_changed keeps an image draft and requires refreshing and choosing the new destination", async () => {
  const cap = capabilities(), previous = "1".repeat(64), next = "2".repeat(64);
  cap.modelOptions[0] = {...vision,revision:previous};
  const p = page(data => {
    if (data.action === "capabilities") return cap;
    if (data.action === "submit") return {ok:false,error:"model_changed"};
    return {ok:true,threads:[],messages:[]};
  });
  await p.mount();
  p.ui.attach({files:[{type:"image/jpeg",size:10}]}); await tick();
  p.act("send"); await tick();
  assert.equal(submissions(p)[0].data.modelRevision,previous);
  assert.match(p.el("ex-status").innerHTML,/模型配置已变更/);
  assert.doesNotMatch(p.el("ex-status").innerHTML,/重试/);
  assert.equal(p.calls.filter(c=>c.data.action === "capabilities").length,2);
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/刷新模型列表/);
  p.act("choose",vision.id); p.act("send"); await tick();
  cap.modelOptions[0] = {...vision,revision:next};
  p.act("model"); await tick();
  p.act("send"); await tick();
  assert.equal(submissions(p).length,1);
  p.act("choose",vision.id); p.act("send"); await tick();
  const [a,b] = submissions(p);
  assert.equal(b.data.modelRevision,next);
  assert.notEqual(a.data.requestId,b.data.requestId);
  assert.deepEqual(b.data.images,a.data.images);
});
