"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { capabilities, createModelTools } = require("../functions/expandAgent/models");

const env = { OPENAI_API_KEY: "test-gpt", XAI_API_KEY: "test-grok" };
const image = "data:image/jpeg;base64,/9j/2Q==";
const plan = {
  focus: "同款互动", criteria: ["出现打分"], exclusions: ["仅题材相同"], queries: ["量表"],
  summary: "按量表打分", requireComments: true, requireImages: false, targetPlatforms: ["小红书"],
  matches: [{ id: "RAD-075", relation: "种子", reason: "用户选取" }]
};
const input = { text: "查同款", images: [image], clueIds: ["RAD-075"], web: true };
const output = (text, annotations = []) => ({
  type: "message", content: [{ type: "output_text", text: JSON.stringify(text), annotations }]
});
const completed = (...items) => ({ status: "completed", output: items });

function provider(response, options = {}) {
  const calls = [];
  const tools = createModelTools({
    model: "gpt", env, fetch: async (url, opts) => {
      calls.push({ url, ...opts, body: JSON.parse(opts.body) });
      return { ok: true, json: async () => response };
    }, ...options
  });
  return Object.assign(tools, { calls });
}

test("models come only from configured server keys and web access can be disabled", async () => {
  const expected = models => ({ models, web:models.length > 0, searchMode:"auto",
    modelOptions:["GPT","Grok","DeepSeek"].map(label => ({
      id:label.toLowerCase(), label, enabled:models.includes(label.toLowerCase()), vision:true, web:true
    })) });
  function check(keys, models) {
    const cap = capabilities(keys);
    for (const option of cap.modelOptions) if (option.enabled) {
      assert.match(option.revision,/^[0-9a-f]{64}$/);
      assert.equal(option.model, {gpt:"gpt-6.3-astra",grok:"grok-4.7",deepseek:"deepseek-flash"}[option.id]);
      if (option.id === "deepseek") {
        assert.equal(option.displayModel,"DeepSeek V4.1 Flash · 1214");
        delete option.displayModel;
      }
      delete option.model;
      delete option.revision;
    }
    assert.deepEqual(cap, expected(models));
  }
  check({}, []);
  check({ OPENAI_API_KEY: " ", XAI_API_KEY: "key" }, ["grok"]);
  check(env, ["gpt","grok"]);
  check({ DEEPSEEK_API_KEY:"fixture" }, ["deepseek"]);
  assert.throws(() => createModelTools({ model: "grok", env: {} }), /未配置/);
  assert.throws(() => createModelTools({ model: "__proto__", env }), /未配置/);
  const tools = provider(null, { env: { ...env, EXPAND_WEB: "0" } });
  assert.equal((await tools.search({ query: "test" })).status, "restricted");
  assert.equal(tools.calls.length, 0);
});

for (const [model, host, defaultId] of [["gpt", "api.openai.com", "gpt-6.3-astra"], ["grok", "api.x.ai", "grok-4.7"]]) {
  test(model + " /v1/responses submits only this turn's images and bounded context", async () => {
    const tools = provider({ ...completed(output(plan)), model:model + "-snapshot" }, { model });
    const response = await tools.plan({
      input, history: [{ role: "member", text: "不要仅题材相同", owner: "private", images: ["private"] }],
      catalog: [{ id: "RAD-075", title: "打分", private: "private" }],
      skills: [{ name: "核实", markdown: "查评论", owner: "private" }]
    });
    assert.deepEqual(response, plan);
    const c = tools.calls[0];
    assert.equal(c.url, "https://" + host + "/v1/responses");
    assert.equal(c.headers.Authorization, "Bearer test-" + model);
    assert.equal(c.redirect, "error");
    assert.equal(c.body.store, false);
    assert.equal(c.body.model, defaultId);
    assert.equal(tools.modelId, model + "-snapshot");
    assert.equal(c.body.text.format.type, "json_schema");
    assert.equal(c.body.tools, undefined);
    assert.equal(c.body.input[0].content[1].image_url, image);
    const text = c.body.input[0].content[0].text;
    assert.match(text, /查评论/);
    assert.match(text, /不要仅题材相同/);
    assert.doesNotMatch(text, /private|base64/);
  });
}

test("GPT searches use annotated URLs and tool sources, ignoring text links and duplicate anchors", async () => {
  const tools = provider(completed(
    { type: "web_search_call", status: "completed", action: { sources: [
      { url: "https://a.com/post#comment" }, { url: "https://b.com/first" },
      { url: "javascript:alert(1)" }, { url: "https://admin:x@c.com/" }
    ] } },
    output("https://invented.example/", [{ type: "url_citation", url: "https://a.com/post", title: "原页" }])
  ), { env: { ...env, OPENAI_MODEL: "test-gpt-id" } });
  const result = await tools.search({ query: "量表", focus: "private" });
  assert.equal(tools.modelId, "test-gpt-id");
  assert.equal(result.status, "ok");
  assert.deepEqual(result.results.map(r => r.url), ["https://a.com/post", "https://b.com/first"]);
  const body = tools.calls[0].body;
  assert.deepEqual(body.tools, [{ type: "web_search" }]);
  assert.deepEqual(body.include, ["web_search_call.action.sources"]);
  assert.equal(body.tool_choice, "required");
  assert.doesNotMatch(JSON.stringify(body.input), /private/);
});

test("Grok uses its native tool budget and citation metadata", async () => {
  const tools = provider({ ...completed(output("未核实")), citations: ["https://example.org/a"] }, { model: "grok" });
  assert.equal((await tools.search({ query: "量表" })).results[0].url, "https://example.org/a");
  const body = tools.calls[0].body;
  assert.equal(body.max_turns, 2);
  assert.equal(body.include, undefined);
  assert.deepEqual(body.tools, [{ type: "web_search" }]);
});

test("sensitive contact details, credentials and links with query strings stay outside search", async () => {
  const tools = provider(null);
  for (const query of ["example@example.com","token=private","https://example.test/x?sig=value","13800138000"]) {
    assert.equal((await tools.search({ query })).status, "restricted");
  }
  assert.equal((await tools.search({ query: "" })).status, "failed");
  assert.equal(tools.calls.length, 0);
});

test("failed, skipped and incomplete searches cannot be reported as misses", async () => {
  for (const response of [
    completed(output("https://invented.example")),
    completed({ type: "web_search_call", status: "failed" }),
    { status: "incomplete", output: [{ type: "web_search_call", status: "completed" }] }
  ]) assert.equal((await provider(response).search({ query: "test" })).status, "failed");
  const zero = provider(completed({ type: "web_search_call", status: "completed" }));
  assert.deepEqual(await zero.search({ query: "test" }), { status: "ok", results: [] });
});

test("assessment filters invented pages, forwards comments and cannot infer a visual match without captured bytes", async () => {
  const finding = {
    url: "https://example.org/post", relation: "variant", isOriginal: false, originalUrl: "",
    eventKey: "event1", evidence: "打分评论", commentEvidence: "晒图求评",
    imageMatch: true, reason: "画面待核", catalogIds: [], title: "测试"
  };
  const tools = provider(completed(output({ findings: [finding, { ...finding, url: "https://invented.example/" }], queries: ["下轮"] })));
  const args = { input, requireImages: true, pages: [{ url: finding.url, text: "打分评论", comments: "晒图求评", screenshot: "https://unverified.example" }] };
  const result = await tools.assess(args);
  assert.deepEqual(result.findings, [{ ...finding, imageMatch: false }]);
  const content = tools.calls[0].body.input[0].content;
  assert.equal(content.length, 2);
  assert.match(content[0].text, /晒图求评/);
  assert.doesNotMatch(content[0].text, /unverified/);
  args.pages[0].screenshot = image;
  assert.equal((await tools.assess(args)).findings[0].imageMatch, true);
  assert.equal(tools.calls[1].body.input[0].content.length, 3);
  args.pages[0].image = image;
  assert.equal((await tools.assess(args)).findings[0].imageMatch, true);
  assert.match(tools.calls[2].body.input[0].content[0].text, /原页配图/);
});

test("invalid models, refusals, provider failures and cancellations produce safe errors", async () => {
  await assert.rejects(provider(completed(output({ ...plan, requireImages: "false" }))).plan({ input }), /格式无效/);
  await assert.rejects(provider(completed({ type: "message", content: [{ type: "refusal" }] })).plan({ input }), /未完成/);
  const secret = "sensitive";
  const tools = provider(null, { fetch: async () => { throw Error(secret); } });
  assert.doesNotMatch((await tools.search({ query: "test" })).reason, /sensitive/);
  const ctrl = new AbortController();
  const pending = provider(null, {
    signal: ctrl.signal,
    fetch: async (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", reject))
  }).plan({ input });
  ctrl.abort();
  await assert.rejects(pending, /取消/);
});

test("auto mode requests an explicit search decision before any provider can use a tool", async () => {
  const withAuto = { ...input, autoSearch:true };
  for (const model of ["gpt","grok","deepseek"]) {
    const keys = { ...env, DEEPSEEK_API_KEY:"fixture" };
    const tools = provider(completed(output({...plan,needsSearch:false})),{model,env:keys});
    assert.equal((await tools.plan({input:withAuto})).needsSearch,false);
    const {body} = tools.calls[0];
    assert.ok(body.text.format.schema.required.includes("needsSearch"));
    assert.equal(body.tools,undefined);
    assert.match(body.instructions,/改写/);
    for (const result of [plan,{...plan,needsSearch:"false"}]) {
      const bad = provider(completed(output(result)),{model,env:keys});
      await assert.rejects(bad.plan({input:withAuto}),/格式无效/);
    }
  }
});

test("direct comparisons isolate typed and selected IDs, distinguish source posts and keep corrections", async () => {
  const { clues } = require("../../src/clues.json");
  const ids = ["DOM-7", "DOM-4"];
  const catalog = ["DOM-4", "RAD-075", "DOM-7"].map(id => clues.find(c => c.id === id));
  const history = [
    { role:"user", text:"之前单独看 RAD-075" },
    { role:"reply", text:"错误答案：发生在同一作品页", sources:[{url:"https://noise.example/"}] },
    { role:"member", text:"请区分互动方式和事件本身。" }
  ];
  for (const [text, clueIds] of [
    ["【扩线验收】不要联网。只根据目录，DOM-7 和 DOM-4 的评论区互动有什么相似之处？为什么应算两个独立事件？请简短分两点回答。", []],
    ["dom-7 和 DOM-4 算同一事件吗？请用一句话回答。", []],
    ["不要扩线，简短比较所选线索的异同。", ids],
    ["对照 DOM-7 和选中的条目，有什么区别？", ["DOM-4"]]
  ]) {
    const tools = provider(completed(output({ ...plan, needsSearch:false, queries:[] })));
    const reply = await tools.plan({ input:{text,clueIds,autoSearch:true,web:true}, catalog, history,
      skills:[{name:"无关经验",markdown:"另一例 RAD-075"}] });
    const body = tools.calls[0].body;
    const data = JSON.parse(body.input[0].content[0].text);
    assert.deepEqual(data.clueIds, ids);
    assert.deepEqual(data.catalog.map(c => c.id), ids);
    assert.deepEqual(data.catalog.map(c => c.postId), ["RucjUpCYB", "Ru4XtbwPN"]);
    assert.match(data.catalog[0].signal, /只赞不回复/);
    assert.match(data.catalog[1].summary, /不是同一事件/);
    assert.equal(data.text, text);
    assert.deepEqual(data.history.map(m => m.text), [history.at(-1).text]);
    assert.doesNotMatch(JSON.stringify(data), /RAD-075|noise\.example|错误答案|无关经验/);
    assert.match(body.instructions, /不同作品页/);
    assert.match(body.instructions, /字数、句数/);
    assert.match(body.instructions, /指定点数，每点一句/);
    assert.match(body.instructions, /needsSearch=false/);
    assert.deepEqual(reply.matches, []); // The mock model tried to add RAD-075.
  }
});

test("missing requested IDs stay missing, with no substitution by nearby catalog entries", async () => {
  const tools = provider(completed(output({ ...plan, needsSearch:false })));
  const clueIds = ["RAD-123","RAD-456"];
  await tools.plan({ input:{text:"对比两条线索",clueIds,autoSearch:true,web:false},
    catalog:[{id:"RAD-124",title:"不应参与"}, {id:"RAD-123",title:"已提供",url:"https://x.com/author/status/12345"}] });
  const data = JSON.parse(tools.calls[0].body.input[0].content[0].text);
  assert.deepEqual(data.clueIds, clueIds);
  assert.deepEqual(data.catalog.map(c => c.id), ["RAD-123"]);
  assert.equal(data.catalog[0].postId,"12345");
});

test("discovery, cross-event questions and later assessment retain other relevant candidates", async () => {
  const catalog = ["DOM-7","DOM-4","DOM-8"].map(id => ({id,title:"条目 " + id}));
  const clueIds = ["DOM-7","DOM-4"];
  for (const text of ["", "不要联网找同款", "不要联网找同款，对比相似之处", "比较后继续扩线", "跨事件比较手法", "目录还有没有其他相似事件？", "找更多相似线索"]) {
    const tools = provider(completed(output({ ...plan, needsSearch:true })));
    await tools.plan({ input:{text,clueIds,autoSearch:true,web:true},catalog });
    const data = JSON.parse(tools.calls[0].body.input[0].content[0].text);
    assert.deepEqual(data.catalog.map(c => c.id), catalog.map(c => c.id));
    assert.doesNotMatch(tools.calls[0].body.instructions,/本轮只对照/);
  }
  const tools = provider(completed(output({findings:[],queries:[]})));
  await tools.assess({input:{text:"对比两条",clueIds,autoSearch:true,web:true},catalog,pages:[]});
  const data = JSON.parse(tools.calls[0].body.input[0].content[0].text);
  assert.deepEqual(data.catalog.map(c => c.id), catalog.map(c => c.id));
});
