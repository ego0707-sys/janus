"use strict";

// Run with node --test src/tests/expand-ui.test.js. No SDK, real member, network or browser session required.
const test = require("node:test");
const assert = require("node:assert/strict");
const { page, tick, html } = require("./expand-page");

test("guest sees the real empty composer; no history query or send before login", async () => {
  const p = page(()=>({ok:false}), "");
  await p.mount();
  assert.match(p.el("app").innerHTML,/这次想查什么/);
  assert.match(p.el("app").innerHTML,/ex-art/);
  assert.match(p.el("ex-menu").innerHTML,/GPT.*未启用.*Grok.*未启用/);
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
  assert.equal(p.calls.filter(r=>r.data.action === "execute").length,1);
  assert.match(p.el("ex-model").innerHTML,/Grok/);
  assert.match(p.transcript(),/>GPT</);
  assert.match(p.transcript(),/命中.*已查未命中.*访问受限.*执行失败/s);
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

test("v1 distinguishes trace, duplicate and topic from new samples and safely shows checks by stage", async () => {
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
  assert.match(log,/第 1 轮 · 检索 · 量表 &lt;b&gt;/);
  assert.match(log,/第 2 轮 · 原页核查 · <a href="https:\/\/example.org\/a\?x=1&amp;y=2".*rel="noopener noreferrer"/);
  assert.match(log,/第 2 轮 · 判断 · 评估候选 · &lt;img/);
  assert.match(log,/未分类<\/strong>兼容旧记录/);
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
  assert.equal(p.history().split('data-value="v1-active"').length,2);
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
  assert.match(p.transcript(),/查看所附截图.*查看证据原图/s);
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
    quota:/次数已用完/, busy:/调查正在进行/, conflict:/先前记录不一致/, invalid:/检查线索编号/, unavailable:/暂不可用/
  })) {
    const p = modern(() => ({ok:false,error}));
    await p.mount();
    p.draft("先保留材料"); p.act("send"); await tick();
    assert.match(p.el("ex-status").innerHTML,hint);
    assert.equal(p.el("expand-input").value,"先保留材料");
    assert.equal(p.transcript(),"");
  }
});
