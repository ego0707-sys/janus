"use strict";

// Real expansion UI, job lifecycle, catalog, model adapter, planner and HTML parser.
// Only CloudBase storage and the external HTTP responses below are fixtures.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { page, tick, html } = require("../../src/tests/expand-page");
const { database } = require("./memory-db");
const { service } = require("../functions/expandAgent");
const { createModelTools } = require("../functions/expandAgent/models");
const { createInspector } = require("../functions/expandAgent/inspect");
const { loadCatalog } = require("../functions/expandAgent/materials");

const root = path.join(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file));
const jpeg = read("media/rad-075-01.jpg");
const image = "data:image/jpeg;base64," + jpeg.toString("base64");
const original = "https://www.xiaohongshu.com/explore/0123456789abcdef01234567";
const evidence = "用这份十分制量表评价，评论区贴图打分";
const comment = "贴图求评价，作者回复 7 分";
const user = "test-member";
const completion = obj => ({ type:"message", content:[{ type:"output_text", text:JSON.stringify(obj) }] });

test("generated expansion module matches its template and the deployment manifest", () => {
  const section = source => source.slice(source.indexOf("    function expandPath()"), source.indexOf("    let shareCache ="));
  assert.ok(section(html).length > 10000);
  assert.equal(section(read("index.html").toString()), section(html));
  const spec = require("../../cloudbaserc.json").functions.filter(f => f.name === "expandAgent");
  assert.equal(spec.length, 1);
  assert.equal(spec[0].triggers[0].name,"resumeExpand");
  assert.ok(spec[0].timeout > 210);
});

for (const [id,label,base,env] of [
  ["gpt","GPT","https://api.openai.com/v1",{ OPENAI_API_KEY:"fixture", OPENAI_MODEL:"gpt-test" }],
  ["grok","Grok","https://api.x.ai/v1",{ XAI_API_KEY:"fixture" }],
  ["deepseek","DeepSeek","https://api.deepseek.com",{ DEEPSEEK_API_KEY:"fixture" }]
]) test(label + " photo-only UI submit → search → public original & comments → follow-up → poll and reopen", async () => {
  const calls = [], inspected = [], db = database();
  const fetcher = async (url, req) => {
    const body = JSON.parse(req.body);
    const kind = body.text?.format?.name || (body.tools?.[0]?.type === "x_search" ? "x" : "search");
    calls.push({ kind, body, url });
    const output = [];
    if (kind === "route_conversation") output.push(completion({intent:"investigate",queries:[],readLinks:false}));
    else if (kind === "plan") output.push(completion({
      needsSearch:true, focus:"核实量表和评论区贴图求评价", criteria:["量表","贴图求评价"], exclusions:["境外转帖"],
      summary:"根据截图查量表、评论与原帖", queries:["十分制量表 贴图求评价"],
      targetPlatforms:["小红书"], matches:[], requireImages:true, requireComments:true
    }));
    else if (kind === "x") {
      return Response.json({status:"completed",output:[{type:"custom_tool_call",name:"x_keyword_search",status:"completed"}],
        usage:{server_side_tool_usage_details:{x_search_calls:1,x_posts_fetched:0}}});
    } else if (kind === "search") {
      const first = calls.filter(r => r.kind === "search").length === 1;
      if (id === "deepseek") return { ok:true, json:async () => ({
        results:first ? [{url:original, title:"评分量表"}] : []
      }) };
      output.push({ type:"web_search_call", status:"completed", action:{ type:"search",
        sources:first ? [{url:original, title:"评分量表"}] : [] } });
    } else {
      const ctx = JSON.parse(body.input[0].content[0].text);
      output.push(completion({
        findings:ctx.pages.filter(p => p.url === original).map(p => ({
          url:p.url, relation:"same_method", eventKey:"case-01", isOriginal:true, originalUrl:"",
          evidence, commentEvidence:comment, imageMatch:true, reason:"原页正文与评论都能核实贴图求评价的互动",
          catalogIds:[], title:"评分量表"
        })), queries:ctx.round === 1 ? ["十分制改为五级评价"] : []
      }));
    }
    return { ok:true, json:async () => ({status:"completed", output}) };
  };
  const request = async url => {
    inspected.push(url.href);
    const pic = url.pathname.endsWith(".jpg");
    const content = pic ? jpeg : Buffer.from('<title>评分量表</title><article><time itemprop="datePublished" datetime="2026-11-29"></time>' +
      '<p>' + evidence + '</p><img src="/photo.jpg"><section class="comments">' + comment + '</section></article>');
    const res = Readable.from([content]);
    res.statusCode = url.hostname === "www.xiaohongshu.com" ? 200 : 403;
    res.headers = { "content-type":pic ? "image/jpeg" : "text/html;charset=utf-8" };
    return res;
  };
  const api = service({
    db, env,
    load:(input,signal) => loadCatalog(input,signal,async url => new Response(read(new URL(url).pathname.slice(7)))),
    modelTools:args => createModelTools({ ...args, fetch:fetcher }),
    inspector:args => createInspector({ ...args, lookup:async () => [{address:"93.184.216.34",family:4}], request })
  });
  let execution, threadId;
  const connect = (event, name) => {
    if (name !== "expandAgent") return { ok:true, messages:[] };
    const task = api.dispatch(user, JSON.parse(JSON.stringify(event)));
    if (event.action === "execute") { execution = task; threadId = event.threadId; }
    return task;
  };
  const p = page(connect, user);
  await p.mount();
  p.ui.attach({files:[{type:"image/jpeg", size:jpeg.length, data:image}]});
  await tick();
  p.act("send");
  await tick();
  assert.ok(execution, "submit must dispatch a queued task");
  const done = await execution;
  await p.poll();
  const [submitted, answer] = done.messages;
  assert.equal(done.thread.status, "done", JSON.stringify(answer));
  assert.equal(submitted.model, id);
  assert.equal(p.calls.find(c => c.data.action === "submit").data.searchWeb, "auto");
  assert.equal(answer.searchUsed,true);
  assert.equal(answer.requestedModel, id);
  assert.equal(answer.modelLabel, label);
  if (id === "deepseek") {
    assert.equal(submitted.displayModel,"DeepSeek V4.1 Flash · 1214");
    assert.equal(answer.displayModel,submitted.displayModel);
    assert.equal(answer.model,"deepseek-flash");
  }
  for (const call of calls) assert.equal(call.url, base +
    (id === "deepseek" && call.kind === "search" ? "/v1/tools/search" : "/responses"));
  assert.ok(calls[0].body.input[0].content[1].image_url === image);
  assert.equal(calls.filter(item=>item.kind==="x").length,id==="grok" ? 1 : 0);
  assert.equal(answer.checks.filter(c=>c.engine==="x" && c.stage==="search" && c.status==="miss").length,id==="grok" ? 1 : 0);
  assert.doesNotMatch(JSON.stringify(calls.filter(item=>item.kind==="x")),/data:image/);
  assert.ok(calls.filter(item => item.kind === "search").length >= 2);
  assert.ok(inspected.includes(original));
  assert.equal(answer.sources.filter(s => s.verified).length, 1, JSON.stringify(answer));
  assert.equal(answer.sources.find(s => s.verified).evidenceRunId, submitted.runId);
  assert.doesNotMatch(JSON.stringify(done), /data:image/);
  assert.match(p.transcript(),/已核实原帖/);
  assert.ok(p.transcript().includes('data-ex="evidence" data-value="'+submitted.runId+':0"'));
  p.act("evidence",submitted.runId+":0");
  assert.equal(p.el("img").src === image,true);
  assert.equal(p.timers.size, 0);
  const reopened = page(connect, user);
  await reopened.mount();
  reopened.act("open", "v1-" + threadId);
  await tick();
  assert.match(reopened.transcript(),/已核实原帖/);
  reopened.act("photos", submitted.runId + ":0");
  await tick();
  assert.equal(reopened.el("img").src === image, true);
  assert.equal(reopened.calls.some(r => r.data.action === "execute"), false);
});

test("configuration alone adds a fourth provider, with saved attribution after removal", async () => {
  const calls = [], db = database();
  const config = { id:"example_text", label:"文字助手", model:"vendor/test-2", protocol:"chat-completions",
    baseUrl:"https://vendor.example/v1/" };
  const env = { EXPAND_EXTRA_MODELS:JSON.stringify([config]), EXPAND_EXAMPLE_TEXT_API_KEY:"text-fixture" };
  const fetcher = async (url, req) => {
    calls.push({ url, body:JSON.parse(req.body) });
    const reply = {text:"分析已给材料"};
    return { ok:true, json:async () => ({ model:"vendor/test-2.1",
      choices:[{finish_reason:"stop", message:{content:JSON.stringify(reply)}}] }) };
  };
  const api = service({ db, env, modelTools:args => createModelTools({ ...args, fetch:fetcher }),
    load:(input,signal) => loadCatalog(input,signal,async url => new Response(read(new URL(url).pathname.slice(7)))) });
  let turn;
  const connect = (event, name) => {
    if (name !== "expandAgent") return { ok:true, messages:[] };
    const task = api.dispatch(user, JSON.parse(JSON.stringify(event)));
    if (event.action === "execute") turn = task;
    return task;
  };
  const p = page(connect, user);
  await p.mount();
  assert.match(p.el("ex-model").innerHTML,/文字助手/);
  assert.ok(p.el("expand-file").disabled);
  p.draft("分析贴图求评价的互动");
  p.act("send");
  await tick();
  const done = await turn;
  await p.poll();
  assert.equal(done.thread.status, "done");
  const submitted = p.calls.find(c => c.data.action === "submit");
  assert.equal(submitted.name, "expandAgent");
  assert.match(submitted.data.modelRevision, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(submitted.data), /vendor\.example|text-fixture/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://vendor.example/v1/chat/completions");
  assert.equal(calls[0].body.model, config.model);
  const sent = JSON.parse(calls[0].body.messages[1].content);
  assert.deepEqual(sent, {text:"分析贴图求评价的互动",history:[]});
  assert.equal(calls[0].body.tools, undefined);
  assert.doesNotMatch(calls[0].body.messages[0].content,/needsSearch|queries|调查公开内容/);
  assert.equal(done.messages[1].model, "vendor/test-2.1");
  assert.match(p.transcript(),/分析已给材料/);
  assert.doesNotMatch(p.transcript(), /本次未联网|本次调查关注/);
  delete env.EXPAND_EXTRA_MODELS;
  const reopened = page(connect,user);
  await reopened.mount();
  reopened.act("open","v1-" + done.thread.id);
  await tick();
  assert.match(reopened.transcript(),/文字助手/);
  assert.equal(calls.length, 1);
});

test("SSE direct answer keeps the owner draft out of the conversation until completion and never loads the quoted link", async () => {
  const db = database(), env = { DEEPSEEK_API_KEY:"fixture" };
  let output, execution, threadId, visits = 0, requests = 0;
  let received;
  const previewReady = new Promise(resolve => { received = resolve; });
  const part = "**互动** 是一种手法。";
  const plan = { needsSearch:false, summary:part+"\n\n不能据此认定同源。", focus:"", criteria:[], exclusions:[],
    queries:[], targetPlatforms:[], matches:[],requireImages:false,requireComments:false };
  const emit = event => output.enqueue(new TextEncoder().encode("data: "+JSON.stringify(event)+"\n\n"));
  const fetcher = async (_url, req) => {
    requests++;
    const body = JSON.parse(req.body);
    assert.equal(body.stream,true);
    assert.equal(body.tools,undefined);
    assert.equal(JSON.parse(body.input[0].content[0].text).web,false);
    return new Response(new ReadableStream({ start(controller) {
      output = controller;
      emit({type:"response.reasoning_text.delta",delta:"private-data"});
      emit({type:"response.output_text.delta",delta:'{"needsSearch":false,"summary":"'+part});
    }}),{headers:{"Content-Type":"text/event-stream; charset=utf-8"}});
  };
  const api = service({ db, env, load:async () => ({ catalog:[],images:[],warnings:[],revision:"snapshot" }),
    modelTools:args => createModelTools({ ...args, fetch:fetcher, onPreview:async text => {
      await args.onPreview(text); received();
    }}), inspector:() => () => { visits++; } });
  const p = page((event,name) => {
    if (name !== "expandAgent") return {ok:true,messages:[]};
    const task = api.dispatch(user,JSON.parse(JSON.stringify(event)));
    if (event.action === "execute") {execution = task; threadId = event.threadId;}
    return task;
  },user);
  await p.mount(); p.draft("对照 DOM-7 和 DOM-4，不要联网，只解释这段文字 "+original); p.act("send"); await tick();
  await Promise.race([previewReady,execution.then(() => {throw Error("ended before streaming");})]);
  try {
    await p.poll();
    const owner=await api.dispatch(user,{action:"get",threadId});
    assert.equal(owner.thread.status,"running");
    assert.equal(owner.thread.progress,"正在回答…");
    assert.equal(owner.thread.preview,part);
    assert.match(p.transcript(),/data-ex-pending.*role="status"><span class="ex-operation">正在整理答复…/s);
    assert.doesNotMatch(p.transcript(),/data-ex-preview|互动|private-data|needsSearch/);
    const list = await api.dispatch(user,{action:"list"});
    assert.equal("preview" in list.threads[0],false);
    assert.equal((await api.dispatch("other-user",{action:"get",threadId})).error,"not_found");
  } finally {
    emit({type:"response.completed",response:{status:"completed",model:"deepseek-flash-2026",output:[completion(plan)]}});
    output.close();
  }
  const result = await execution;
  await p.poll();
  assert.equal(result.thread.status,"done");
  assert.equal("preview" in result.thread,false);
  assert.equal(result.messages[1].text,plan.summary);
  assert.equal(result.messages[1].model,"deepseek-flash-2026");
  assert.equal(result.messages[1].displayModel,undefined);
  assert.equal(requests,1);
  assert.equal(visits,0);
  assert.match(p.transcript(),/DeepSeek Flash-2026.*不能据此认定同源/s);
  assert.doesNotMatch(p.transcript(),/private-data|data-ex-preview|正在回答|未联网/);
  assert.deepEqual(await api.dispatch(user,{action:"get",threadId}),result);
});

test("RAD-519 with a catalog photo and echoed lessons still searches, distinguishes earlier comments, and reopens", async () => {
  const calls = [], db = database();
  const question = "找找还有没有其他话术", query = "人民大会堂前起舞 抖音 文案";
  const picture = "data:image/jpeg;base64," + read("media/rad-519-01.jpg").toString("base64");
  const fetcher = async (_url, req) => {
    const body = JSON.parse(req.body);
    const kind = body.text?.format?.name || (body.tools?.[0]?.type === "deepseek_web_search" ? "image" : "search");
    calls.push({kind,body});
    if (kind === "image") return Response.json({status:"completed",
      output:[{type:"web_search_call",kind:"image_search",status:"completed",action:{type:"search",sources:[]}}]});
    if (kind === "search") return Response.json({results:[]});
    const result = kind === "plan" ? {
      needsSearch:true,summary:"核查作品文案",focus:"同一场景如何换用其他表达",criteria:["同一场景，不同话术"],
      exclusions:["同一句的转发"],queries:[],requireComments:false,requireImages:false,targetPlatforms:["抖音"],
      matches:[],directions:[{kind:"variant",query,hypothesis:"寻找其他文案"}],
      // A real provider sometimes echoed this additional input field at the top level.
      lessons:[{decision:"exclude",reason:"unexpected provider value"}]
    } : {findings:[],queries:[],leads:[]};
    return Response.json({status:"completed",output:[completion(result)]});
  };
  const api = service({
    db, env:{DEEPSEEK_API_KEY:"fixture"},
    load:(input,signal) => loadCatalog(input,signal,async url => new Response(read(new URL(url).pathname.slice(7)))),
    modelTools:args => createModelTools({...args,fetch:fetcher}),
    inspector:()=>async()=>({status:"restricted",reason:"原页需登录"})
  });
  const queued = await api.dispatch(user,{action:"submit",requestId:"seed-519",model:"deepseek",text:question,
    searchWeb:"auto",clueIds:["RAD-519"]});
  const threadId = queued.thread.id;
  const done = await api.dispatch(user,{action:"execute",threadId});
  assert.equal(calls.filter(c=>c.kind==="plan").length,1);
  assert.equal(calls[0].body.input[0].content[1].image_url===picture,true);
  const imageSearches=calls.filter(c=>c.kind==="image");
  assert.equal(imageSearches.length,1);
  assert.equal(imageSearches[0].body.input[0].content[1].image_url===picture,true);
  // A single plan branch still needs complementary searches for an open
  // request. Keep the provider's original query and the site constraint.
  const searches = calls.filter(c=>c.kind==="search").map(c=>c.body.query);
  assert.ok(searches.some(q=>q.replace(/^site:\S+\s+/,"")===query));
  assert.match(searches[0],/图片|改图|二创/);
  assert.doesNotMatch(searches[0],/site:|遍身罗绮者/);
  assert.equal(searches.length,3);
  assert.equal(new Set(searches).size,3);
  assert.ok(searches.some(q=>q.startsWith("site:douyin.com ")));
  assert.equal(searches.filter(q=>!q.includes("遍身罗绮者")).length,2);
  assert.equal(done.thread.status,"done");
  const m = done.messages.at(-1);
  assert.equal(m.searchUsed,true);
  assert.ok(m.checks.some(c=>c.stage==="search" && c.engine==="image" && c.status==="miss"));
  assert.equal(m.stats.searches,searches.length+imageSearches.length);
  assert.ok(m.stats.searches<=m.investigation.budget.searches);
  assert.deepEqual(m.experience.lessons,[]);
  assert.doesNotMatch(JSON.stringify(done),/unexpected provider value|模型未返回可核对的完整格式/);
  assert.equal(m.stats.verified,0);
  assert.equal(m.stats.topics,0);
  assert.ok(m.checks.some(c=>c.status==="restricted"));
  assert.ok(m.matches.some(c=>c.id==="RAD-517"));
  assert.match(m.text,/他们已经代表我们过上了好日子/);
  assert.deepEqual(await api.dispatch(user,{action:"get",threadId}),done);
});
