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

test("photo-only UI submit → model request → search → public original & comments → follow-up → poll and reopen", async () => {
  const calls = [], inspected = [], db = database();
  const env = { OPENAI_API_KEY:"fixture", OPENAI_MODEL:"gpt-test" };
  const fetcher = async (_url, req) => {
    const body = JSON.parse(req.body);
    const kind = body.text?.format?.name || "search";
    calls.push({ kind, body });
    const output = [];
    if (kind === "plan") output.push(completion({
      focus:"核实量表和评论区贴图求评价", criteria:["量表","贴图求评价"], exclusions:["境外转帖"],
      summary:"根据截图查量表、评论与原帖", queries:["十分制量表 贴图求评价"],
      targetPlatforms:["小红书"], matches:[], requireImages:true, requireComments:true
    }));
    else if (kind === "search") {
      const first = calls.filter(r => r.kind === "search").length === 1;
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
  assert.equal(calls[0].body.input[0].content[1].image_url, image);
  assert.ok(calls.filter(item => item.kind === "search").length >= 2);
  assert.ok(inspected.includes(original));
  assert.equal(answer.sources.filter(s => s.verified).length, 1, JSON.stringify(answer));
  assert.equal(answer.sources.find(s => s.verified).evidenceRunId, submitted.runId);
  assert.doesNotMatch(JSON.stringify(done), /data:image/);
  assert.match(p.transcript(),/已核实原帖/);
  assert.match(p.transcript(),/查看证据原图/);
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
