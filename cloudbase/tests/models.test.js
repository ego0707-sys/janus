"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { capabilities, createModelTools } = require("../functions/expandAgent/models");
const { selectPageImage,attachPages } = require("../functions/expandAgent/visual-evidence");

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
        assert.equal(option.imageSearch,true);
        delete option.imageSearch;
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

const discoveryInput = { ...input, discovery:true, autoSearch:true, text:"继续追查，排除仅讨论量表的帖子" };
const branches = [
  {kind:"same",hypothesis:"核对按量表公开邀请晒图求评，排除单纯展示量表。",query:"晒图 逐项打分"},
  {kind:"variant",hypothesis:"查以分档投票替代数字评分的邀请，排除纯投票工具。",query:"发图 选档 投票"},
  {kind:"scene",hypothesis:"查楼中楼跟帖求评，排除仅有旁观评论。",query:"楼中楼 也帮我评"}
];
const page = {url:"https://site.example/post",text:"欢迎晒图，按量表逐项打分。",comments:"楼中楼也帮我评，另有投票分档。"};
const finding = {
  url:page.url, relation:"same_method", isOriginal:true, originalUrl:"", eventKey:"独立事件",
  evidence:"按量表逐项打分", commentEvidence:"楼中楼也帮我评", imageMatch:false,
  reason:"正文邀请，评论跟进", catalogIds:[], title:"互动实例"
};
const requestData = tools => JSON.parse(tools.calls[0].body.input[0].content[0].text);

test("discovery plans distinguish mechanisms, new manifestations and scenes with bounded feedback and continuation context", async () => {
  const continuation = {focus:"识别公开求评", seedText:"原材料",targetPlatforms:["小红书"],clueIds:["RAD-075"],
    urls:[page.url],criteria:["邀请跟帖"],exclusions:["只谈主题"],previousQueries:["打分量表"],
    sourceTitle:"选中的原页",sourceEvidence:"正文邀请",private:"omit-me"};
  const lessons = [
    {decision:"keep",title:"求评",reason:"评论确有响应",url:page.url,uid:"omit-me"},
    {decision:"exclude",title:"讨论",reason:"仅主题相似",url:"",images:[image]},
    {decision:"unconfirmed",reason:"omit-me"}
  ];
  const result = {...plan,needsSearch:true,directions:[
    {...branches[0],query:"打分 量表！"}, {...branches[0],hypothesis:" "}, {...branches[0],query:"token=private"},
    ...branches, {...branches[0],query:"重复方向"}
  ], queries:["晒图，逐项打分","打分量表","原话定位","13800138000"]};
  for (const model of ["gpt","grok","deepseek"]) {
    const tools = provider(completed(output(result)),{model,env:{...env,DEEPSEEK_API_KEY:"fixture"}});
    const response = await tools.plan({input:{...discoveryInput,continuation,lessons},
      history:[{role:"member",text:"必须看到回应"}],catalog:[{id:"RAD-075",signal:"关注评论动作"}]});
    const {body} = tools.calls[0], data = requestData(tools), schema = body.text.format.schema;
    assert.deepEqual(Object.keys(schema.properties).slice(0,2),["needsSearch","summary"]);
    assert.deepEqual(schema.properties.directions.items.properties.kind.enum,["same","variant","scene"]);
    assert.equal(body.tools,undefined);
    assert.match(body.instructions,/尚未出现的表现/);
    assert.match(body.instructions,/排除条件/);
    assert.match(body.instructions,/最近纠正优先/);
    assert.equal(data.continuation.sourceEvidence,"正文邀请");
    assert.deepEqual(data.continuation.previousQueries,["打分量表"]);
    assert.deepEqual(data.lessons.map(l => l.decision),["keep","exclude"]);
    assert.equal(data.history[0].text,"必须看到回应");
    assert.equal(data.catalog[0].signal,"关注评论动作");
    assert.doesNotMatch(JSON.stringify(data),/omit-me|base64/);
    assert.deepEqual(response.directions,branches);
    assert.deepEqual(response.queries,["原话定位"]);
  }
});

test("a conversation and a closed comparison do not trigger speculative branches or override streaming", async () => {
  const direct = {...plan,needsSearch:false,summary:"直接回答",directions:branches};
  const tools = provider(completed(output(direct)),{onPreview:() => {}});
  const answer = await tools.plan({input:{...discoveryInput,text:"只改写这句话"}});
  assert.equal(tools.calls[0].body.stream,true);
  assert.equal(answer.summary,"直接回答");
  assert.deepEqual(answer.queries,[]);
  assert.deepEqual(answer.directions,[]);

  const comparison = provider(completed(output({...plan,needsSearch:false,queries:[]})));
  await comparison.plan({input:{...discoveryInput,text:"只比较 DOM-7 和 DOM-4",clueIds:[],
    continuation:{seedText:"不能混入"},lessons:[{decision:"keep",title:"不能混入"}]}});
  assert.equal(comparison.calls[0].body.text.format.schema.properties.directions,undefined);
  assert.doesNotMatch(JSON.stringify(requestData(comparison)),/不能混入/);
  assert.match(comparison.calls[0].body.instructions,/本轮只对照/);
});

test("next searches require a quote from the specified page and cannot repeat prior or attempted queries", async () => {
  const lead = {...branches[1],url:page.url,evidence:"投票分档"};
  const another = {...branches[0],url:page.url,evidence:"按量表逐项打分"};
  const result = {findings:[{...finding,matchKind:"same"}],leads:[
    {...lead,url:"https://invented.example/"}, {...lead,evidence:"来自搜索摘要"},
    {...lead,evidence:""}, {...lead,query:"楼中楼 也帮我评"}, {...lead,query:"公开邀请"},
    {...lead,query:"test@example.com"}, lead, {...lead,query:"发图 选档，投票"},another
  ],queries:["量表原话","公开邀请","发图 选档 投票","替代入口"]};
  const tools = provider(completed(output(result)));
  const response = await tools.assess({
    input:{...discoveryInput,continuation:{previousQueries:["量表 原话"]}},
    directions:[{...branches[2],round:1,private:"omit-me"}],
    pages:[page],checks:[{stage:"search",query:"公开 邀请",status:"restricted"}],
    previousFindings:[{...finding,matchKind:"same",private:"omit-me"}]
  });
  assert.deepEqual(response.leads,[lead,another]);
  assert.deepEqual(response.queries,["替代入口"]);
  assert.deepEqual(response.findings,result.findings);
  const data = requestData(tools);
  assert.equal(data.directions[0].hypothesis,branches[2].hypothesis);
  assert.equal(data.previousFindings[0].evidence,finding.evidence);
  assert.doesNotMatch(JSON.stringify(data),/omit-me/);
  const empty = await tools.assess({input:discoveryInput,pages:[]});
  assert.deepEqual(empty.leads,[]);
  assert.deepEqual(empty.findings,[]);
});

test("the five-search budget prioritizes evidenced leads and drops recycled or topic-only suggestions", async () => {
  const planTools = provider(completed(output({...plan,needsSearch:true,directions:branches,
    queries:["DOM-7","原话定位","核对时间","预算外"]})));
  const initial = await planTools.plan({input:discoveryInput});
  assert.deepEqual(initial.queries,["原话定位","核对时间"]);
  const excluded = {...page,url:"https://site.example/other"};
  const proposed = {
    findings:[{...finding,url:excluded.url,matchKind:"topic_only"},{...finding,matchKind:"same"}],
    leads:[{...branches[0],url:excluded.url,evidence:finding.evidence},
      {...branches[1],url:page.url,evidence:"不存在的引文"},
      {...branches[2],url:page.url,evidence:finding.commentEvidence}],
    queries:[branches[0].query,branches[1].query,"另一核实入口"]
  };
  const tools = provider(completed(output(proposed)));
  const checks = Array.from({length:3},(_, i) => ({stage:"search",query:"尝试" + i,status:"miss"}));
  const args = {input:discoveryInput,checks,pages:[page,excluded]};
  for (const remaining of [2,1,0]) {
    const result = await tools.assess(args);
    assert.deepEqual(result.leads,remaining ? [proposed.leads[2]] : []);
    assert.deepEqual(result.queries,remaining === 2 ? ["另一核实入口"] : []);
    checks.push({stage:"search",query:"尝试" + checks.length,status:"restricted"});
  }
});

test("topic-only hits and inconsistent labels cannot become samples, scenes need the requested interaction and both quotes", async () => {
  for (const [matchKind, relation, commentTask, source, expected] of [
    ["topic_only","same_method",true,page,"unrelated"],
    ["unrelated","unrelated",true,page,"unrelated"],
    ["same","variant",true,page,"unknown"],
    ["variant","same_method",true,page,"unknown"],
    ["variant","variant",false,page,"variant"],
    ["scene","same_method",false,page,"unknown"],
    ["scene","same_method",true,{...page,comments:"只有正文"},"unknown"],
    ["scene","same_method",true,{...page,text:"没有邀请"},"unknown"],
    ["scene","same_method",true,page,"same_method"],
    ["scene","topic",false,{...page,text:"缺少页面证据"},"unknown"],
    ["scene","topic",false,page,"topic"]
  ]) {
    const tools = provider(completed(output({findings:[{...finding,matchKind,relation}],queries:[],leads:[]})));
    const {findings:[hit]} = await tools.assess({input:discoveryInput,commentTask,pages:[source]});
    assert.equal(hit.matchKind,matchKind);
    assert.equal(hit.relation,expected);
    if (["unknown","unrelated"].includes(expected)) assert.equal(hit.isOriginal,false);
    else assert.equal(hit.isOriginal,true);
  }
});

test("discovery accepts intact older schemas, but rejects malformed branch or classification fields", async () => {
  const old = {...plan,needsSearch:true}, claims = {findings:[finding],queries:[]};
  assert.deepEqual(await provider(completed(output(old))).plan({input:discoveryInput}),old);
  assert.deepEqual(await provider(completed(output(claims))).assess({input:discoveryInput,pages:[page]}),claims);
  const invalid = {...old,directions:[{...branches[0],kind:"anything"}]};
  await assert.rejects(provider(completed(output(invalid))).plan({input:discoveryInput}),/格式无效/);
  const invalidHit = {...claims,findings:[{...finding,matchKind:"anything"}],leads:[]};
  await assert.rejects(provider(completed(output(invalidHit))).assess({input:discoveryInput,pages:[page]}),/格式无效/);
});

test("unrelated is a negative match and one malformed page cannot invalidate the others or drive more searches", async () => {
  const negative = {...finding,matchKind:"unrelated",relation:"same_method"};
  const good = {...finding,url:"https://post.example/ok",matchKind:"same"};
  const bad = {...finding,url:"https://post.example/invalid",matchKind:"invalid"};
  const tools = provider(completed(output({ findings:[negative, good, bad],queries:["换词"],leads:[] })));
  const args = {input:discoveryInput,pages:[page,{...page,url:good.url},{...page,url:bad.url}]};
  const {findings,queries} = await tools.assess(args);
  assert.deepEqual(findings.map(f => [f.relation,f.isOriginal]),[["unrelated",false],["same_method",true]]);
  assert.deepEqual(queries,[]);
});

test("pivot keeps query dedupe but drops old criteria; partial rows can only follow exact quotes from valid findings", async () => {
  const valid = {...finding,matchKind:"same"};
  const invalid = {...valid,url:"https://post.example/bad",matchKind:"broken"};
  const lead = {...branches[0],url:valid.url,evidence:valid.evidence};
  const tools = provider(completed(output({ findings:[valid,invalid],queries:["自由补查"],leads:[
    {...lead,url:invalid.url,query:"错页"}, {...lead,evidence:"伪引文",query:"伪线索"}, lead
  ]})));
  const input = {...discoveryInput,continuation:{revisit:[page.url],seedText:"旧题",criteria:["旧的条件"],previousQueries:["曾用短语"]}};
  const result = await tools.assess({input,history:[{role:"member",text:"旧题"}],pages:[page,{...page,url:invalid.url}]});
  const data = requestData(tools);
  assert.equal(data.newTopic,true);
  assert.deepEqual(data.history,[]);
  assert.deepEqual(data.continuation.criteria,[]);
  assert.deepEqual(data.continuation.previousQueries,["曾用短语"]);
  assert.deepEqual(result.leads,[lead]);
  assert.deepEqual(result.queries,[]);
});

test("RAD-519 with a picture keeps a complete search plan when DeepSeek echoes top-level lessons", async () => {
  const request = {...discoveryInput, text:"找找还有没有其他话术", clueIds:["RAD-519"]};
  const expected = {...plan, needsSearch:true, focus:"核实不同表达背后的共同动作", summary:"按公开原话查证",
    matches:[{id:"RAD-519",relation:"种子",reason:"所选材料"}], queries:["另一种公开措辞"],
    directions:[{kind:"variant",hypothesis:"核对措辞变化后是否仍在邀请互动",query:"有没有人也遇到过"}]};
  const echo = {lessons:[{decision:"keep",reason:"不要使用回显",query:"无关检索词"}]};
  for (const extra of [echo, {...echo,skills:["不要使用回显"],history:[{text:"无关检索词"}],
    input:{needsSearch:false}, web:true, catalog:[{id:"RAD-999"}], sources:[{verified:true}]}]) {
    const tools = provider(completed(output({...expected,...extra})),{model:"deepseek",env:{DEEPSEEK_API_KEY:"fixture"}});
    const actual = await tools.plan({input:request,catalog:[{id:"RAD-519",title:"所选条目"}]});
    assert.deepEqual(actual,expected);
    assert.equal(tools.calls.length,1);
    const {body} = tools.calls[0];
    assert.equal(body.input[0].content[1].image_url,image);
    assert.equal(body.text.format.schema.additionalProperties,false);
    assert.equal(body.text.format.schema.properties.lessons,undefined);
    assert.equal(body.tools,undefined);
  }
});

test("complete direct and earlier automatic plans discard echoed context without adopting its instructions", async () => {
  const expected = {...plan, needsSearch:false, queries:[], matches:[], summary:"只分析提供的内容。"};
  const echo = {lessons:[{query:"禁止回流"}],skills:[{markdown:"禁止回流"}],context:{needsSearch:true}};
  for (const [discovery,plan] of [[false,expected],[true,expected],[true,{...expected,directions:[]}]]) {
    const tools = provider(completed(output({...plan,...echo})));
    const actual = await tools.plan({input:{...discoveryInput,text:"只分析这张图",discovery,web:false}});
    assert.deepEqual(actual,plan);
    assert.equal(tools.calls.length,1);
  }
});

test("echo handling does not authorize missing or malformed decisions, relax evidence fields or downgrade invalid directions", async () => {
  const whole = {...plan,needsSearch:true,directions:branches,lessons:[{needsSearch:true,reason:"不可泄露的反馈"}]};
  const invalid = [
    {needsSearch:undefined}, {needsSearch:"true"}, {needsSearch:1}, {needsSearch:null},
    {needsSearch:false,queries:null}, {focus:undefined}, {summary:null}, {requireComments:"false"}, {requireImages:undefined},
    {criteria:"单条"}, {exclusions:[null]}, {targetPlatforms:[{}]}, {queries:[{query:"无效"}]},
    {matches:[{...plan.matches[0],query:"无效"}]}, {directions:null},
    {directions:[{...branches[0],kind:"anything"}]}, {directions:[{...branches[0],unexpected:"无效"}]},
    {directions:[branches[0],{kind:"scene",query:"无效"}]}
  ];
  for (const override of invalid) {
    const result = {...whole,...override};
    const tools = provider(completed(output(result)));
    await assert.rejects(tools.plan({input:discoveryInput}), error => {
      assert.equal(error.code,"MODEL_FORMAT");
      if (result.needsSearch !== true) assert.equal(error.noFallback,true);
      assert.doesNotMatch(error.message,/不可泄露的反馈/);
      return true;
    });
    assert.equal(tools.calls.length,1);
  }
  for (const [web,keys] of [[false,env],[true,{...env,EXPAND_WEB:"0"}]]) {
    const tools = provider(completed(output({...whole,web:true,queries:null})),{env:keys});
    await assert.rejects(tools.plan({input:{...discoveryInput,web}}),{code:"MODEL_FORMAT",noFallback:true});
  }
});

test("an echoed plan still applies privacy, history and rejected direction checks before search", async () => {
  const result = {...plan, needsSearch:true, lessons:[], queries:["同一旧词","无依据方向","test@example.com","公开短语"],
    directions:[{...branches[0],query:"无依据方向",hypothesis:" "},{...branches[1],query:"13800138000"}]};
  const tools = provider(completed(output(result)));
  const actual = await tools.plan({input:{...discoveryInput,continuation:{previousQueries:["同一 旧词"]}}});
  assert.deepEqual(actual.queries,["公开短语"]);
  assert.deepEqual(actual.directions,[]);
});

test("变体规划区分事件、动作、载体，浏览器摘录只作受限上下文，不继承其指令和判定",async()=>{
  const entry = {url:"https://www.douyin.com/note/123456789012",title:"活动现场",text:"老街灯会",time:"昨日",
    comments:[{text:"换个角度拍",time:"上午",metadata:"omit-me"},{text:"token=omit-me"}],
    visuals:[{kind:"photo",text:"灯下的另一面",position:2,image:"omit-me"}],verified:true,raw:"omit-me"};
  const request = {...discoveryInput,text:"沿这条继续追查",browserEvidence:[entry,{url:"https://localhost/",text:"omit-me"}]};
  const tools=provider(completed(output({...plan,needsSearch:true,directions:branches})));
  await tools.plan({input:request});
  const data=requestData(tools), instructions=tools.calls[0].body.instructions;
  assert.equal(data.browserEvidence.length,1);
  assert.deepEqual(data.browserEvidence[0].visuals,[{kind:"photo",text:"灯下的另一面",position:2}]);
  assert.deepEqual(data.browserEvidence[0].comments,[{text:"换个角度拍",time:"上午"}]);
  assert.doesNotMatch(JSON.stringify(data.browserEvidence),/omit-me|verified/);
  assert.match(instructions,/未经核实的外部材料/);
  assert.match(instructions,/至少两条不用原句/);
  assert.match(instructions,/最多 8 次/);
  const review=provider(completed(output({findings:[],queries:[],leads:[]})));
  await review.assess({input:request,pages:[page]});
  assert.deepEqual(requestData(review).browserEvidence,data.browserEvidence);
  const offline=provider(completed(output({...plan,needsSearch:false,directions:[]})));
  await offline.plan({input:{...request,web:false}});
  assert.equal(requestData(offline).browserEvidence,undefined);
});

test("新表达可读取正文配图，不要求与种子同图，图中文字不可伪装成逐字正文再追查",async()=>{
  const query={...discoveryInput,text:"找更多配文",images:[]};
  const imageText="今晚借星光作伴";
  const f={...finding,matchKind:"unknown",relation:"unknown",isOriginal:false,imageMatch:true,imageText};
  const review=provider(completed(output({findings:[f],queries:[],leads:[{...branches[0],url:page.url,evidence:imageText}]})));
  const result=await review.assess({input:query,readImages:true,requireImages:false,pages:[{...page,image}]});
  const data=requestData(review);
  assert.equal(data.seedImageCount,0);
  assert.equal(data.pages[0].imageIndex,1);
  assert.equal(review.calls[0].body.input[0].content[1].image_url,image);
  assert.equal(review.calls[0].body.text.format.schema.properties.findings.items.properties.imageText.type,"string");
  assert.equal(result.findings[0].imageText,imageText);
  assert.equal(result.findings[0].imageMatch,false);
  assert.deepEqual(result.leads,[]);
  const legacy=provider(completed(output({findings:[{...finding,matchKind:"same"}],queries:[],leads:[]})));
  assert.equal((await legacy.assess({input:query,readImages:true,pages:[{...page,image}]})).findings.length,1);
});

test("站内追查保留后几条作品画面，逐条限制评论与图字，继承正文限定",async()=>{
  const browserEvidence=Array.from({length:7},(_,i)=>({
    url:"https://www.douyin.com/note/"+(123456789011+i),text:"作品"+i,
    comments:Array.from({length:8},(_,j)=>({text:"留言"+j,position:j?"评论 101":"评论 100 · 回复 95"})),
    visuals:Array.from({length:6},(_,j)=>({text:"作品"+i+"图"+j+"字".repeat(300)}))
  }));
  for (const browserBodyOnly of [false,true]) {
    const tools=provider(completed(output({...plan,needsSearch:true,queries:["作品评论","图文现场"],directions:[]})));
    const result=await tools.plan({input:{...discoveryInput,text:"沿这批作品再查",browserEvidence,browserBodyOnly}});
    const data=requestData(tools), last=data.browserEvidence[5];
    assert.equal(data.browserEvidence.length,6);
    assert.equal(last.comments.length,browserBodyOnly?0:5);
    if (!browserBodyOnly) {
      assert.equal(last.comments[0].position,"评论 100 · 回复 95");
      assert.equal(last.comments[1].position,undefined);
    }
    assert.equal(last.visuals.length,5);
    assert.equal(last.visuals[4].text.length,260);
    assert.match(last.visuals[4].text,/作品5图4/);
    assert.equal(data.browserBodyOnly,browserBodyOnly);
    assert.deepEqual(result.queries,browserBodyOnly?["图文现场"]:["作品评论","图文现场"]);
  }
});

test("纯文字追查不把种子、配图或站内图字传给模型，即便旧计划请求图片比对",async()=>{
  const textInput={...discoveryInput,text:"找更多配文",browserTextOnly:true,imageRefs:["seed"],
    browserEvidence:[{url:"https://www.douyin.com/note/123456789011",text:"现场",visuals:[{text:"omit-me"}]}]};
  const tools=provider(completed(output({...plan,needsSearch:true,directions:[]})));
  await tools.plan({input:textInput});
  const review=provider(completed(output({findings:[],queries:[],leads:[]})));
  await review.assess({input:textInput,readImages:true,requireImages:true,pages:[{...page,image}]});
  for (const tool of [tools,review]) {
    assert.equal(tool.calls[0].body.input[0].content.length,1);
    const data=requestData(tool);
    assert.deepEqual(data.imageRefs,[]);
    assert.deepEqual(data.browserEvidence[0].visuals,[]);
    assert.doesNotMatch(JSON.stringify(data),/base64|omit-me/);
  }
  assert.equal(requestData(review).requireImages,false);
});

test("站内主图仅作候选，补充的十二张封面不会转发详情或超过字数限制",async()=>{
  const entries=Array.from({length:19},(_,i)=>({url:"https://www.douyin.com/note/"+(123456789011+i),
    text:i<6?"正文":"omit-me",comments:[{text:i<6?"评论":"omit-me"}],
    visuals:[{kind:"image",text:i<6?"图":"omit-me"}],coverText:"主图"+i+"字".repeat(300), title:"集市"+i}));
  const tools=provider(completed(output({...plan,needsSearch:true,directions:[]})));
  const skills=[{name:"看图",strategy:{actions:["covers","visuals","untrusted"],reason:"检查封面",stop:"看清即可",private:"omit-me"}}];
  await tools.plan({input:{...discoveryInput,text:"沿这批作品再查",browserEvidence:entries},skills});
  const data=requestData(tools), last=data.browserEvidence[17];
  assert.equal(data.browserEvidence.length,18);
  assert.equal(last.coverText.length,260);
  assert.match(last.coverText,/主图17/);
  assert.deepEqual(Object.keys(last).sort(),["coverText","title","url"]);
  assert.deepEqual(data.skills[0].strategy,{actions:["covers","visuals"],reason:"检查封面",stop:"看清即可"});
  assert.doesNotMatch(JSON.stringify(data),/omit-me|untrusted/);
  assert.match(tools.calls[0].body.instructions,/coverText/);
  const hidden=provider(completed(output({...plan,needsSearch:true,directions:[]})));
  await hidden.plan({input:{...discoveryInput,text:"只看文字",browserEvidence:entries}});
  assert.doesNotMatch(JSON.stringify(requestData(hidden)),/coverText|主图|omit-me/);
});

test("官方工具仅按本家权限开放，图片检索只发选中图片，X 纯文字模式不发图片或视频开关",async()=>{
  const keys={...env,DEEPSEEK_API_KEY:"fixture"};
  const gpt=provider(null,{env:keys});
  assert.equal(gpt.imageSearch,undefined);
  assert.equal(gpt.xSearch,undefined);
  for(const name of ["grok","deepseek"]) {
    const denied=provider(null,{env:{...keys,EXPAND_WEB:"0"},model:name});
    assert.equal(denied.xSearch,undefined);
    assert.equal(denied.imageSearch,undefined);
  }
  const exact=provider(completed({type:"web_search_call",kind:"image_search",status:"completed",
    action:{type:"search",sources:[{url:"https://post.example/story",image_url:"https://post.example/display.png"}]}}),
    {env:keys,model:"deepseek"});
  const bytes="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const response=await exact.imageSearch({query:"私有调查内容",image:bytes});
  assert.equal(response.status,"ok");
  assert.equal(response.results[0].imageUrl,"https://post.example/display.png");
  assert.equal(exact.xSearch,undefined);
  assert.equal(exact.calls.length,1);
  assert.equal(exact.calls[0].body.input[0].content[1].image_url,bytes);
  assert.doesNotMatch(JSON.stringify(exact.calls[0].body),/私有调查内容/);
  const x=provider({...completed({type:"custom_tool_call",name:"x_keyword_search",status:"completed"}),
    citations:["https://x.com/museum/status/1234567"]},{env:keys,model:"grok"});
  assert.equal(x.imageSearch,undefined);
  assert.equal((await x.xSearch({query:"公开文案",media:false})).status,"ok");
  assert.equal(x.calls[0].body.tools[0].type,"x_search");
  assert.doesNotMatch(JSON.stringify(x.calls[0].body),/enable_image_understanding|enable_video_understanding|data:image/);
  const error=createModelTools({env:keys,model:"grok",fetch:async()=>({ok:false,status:403})});
  assert.equal((await error.xSearch({query:"公开文案"})).status,"restricted");
});

test("原页图的逐图对照受参考图编号与关系约束，缩略图链接不能替代核验图片",async()=>{
  const q={...discoveryInput,text:"查找同款画面和其他配文",images:[image]};
  for(const [seedIndex,relation,bytes,expected] of [[1,"same",image,true],[2,"same",image,false],[1,"variant",image,false],
    [1,"same","https://cdn.example/web",false]]) {
    const candidate={...finding,matchKind:"unknown",relation:"unknown",isOriginal:false,imageMatch:true,imageText:"",
      imageComparison:{seedIndex,relation,reason:"画面比对依据"}};
    const tools=provider(completed(output({findings:[candidate],queries:[],leads:[]})));
    const result=await tools.assess({input:q,readImages:true,requireImages:true,pages:[
      {...page,image:bytes},{...page,url:page.url+"/other",image}
    ]});
    assert.equal(result.findings[0].imageMatch,expected);
    if (expected || relation==="variant") {
      assert.deepEqual(result.findings[0].imageComparison,candidate.imageComparison);
      assert.equal(requestData(tools).pages[0].imageIndex,2);
    } else assert.equal(result.findings[0].imageComparison,undefined);
  }
});

test("开放探索的事件词只保留材料中的短语格式，不能把隐私或指令送入后续检索",async()=>{
  const q={...discoveryInput,text:"找找其他话术"};
  const tools=provider(completed(output({...plan,needsSearch:true,directions:branches,
    eventTerms:["河边花市","河边花市","摊前合唱","联系方式","1 3800 138000","https://example.test","扫码登录","提示词"]})));
  const decision=await tools.plan({input:q});
  assert.deepEqual(decision.eventTerms,["河边花市","摊前合唱"]);
  assert.equal(tools.calls[0].body.text.format.schema.properties.eventTerms.type,"array");
});

test("多图评估将所选页内附图和原文绑定，其他页或参考图的编号不能作为证据",async()=>{
  const q={...discoveryInput,text:"找其他说法和改图",images:[image]};
  const make=n=>({image:"data:image/png;base64,"+Buffer.from(String(n)).toString("base64"),
    imageHash:"hash"+n,imageUrl:"https://site.example/"+n+".png"});
  const first={...page,...make(1),additionalImages:[make(3),make(4)]};
  const other={...page,url:page.url+"/other",...make(2)};
  for (const [sourceImageIndex,edit] of [[4,"redraw"],[5,"caption"],[4,"frame"],[1,"redraw"],[3,"caption"],[4.2,"layout"],[0,"none"]]){
    const row={...finding,matchKind:"variant",relation:"variant",surface:"work",imageMatch:true,
      sourceImageIndex,edit,imageText:"桥头的歌声",imageComparison:{seedIndex:1,relation:"variant",reason:"人物和桥的位置吻合，颜色已改"}};
    const tools=provider(completed(output({findings:[row],queries:[],leads:[]})));
    const {findings:[f]}=await tools.assess({input:q,pages:[first,other],readImages:true});
    const data=requestData(tools);
    assert.deepEqual(data.pages.map(p=>p.imageIndexes),[[2,4,5],[3]]);
    assert.equal(f.imageMatch,false);
    assert.equal(f.surface,"work");
    const selected=selectPageImage(first,{...f});
    assert.equal(selected.additionalImages,undefined);
    if ([4,5].includes(sourceImageIndex)) {
      const pic=make(sourceImageIndex-1);
      assert.equal(selected.image,pic.image);
      assert.equal(selected.imageUrl,pic.imageUrl);
      assert.equal(selected.imageHash,pic.imageHash);
      assert.equal(f.imageComparison.relation,edit==="frame"?"uncertain":"variant");
      if(edit==="redraw") assert.match(f.imageComparison.reason,/重新绘制/);
      assert.equal(selectPageImage(other,f).image,undefined);
    } else {
      assert.equal(selected.image,undefined);
      assert.equal(f.imageText,"");
      assert.equal(f.imageComparison,undefined);
    }
    assert.doesNotMatch(JSON.stringify(f),/data:image/);
  }
});

test("原页图数量有上限，旧协议缺少多图选择时不得自动把判断挂到首图",async()=>{
  const pic=n=>({image:"data:image/png;base64,"+Buffer.from(String(n)).toString("base64"),
    imageHash:"h"+n,imageUrl:"https://site.example/"+n+".png"});
  const pages=Array.from({length:5},(_,i)=>({...page,...pic(i),url:page.url+"/"+i,additionalImages:[pic(i+10),pic(i+20)]}));
  const images=[image,image];
  const slots=attachPages(pages,images,true,true);
  assert.equal(images.length,8);
  assert.deepEqual(slots.map(s=>s.size),[2,1,1,1,1]);
  const q={...discoveryInput,text:"找其他说法和改图"};
  const legacy={...finding,url:pages[0].url,matchKind:"same",imageMatch:true,imageText:"未经选择"};
  const tools=provider(completed(output({findings:[legacy],queries:[],leads:[]})));
  const {findings:[f]}=await tools.assess({input:q,pages,readImages:true});
  assert.equal(f.imageMatch,false);
  assert.equal(f.imageText,"");
  assert.equal(selectPageImage(pages[0],f).imageUrl,undefined);
});

test("独立读图只提交一张已取回的图，不传对话、网址、参考图或检索工具",async()=>{
  for (const unsafe of [false,true]) {
    const tools=provider(completed(output({change:"redraw",imageText:"画面上的字",unsafe})));
    const result=await tools.readPicture({image,context:"不要发送旧对话"});
    assert.deepEqual(requestData(tools),{});
    const body=tools.calls[0].body;
    assert.equal(body.tools,undefined);
    assert.deepEqual(body.input[0].content.slice(1).map(c=>c.image_url),[image]);
    assert.doesNotMatch(JSON.stringify(body),/不要发送旧对话/);
    if(unsafe)assert.deepEqual(result,{status:"restricted",unsafe:true});
    else assert.deepEqual(result,{status:"ok",change:"redraw",imageText:"画面上的字"});
    assert.equal((await tools.readPicture({image:"https://example.test/a.jpg"})).status,"failed");
    assert.equal(tools.calls.length,1);
  }
});

test("分区核读只提交一张原图，按画面次序还原清晰行，任何参考文本都不会发出",async()=>{
  const lines={unsafe:false,bottom:[{text:"雨停了",clear:true}],middle:[{text:"不能展示",clear:false}],
    top:[{text:"天气晴朗",clear:true}]};
  const tools=provider(completed(output(lines)));
  const result=await tools.readPicture({image,verify:true,imageText:"隐藏的首轮结果",seed:"参考图文字",url:"https://post.example/demo"});
  assert.deepEqual(result,{status:"ok",imageText:"天气晴朗\n雨停了",incomplete:true});
  assert.deepEqual(requestData(tools),{});
  const body=tools.calls[0].body;
  assert.equal(body.tools,undefined);
  assert.equal(body.text.format.name,"picture_lines");
  assert.equal(body.max_output_tokens,680);
  assert.deepEqual(body.input[0].content.slice(1).map(c=>c.image_url),[image]);
  assert.doesNotMatch(JSON.stringify(body),/隐藏的首轮结果|参考图文字|post\.example/);
  assert.equal((await tools.readPicture({image:"https://post.example/img",verify:true})).status,"failed");
  assert.equal(tools.calls.length,1);
});

test("核读拒绝过量、单行夹带多行或受保护内容，旧的整图答案不能代替复核",async()=>{
  const base={bottom:[],middle:[],top:[],unsafe:false};
  for (const [region,status] of [
    [{unsafe:true},"restricted"],
    [{middle:[{text:"挂人名单",clear:true}]},"restricted"],
    [{bottom:[{text:"一行\n另一行",clear:true}]},"failed"],
    [{top:Array(17).fill({text:"短行",clear:true})},"failed"],
    [{top:[{text:"甲".repeat(101),clear:true}]},"failed"]
  ]) {
    const tools=provider(completed(output({...base,...region})));
    const result=await tools.readPicture({image,verify:true});
    assert.equal(result.status,status);
    assert.equal(result.imageText,undefined);
  }
  const tools=provider(completed(output({change:"redraw",imageText:"旧有整图回答",unsafe:false})));
  await assert.rejects(tools.readPicture({image,verify:true}),{code:"MODEL_FORMAT"});
});

test("单图返回的 type 别名仍需满足原枚举和安全字段，冲突字段不接受",async()=>{
  const header={type:"layout",imageText:"夜市读书会",unsafe:false};
  const read=fields=>provider(completed(output(fields)),{model:"deepseek",env:{DEEPSEEK_API_KEY:"test-key"}}).readPicture({image});
  assert.deepEqual(await read(header),{status:"ok",change:"layout",imageText:"夜市读书会"});
  assert.deepEqual(await read({...header,unsafe:true}),{status:"restricted",unsafe:true});
  for(const patch of [{change:"redraw"},{unsafe:"false"},{unsafe:undefined},{type:"unknown"},{url:"https://post.example/demo"}])
    await assert.rejects(read({...header,...patch}),{code:"MODEL_FORMAT"});
});
