"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { database } = require("./memory-db");
const { handle, service } = require("../functions/expandAgent");
const { createStore } = require("../functions/expandAgent/store");
const { loadCatalog } = require("../functions/expandAgent/materials");

const env = { OPENAI_API_KEY:"test-only", XAI_API_KEY:"test-only", OPENAI_MODEL:"gpt-test", XAI_MODEL:"grok-test" };
const event = { action:"submit", text:"看评论里是否有贴图求评价", model:"gpt", requestId:"request-01", searchWeb:true };
const jpeg = "data:image/jpeg;base64," + fs.readFileSync(path.join(__dirname, "../../media/rad-075-01.jpg")).toString("base64");
const ana = "member-a", bob = "member-b";
const tools = { load:async input => ({ catalog:[], images:input.images, warnings:[], revision:"snapshot" }),
  investigate:async () => ({ text:"已查未命中", sources:[], checks:[] }) };

function fixture(options = {}) {
  const db = database();
  const api = service({ db, env, ...tools, ...options });
  const ask = (evt, uid = ana) => api.dispatch(uid, evt);
  return { db, api, ask };
}

test("caller identity is server-only, anonymous and HTTP calls cannot read or submit", async () => {
  const db = database();
  const app = info => ({ database:() => db, auth:() => ({ getUserInfo:() => info }) });
  for (const info of [{}, { uid:ana, isAnonymous:true }]) {
    const res = await handle(app(info), { ...event, uid:ana, TCB_UUID:ana, auth:{ uid:ana } }, env);
    assert.equal(res.error, "auth");
  }
  assert.equal((await handle(app({uid:ana}), { ...event, httpMethod:"GET" }, env)).error, "auth");
  assert.equal((await handle(app({uid:ana}), event, { ...env, EXPAND_ALLOWED_UIDS:bob })).error, "auth");
  const cap = await handle(app({uid:ana}), { action:"capabilities" }, {});
  assert.deepEqual(cap, { ok:true, version:"expand-v1", browserFollowup:false, stationReview:false, models:[], web:false, searchMode:"auto",
    modelOptions:["GPT","Grok","DeepSeek"].map(label => ({
      id:label.toLowerCase(), label, enabled:false, vision:true, web:true
    })) });
  assert.equal((await handle(app({uid:ana}), event, {})).error, "unavailable");
  const capReq = { action:"capabilities" };
  assert.equal((await handle(app({}), capReq, env, {TCB_UUID:ana})).ok, true);
  assert.equal((await handle(app({uid:ana}), capReq, env, {TCB_UUID:bob})).error, "auth");
  assert.equal((await handle(app({uid:ana}), capReq, env, {TCB_ISANONYMOUS_USER:"true"})).error, "auth");
});

test("input checks: images, clues, text, disabled search, unknown model and malformed IDs", async () => {
  const { ask } = fixture();
  for (const patch of [
    { text:" " }, { text:"X".repeat(4001) }, { images:[jpeg, jpeg, jpeg, jpeg] },
    { images:["https://example.org"] }, { images:["data:image/png;base64,ZmFrZQ=="] },
    { clueIds:["DOM-7","DOM-4", "RAD-075","DOM-4"] }, { clueIds:["__proto__"] },
    { searchWeb:"yes" }, { requestId:{} }, { threadId:null }
  ]) assert.equal((await ask({ ...event, ...patch })).error, "invalid");
  assert.equal((await ask({ ...event, model:"custom" })).error, "unavailable");
  assert.equal((await fixture({ env:{ ...env, EXPAND_WEB:"0" } }).ask(event)).error, "web_unavailable");
  assert.deepEqual((await ask({ action:"list" })).threads, []);
});

test("per-model capabilities reject unsupported inputs even with a second full provider enabled", async () => {
  const { ask } = fixture({env:{ ...env, DEEPSEEK_API_KEY:"fixture", DEEPSEEK_VISION:"0", DEEPSEEK_WEB:"0" }});
  const cap = await ask({action:"capabilities"});
  assert.equal(cap.web,true);
  const request = { ...event, model:"deepseek", web:true, vision:true };
  assert.equal((await ask(request)).error,"web_unavailable");
  assert.equal((await ask({ ...request, searchWeb:false, images:[jpeg] })).error,"vision_unavailable");
  assert.deepEqual((await ask({ action:"list" })).threads, []);
  const submitted = await ask({ ...request, searchWeb:false });
  assert.equal(submitted.thread.model,"deepseek");
});

test("queued submit, progress, duplicate execution, images, restored evidence and per-account isolation", async () => {
  let started, finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const progress = new Promise(resolve => { started = resolve; });
  let calls = 0;
  const { ask, db } = fixture({ investigate:async ({ input, history, skills, onProgress }) => {
    calls++;
    assert.deepEqual(input.images, [jpeg]);
    assert.deepEqual(history, []);
    assert.deepEqual(skills.map(s => s.name), ["已确认"]);
    await onProgress({ message:"正在核查第 1 页" });
    started();
    await gate;
    return { text:"一条原页", sources:[{ url:"https://post.example/1", evidenceImage:jpeg }] };
  } });
  for (const [status, name] of [["draft","草稿"],["published","已确认"]])
    await db.collection("experience_skills").doc(status).set({ name, status });
  const input = { ...event, text:"", images:[jpeg] };
  const [submitted, retry] = await Promise.all([ask(input), ask(input)]);
  const id = submitted.thread.id, runId = submitted.messages[0].runId;
  assert.equal(retry.thread.id, id);
  assert.equal(submitted.thread.status, "queued");
  assert.equal((await ask({ ...input, text:"changed" })).error, "conflict");
  assert.equal((await ask({ ...event, requestId:"request-02", threadId:id })).error, "busy");
  const exec = { action:"execute", threadId:id };
  const pending = ask(exec);
  await progress;
  const concurrent = await ask(exec);
  assert.equal(concurrent.thread.progress, "正在核查第 1 页");
  assert.equal(concurrent.thread.status, "running");
  finish();
  const done = await pending;
  assert.equal(done.thread.status, "done");
  assert.equal(done.messages[1].model, "gpt-test");
  assert.equal(done.messages[1].sources[0].evidenceRunId, runId);
  assert.doesNotMatch(JSON.stringify(done), /data:image/);
  const reopened = service({ db, env });
  assert.equal((await reopened.dispatch(ana,{action:"list"})).threads[0].id, id);
  assert.deepEqual(await reopened.dispatch(ana, {action:"get", threadId:id}), done);
  assert.equal((await ask(input)).messages.length, 2);
  assert.equal((await ask(exec)).thread.status, "done");
  assert.equal(calls, 1);
  assert.deepEqual((await ask({ action:"list" }, bob)).threads, []);
  for (const req of [exec, {action:"get",threadId:id}, { ...event,threadId:id }, { action:"attachments",runId }])
    assert.equal((await ask(req, bob)).error, "not_found");
  for (const evidence of [true,false]) {
    assert.deepEqual((await ask({action:"attachments",runId,evidence})).images,[jpeg]);
    assert.equal((await ask({action:"attachments",runId,evidence},bob)).error,"not_found");
  }
});

// Four distinct one-pixel PNGs make an index swap visible without any
// external image files or real platform requests.
const photos = [
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGPgAgAADAALZzornAAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMQAQAAFgAVbm54LgAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOQAwAAIAAfa4ND6wAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGPQAAAAKgApazFUcwAAAABJRU5ErkJggg=="
].map(bytes=>"data:image/png;base64,"+bytes);

test("同一来源的两张附图可按本轮索引取回，历史仅存引用，上传、跨账号及后续轮次彼此隔离",async()=>{
  const [main,a,b,upload]=photos;
  const one={url:"https://post.example/reading",evidenceImage:main,imageText:"主图字样",
    extraPictures:[{image:a,imageText:"改图字样",change:"redraw",imageUrl:"https://cdn.example/extra",imageHash:"omit-hash"},
      {image:b,imageText:"另一张配字",change:"caption",private:"omit-field"}]};
  const {ask,db}=fixture({investigate:async({input})=>({text:"一条公开作品",sources:input.images.length?[one]:[]})});
  const queued=await ask({...event,images:[upload]});
  const threadId=queued.thread.id,runId=queued.messages[0].runId;
  const done=await ask({action:"execute",threadId});
  assert.equal(done.thread.status,"done");
  const [source]=done.messages[1].sources;
  assert.deepEqual(source,{url:one.url,evidenceRunId:runId,evidenceIndex:0,imageText:one.imageText,extraPictures:[
    {evidenceRunId:runId,evidenceIndex:1,imageText:"改图字样",change:"redraw"},
    {evidenceRunId:runId,evidenceIndex:2,imageText:"另一张配字",change:"caption"}]});
  const restored=service({db,env});
  const request={action:"attachments",runId,evidence:true};
  assert.deepEqual(await restored.dispatch(ana,{action:"get",threadId}),done);
  assert.deepEqual((await restored.dispatch(ana,request)).images,[main,a,b]);
  assert.deepEqual((await restored.dispatch(ana,{...request,evidence:false})).images,[upload]);
  for (const other of [request,{action:"get",threadId},{...request,evidence:false}])
    assert.equal((await restored.dispatch(bob,{...other,uid:ana})).error,"not_found");
  const records=await db.collection("expand_runs").doc(runId).get();
  assert.deepEqual(records.data[0].reply.sources,[source]);
  assert.doesNotMatch(JSON.stringify([done,records,await ask({action:"list"})]),
    /data:image|evidenceImage|cdn\.example|omit-hash|omit-field/);
  const next=await ask({...event,threadId,requestId:"another-run-02",text:"核对另一件作品"});
  const nextId=next.messages.at(-1).runId;
  assert.notEqual(nextId,runId);
  const updated=await ask({action:"execute",threadId});
  assert.deepEqual(updated.messages[1].sources,[source]);
  assert.deepEqual((await ask({...request,runId:nextId})).images,[]);
  assert.deepEqual((await ask(request)).images,[main,a,b]);
  assert.deepEqual(await restored.dispatch(ana,{action:"get",threadId}),updated);
});

test("附图与所有主图共享三张限额，先给各来源主图分配槽位，跳过无主图、重复、超长和外部路径",async()=>{
  const [a,b,c,d]=photos;
  const extra=image=>({image,change:"layout",imageText:"附图"});
  const source=(i,image,...extras)=>({url:"https://post.example/"+i,
    ...(image?{evidenceImage:image}:{}),extraPictures:extras.map(extra)});
  const cases=[
    [[source(1,a,c,d),source(2,b,d)],[a,b,c],[[0,2],[1]]],
    [[source(1,a,d),source(2,b),source(3,c),source(4,d)],[a,b,c],[[0],[1],[2],[]]],
    [[source(1,null,a),source(2,b,b,c)],[b,c],[[],[0,1]]],
    [[source(1,a,"https://outside.example/image","data:image/png;base64,"+"A".repeat(700000))],[a],[[0]]]
  ];
  for (const [sources,expected,slots] of cases) {
    const {ask}=fixture({investigate:async()=>({text:"多来源核查",sources})});
    const queued=await ask(event),runId=queued.messages[0].runId;
    const done=await ask({action:"execute",threadId:queued.thread.id});
    assert.equal(done.thread.status,"done");
    const actual=done.messages[1].sources.map(item=>[item,...(item.extraPictures || [])]
      .filter(pic=>pic.evidenceRunId===runId).map(pic=>pic.evidenceIndex));
    assert.deepEqual(actual,slots);
    assert.deepEqual((await ask({action:"attachments",runId,evidence:true})).images,expected);
    assert.doesNotMatch(JSON.stringify(done),/data:image|outside\.example|evidenceImage/);
  }
});

test("存储重新签发证据索引，旧轮次、伪造索引和无效主图不能给附图分配位置",async()=>{
  const [a,b,c]=photos, sources=[];
  const {ask}=fixture({investigate:async()=>({text:"只保留本轮原页证据",sources})});
  const queued=await ask(event),runId=queued.messages[0].runId;
  const forged={evidenceRunId:runId,evidenceIndex:1};
  const stale={evidenceRunId:"f".repeat(32),evidenceIndex:94};
  const rejected=[undefined,"https://outside.example/image","data:image/svg+xml;base64,YQ==","data:image/jpeg;base64,not base64"];
  for (const [i,evidenceImage] of rejected.entries()) sources.push({
    ...(i ? forged : stale),url:"https://post.example/invalid/"+i,evidenceImage,extraPictures:[{image:c}]
  });
  sources.push({...stale,url:"https://post.example/ok",evidenceImage:a,
    extraPictures:[{...stale,image:b,imageText:"短".repeat(110),change:"incorrect"}]});
  const done=await ask({action:"execute",threadId:queued.thread.id});
  assert.equal(done.thread.status,"done");
  assert.deepEqual(done.messages[1].sources.slice(0,-1),rejected.map((_,i)=>({url:"https://post.example/invalid/"+i})));
  assert.deepEqual(done.messages[1].sources.at(-1),{url:"https://post.example/ok",evidenceRunId:runId,evidenceIndex:0,
    extraPictures:[{evidenceRunId:runId,evidenceIndex:1,imageText:"短".repeat(100),change:"uncertain"}]});
  assert.deepEqual((await ask({action:"attachments",runId,evidence:true})).images,[a,b]);
  assert.doesNotMatch(JSON.stringify(done),/data:image|outside\.example|evidenceImage/);
});

test("timer runs abandoned queue once, keeps context across models and honors daily quota", async () => {
  const seen = [];
  const { api, ask } = fixture({ env:{ ...env, EXPAND_DAILY_LIMIT:"2" },
    investigate:async ({ history, input }) => {
      seen.push({ history, input });
      return { text:"只在评论区核查" };
    }
  });
  const id = (await ask(event)).thread.id;
  await Promise.all([api.tick(), api.tick()]);
  const second = { ...event, model:"grok", text:"只查有回复分数的样本", threadId:id, requestId:"request-02" };
  await ask(second);
  await api.tick();
  const restored = await ask({ action:"get", threadId:id });
  assert.deepEqual(restored.messages.map(m => m.model),["gpt","gpt-test","grok","grok-test"]);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].history[1].text, "只在评论区核查");
  assert.equal(seen[1].input.text, second.text);
  assert.equal((await ask({ ...event, requestId:"request-03" })).error,"quota");
  assert.equal((await ask(second)).ok, true);
});

test("a worker that died mid-call expires to failed with no unrequested second charge", async () => {
  let clock = Date.now();
  const now = () => clock;
  const { ask, db, api } = fixture({ now });
  const threadId = (await ask(event)).thread.id;
  const store = createStore(db, { now });
  const job = await store.claim(ana, threadId);
  clock += 261000;
  await api.tick();
  assert.equal(await store.finish(job, {text:"迟到的结果"}), false);
  const state = await ask({ action:"get", threadId });
  assert.equal(state.thread.status, "failed");
  assert.match(state.messages.at(-1).text,/中断/);
  assert.equal(state.messages.at(-1).checks[0].status, "failed");
});

test("failed full-catalog check blocks unverified results and strips internal errors", async () => {
  const { ask } = fixture({ load:async () => { throw new Error("sensitive content"); } });
  const threadId = (await ask(event)).thread.id;
  const result = await ask({ action:"execute", threadId });
  assert.equal(result.thread.status,"failed");
  assert.doesNotMatch(JSON.stringify(result),/sensitive content/);
  assert.match(result.messages.at(-1).text,/目录/);
});

test("CloudBase missing-document responses allow first submit, retry and restore", async () => {
  for (const missing of [
    () => { throw Object.assign(new Error(), {code:"DOCUMENT_NOT_FOUND"}); },
    () => { throw new Error('SDK request failed: {"code":"DOCUMENT_NOT_FOUND"}'); },
    () => { throw {data:{code:"DOCUMENT_NOT_FOUND"}}; },
    () => ({code:"DOCUMENT_NOT_FOUND"})
  ]) {
    const { ask } = fixture({db:database({missing})});
    const threadId = (await ask(event)).thread.id;
    assert.equal((await ask(event)).thread.id, threadId);
    const done = await ask({action:"execute",threadId});
    assert.equal(done.thread.status, "done");
    const restored = await ask({action:"get",threadId});
    assert.equal(restored.messages.length, 2);
    assert.deepEqual(restored.messages, done.messages);
    assert.equal((await ask({action:"get",threadId},bob)).error, "not_found");
  }
});

test("transaction read errors other than missing documents do not create a conversation", async () => {
  const { ask } = fixture({db:database({missing:() => { throw new Error("PERMISSION_DENIED"); }})});
  await assert.rejects(ask(event), /PERMISSION_DENIED/);
  assert.deepEqual((await ask({action:"list"})).threads, []);
});

test("catalog outage permits a direct rewrite but no investigation, catalog answer or new finding", async () => {
  for (const [text, needsSearch, calls, status, clueIds=[]] of [
    ["改写这句话",false,1,"done"], ["给我找同款",true,1,"failed"],
    ["解释 RAD-075",false,0,"failed"], ["解释所选线索",false,0,"failed",["DOM-7"]],
    ["总结线索目录",false,0,"failed"]
  ]) {
    let planning = 0, requests = 0;
    const { ask } = fixture({
      load:async () => { throw new Error("secret internal error"); },
      investigate:require("../functions/expandAgent/investigate").investigate,
      inspector:() => async () => { requests++; },
      modelTools:() => ({modelId:"gpt-test", search:async () => { requests++; },
        plan:async ({input}) => {
          planning++;
          assert.equal(input.catalogUnavailable, true);
          return {needsSearch,summary:"已改写",queries:["查找同款"]};
        }})
    });
    const threadId = (await ask({...event, text, clueIds, searchWeb:"auto"})).thread.id;
    const result = await ask({action:"execute",threadId});
    const reply = result.messages.at(-1);
    assert.equal(result.thread.status,status,text);
    assert.equal(planning,calls);
    assert.equal(requests,0);
    assert.equal(reply.stats?.verified || 0,0);
    assert.match(reply.text,status === "done" ? /已改写/ : /目录/);
    assert.equal(reply.checks[0].status,"failed");
    assert.doesNotMatch(JSON.stringify(result),/secret internal error/);
  }
});

test("the worker keeps snapshot status and the requested model on reopening, and ignores client flags", async () => {
  const {ask} = fixture({
    env:{DEEPSEEK_API_KEY:"fixture"},
    load:async input => ({...await tools.load(input),catalogSnapshotOnly:true}),
    investigate:require("../functions/expandAgent/investigate").investigate,
    modelTools:() => ({modelId:"deepseek-flash",plan:async () => ({needsSearch:false,queries:[],summary:"可根据现有描述回答。"})})
  });
  const submitted = await ask({...event,model:"deepseek",text:"对比两条线索",searchWeb:"auto",
    displayModel:"forged",catalogSnapshotOnly:false});
  const threadId = submitted.thread.id;
  await ask({action:"execute",threadId});
  const result = await ask({action:"get",threadId});
  assert.equal(result.thread.status,"done");
  assert.match(result.messages[1].text,/快照.*不计新增/);
  assert.equal(result.messages[1].displayModel,"DeepSeek V4.1 Flash · 1214");
  assert.doesNotMatch(JSON.stringify(result),/forged/);
});

test("real local catalog and RAD-075 pictures are loaded with upload precedence and fixed paths", async () => {
  const requests = [];
  async function local(url) {
    const resource = new URL(url);
    assert.equal(resource.origin, "https://ego0707-sys.github.io");
    const file = resource.pathname.slice("/janus/".length);
    requests.push(file);
    return new Response(fs.readFileSync(path.join(__dirname, "../..", file)));
  }
  const input = { clueIds:["RAD-075"], images:[jpeg] };
  const data = await loadCatalog(input,AbortSignal.timeout(2000),local);
  assert.deepEqual(requests,["update.json","src/clues.json","media/rad-075-01.jpg","media/rad-075-02.jpg"]);
  assert.equal(data.images[0], jpeg);
  assert.equal(data.catalog.length, require("../../update.json").clueCount);
  assert.equal(data.revision, require("../../update.json").revision);
  for (const id of ["DOM-4", "DOM-7", "RAD-075"]) assert.ok(data.catalog.some(c => c.id === id));
  requests.length = 0;
  const textOnly = await loadCatalog({ ...input, images:[], vision:false },AbortSignal.timeout(2000),local);
  assert.deepEqual(requests,["update.json"]); // same warm instance, freshly checked revision
  assert.deepEqual(textOnly.images, []);
  assert.deepEqual(textOnly.imageRefs, []);
  assert.equal(textOnly.warnings[0].status, "restricted");
  assert.equal(textOnly.catalog.length, data.catalog.length);
  await assert.rejects(loadCatalog({ ...input, clueIds:["RAD-000000"] },AbortSignal.timeout(2000),local));
  await assert.rejects(loadCatalog(input,AbortSignal.timeout(2000),async url => url.endsWith("update.json")
    ? new Response(JSON.stringify({...require("../../update.json"),revision:"stale"}))
    : new Response(JSON.stringify(require("../../src/clues.json")))), /invalid catalog/);
});

test("timer runs only on a trusted CloudBase timer invocation", async () => {
  const db = database();
  const app = { database:() => db, auth:() => ({getUserInfo:() => ({})}) };
  const event = { TRIGGER_SRC:"timer", Type:"Timer", TriggerName:"resumeExpand", Time:"2026-12-15T00:00:00Z" };
  assert.equal((await handle(app,event,env)).error,"auth");
  assert.deepEqual(await handle(app,event,env,{TRIGGER_SRC:"timer"}),{ok:true});
  assert.equal((await handle(app,{...event,action:"list"},env,{TRIGGER_SRC:"timer"})).error,"auth");
});

test("selection fairly alternates DOM-7 and DOM-4 images and labels input order", async () => {
  const input = { clueIds:["DOM-7","DOM-4"], images:[] };
  const data = await loadCatalog(input,AbortSignal.timeout(2000),async url =>
    new Response(fs.readFileSync(path.join(__dirname, "../..", new URL(url).pathname.slice(7)))));
  assert.deepEqual(data.imageRefs,["DOM-7","DOM-4","DOM-7"]);
  assert.equal(data.images.length,3);
  assert.notEqual(data.images[0] === data.images[1],true);
});

test("same-millisecond writes paginate without dropping a thread or reusing a turn", async () => {
  const { ask } = fixture({ now:() => 100, env:{ ...env, EXPAND_DAILY_LIMIT:"120" } });
  for (let i=0;i<81;i++) await ask({ ...event, requestId:"request-"+i });
  const first = await ask({ action:"list" });
  const last = await ask({ action:"list", before:first.before });
  assert.equal(first.threads.length,80);
  assert.equal(last.threads.length,1);
  assert.equal(new Set([...first.threads,...last.threads].map(t=>t.id)).size,81);
  const threadId = last.threads[0].id;
  await ask({ action:"execute", threadId });
  for (let i=0;i<20;i++) {
    await ask({ ...event, requestId:"followup-"+i, threadId });
    await ask({ action:"execute", threadId });
  }
  const recent = await ask({action:"get", threadId});
  assert.equal(recent.messages.length,40);
  const start = await ask({action:"get",threadId,before:recent.before});
  assert.equal(start.messages.length,2);
  assert.equal(start.before,0);
});

test("automatic search honors user and provider limits and saves the real selected version", async () => {
  for (const [text,web,disabled] of [
    ["解释这句话，不要联网 https://example.org",false], ["只分析已有材料",false],
    ["不要打开这个链接",false],["严禁联网",false],["别点开链接",false],["do not browse",false],
    ["请帮我查原帖",false,true],["你能不能联网查一下这条消息？",true],["找同款",true]
  ]) {
    let seen;
    const { ask } = fixture({env:disabled ? {...env, OPENAI_WEB:"0"} : env,
      investigate:async ({input}) => { seen = input; return {text:"回答"}; }});
    const {thread,messages} = await ask({...event,text,searchWeb:"auto"});
    assert.equal(messages[0].requestedVersion,"gpt-test");
    const result = await ask({action:"execute",threadId:thread.id});
    assert.equal(result.thread.status,"done");
    assert.equal(seen.autoSearch,true);
    assert.equal(seen.web,web,text);
    assert.equal(result.messages[1].model,"gpt-test");
  }
});

test("图文重点只引用本轮原句，附图被去重后重新绑定位置，恢复和反馈沿用原来源序号",async()=>{
  const [main,a,b]=photos;
  const digest=photo=>require("node:crypto").createHash("sha256").update(Buffer.from(photo.split(",")[1],"base64")).digest("hex");
  const text="纸上有一条河\n岸边点亮了灯",comment="有人问河水从哪儿来";
  const sources=[
    {url:"https://post.example/a",evidenceImage:main,evidence:"河边的书摊\n评论原文："+comment},
    {url:"https://post.example/b",evidenceImage:a,verified:false,kind:"pending",extraPictures:[
      {image:main,imageText:"这张重复，不能占用附图位置"},
      {image:b,imageHash:digest(b),reviewStatus:"partial",imageText:text}]}
  ];
  const highlights=[{sourceIndex:1,kind:"image",text,pictureIndex:2},{sourceIndex:0,kind:"comment",text:comment}];
  const {db,ask}=fixture({investigate:async()=>({text,needsSearch:true,discovery:true,highlights,sources})});
  const queued=await ask(event),threadId=queued.thread.id,runId=queued.messages[0].runId;
  const done=await ask({action:"execute",threadId}), reply=done.messages[1];
  assert.deepEqual(reply.highlights,[{...highlights[0],pictureIndex:1},highlights[1]]);
  assert.deepEqual(reply.sources.map(s=>s.url),sources.map(s=>s.url));
  assert.equal(reply.sources[1].highlightPictureIndex,1);
  assert.equal(reply.sources[1].highlight,text);
  assert.equal(reply.sources[1].verified,false);
  assert.equal(reply.sources[0].highlightKind,"comment");
  const api=service({db,env,...tools});
  assert.deepEqual(await api.dispatch(ana,{action:"get",threadId}),done);
  const media=await api.dispatch(ana,{action:"attachments",runId,evidence:true});
  assert.equal(media.images[reply.sources[1].extraPictures[0].evidenceIndex],b);
  assert.equal((await api.dispatch(bob,{action:"get",threadId})).error,"not_found");
  const feedback=await ask({action:"feedback",threadId,runId,index:1,decision:"keep",reason:"对照原图"});
  assert.equal(feedback.ok,true);
  const updated=await ask({action:"get",threadId});
  assert.equal(updated.messages[1].feedback[0].index,1);
});

test("附件缺失、核读摘要不符或引文串位时不保存图文重点",async()=>{
  const [main,a]=photos, text="不应显示的附图配字\n第二行待核读";
  const sources=[
    {url:"https://post.example/a",evidenceImage:main,extraPictures:[{image:a,imageHash:"f".repeat(64),reviewStatus:"agreement",imageText:text}]},
    {url:"https://post.example/b",highlight:text,highlightKind:"image",highlightPictureIndex:0},
    {url:"https://post.example/c",evidence:"正文片段\n评论原文：原评论"},
    {url:"https://post.example/d",evidence:"真实原话"}
  ];
  const valid={sourceIndex:3,kind:"body",text:"真实原话"};
  const highlights=[{sourceIndex:0,kind:"image",text,pictureIndex:1},{sourceIndex:1,kind:"image",text,pictureIndex:0},
    {sourceIndex:2,kind:"comment",text:"正文片段"},{...valid,unrelated:"勿保存"}];
  const {ask}=fixture({investigate:async()=>({text:"有一张图\n> "+text.replace("\n","\n> "),highlights,sources})});
  const queued=await ask(event);
  const reply=(await ask({action:"execute",threadId:queued.thread.id})).messages[1];
  assert.deepEqual(reply.highlights,[valid]);
  assert.equal(reply.sources[1].highlightPictureIndex,undefined);
  assert.equal(reply.sources[2].highlight,undefined);
  assert.doesNotMatch(JSON.stringify(reply),/不应显示|第二行待核读|勿保存|data:image/);
});

test("独立复核与图片摘要必须匹配附件，只有一致的原句能在同模型同分支接着查",async()=>{
  const digest=photo=>require("node:crypto").createHash("sha256").update(Buffer.from(photo.split(",")[1],"base64")).digest("hex");
  const [main,a,b]=photos;
  const url="https://news.example/original";
  const imageLead=(phrase,imageHash)=>({url,kind:"image",anchor:"河边读书活动",phrase,imageHash});
  const valid=imageLead("一盏灯照亮书页",digest(a));
  const history=[];
  const {ask}=fixture({investigate:async args=>{
    history.push(args.history);
    if(history.length>1)return {text:"继续核对",needsSearch:true,sources:[],checks:[]};
    return {text:"有一张活动照片\n> 相邻图文字 应隐藏",needsSearch:true,
      expressionLeads:[valid,imageLead("画面中的另一句话",digest(a)),imageLead(valid.phrase,digest(b)),
        imageLead("主图文字未核准",digest(main)),{...valid,url:"https://other.example/a"}],
      sources:[{url,evidenceImage:main,reviewStatus:"partial",imageHash:digest(main),imageText:"主图文字未核准",
        extraPictures:[{image:a,imageHash:digest(a),reviewStatus:"agreement",imageText:valid.phrase,change:"layout"},
          {image:b,imageHash:digest(a),reviewStatus:"agreement",imageText:"不应串图",change:"caption"}]},
        {url:"https://post.example/second",evidenceImage:photos[3],reviewStatus:"agreement",imageHash:digest(main),
          evidence:"活动正文\n原页配图文字（待人工复查）相邻图文字\n应隐藏",imageText:"相邻图文字\n应隐藏"}]};
  }});
  async function submit(overrides={}) {
    const queued=await ask({...event,requestId:"multi-turn-"+history.length,searchWeb:"auto",...overrides});
    assert.equal(queued.ok,true);
    const done=await ask({action:"execute",threadId:queued.thread.id});
    assert.equal(done.thread.status,"done");
    return done;
  }
  const done=await submit(), first=done.messages[1],threadId=done.thread.id;
  assert.deepEqual(first.expressionLeads,[valid]);
  assert.equal(first.sources[1].evidence,"活动正文");
  assert.doesNotMatch(JSON.stringify(first),/相邻图文字|应隐藏/);
  const [ok,conflict]=[first.sources[0].extraPictures[0],first.sources[1]];
  assert.equal(ok.imageHash,digest(a));
  assert.equal(ok.reviewStatus,"agreement");
  assert.equal(conflict.reviewStatus,"unverified");
  assert.equal(conflict.imageText,"");
  const next={threadId,text:"继续查",continueRunId:first.runId,sourceIndex:-1};
  await submit(next);
  assert.deepEqual(history.at(-1)[1].expressionLeads,[valid]);
  await submit({...next,model:"grok"});
  assert.equal(history.at(-1)[1].expressionLeads,undefined);
  await submit({threadId,text:"换个话题，查一下花展"});
  assert.ok(history.at(-1).every(row=>!row.expressionLeads));
  assert.deepEqual((await ask({action:"get",threadId})).messages[1].expressionLeads,[valid]);
});

test("旧版助手、通知和转交请求全部停用，客户端不能要求重启或修改历史回执",async()=>{
  const {ask,db}=fixture({investigate:async({publicOnly})=>({
    text:publicOnly?"已查公开页面":"非公开模式",sources:[],checks:[],browserTask:{query:"无效"}
  })});
  for (const action of ["saveBrowserReport","handoffOpen","handoffPeek","handoffTransfer","handoffTake",
      "handoffDecide","handoffCancel","handoffPoll","pushInfo","pushSubscribe","pushUnsubscribe"]) {
    assert.deepEqual(await ask({action,publicOnly:false,archiveFixture:true}),{ok:false,error:"invalid"});
  }
  for (const fields of [{stationReview:{}},{useBrowserReport:true}])
    assert.deepEqual(await ask({...event,...fields}),{ok:false,error:"invalid"});
  const {thread:{id:threadId}}=await ask({...event,publicOnly:false,browserTask:{query:"旧任务"}});
  const reply=(await ask({action:"execute",threadId})).messages.at(-1);
  assert.equal(reply.text,"已查公开页面");
  assert.equal("browserTask" in reply,false);
  const reopened=await service({db,env}).dispatch(ana,{action:"get",threadId});
  assert.deepEqual(reopened.messages.at(-1),reply);
});
