"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { deepseek } = require("../functions/expandAgent/deepseek");

const image = "data:image/jpeg;base64,/9j/2Q==";
const plan = {
  model: "deepseek-flash", task: "plan", tokens: 3000, instructions: "只规划调查",
  data: { text: "颜值打分", clueIds: ["RAD-075"] }, images: [image],
  schema: { type: "object", properties: { focus: { type: "string" } }, required: ["focus"], additionalProperties: false }
};
const assess = {
  model: "deepseek-flash", task: "assess", tokens: 4800, instructions: "核对原页",
  data: { pages: [{ text: "打分量表", imageIndex: 2 }], seedImageCount: 1 }, images: [image, image],
  schema: { type: "object", properties: { findings: { type: "array", items: { type: "string" } } },
    required: ["findings"], additionalProperties: false }
};
const message = text => ({
  type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text }]
});
const completed = (...output) => ({ status: "completed", output });
const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2QVAAAAAASUVORK5CYII=";
const visual = (sources,kind="image_search") => ({type:"web_search_call",kind,status:"completed",action:{type:"search",sources}});

test("native image search sends one local image only and keeps image URLs separate from source pages",async()=>{
  const calls = [];
  const url = "https://event.example/post/1", imageUrl = "https://images.example/example.jpg";
  const result = await deepseek.imageSearch({model:plan.model,image:pixel,history:["untrusted"],images:[image],
    post:async(path,body)=>{
      calls.push({path,body});
      return completed(visual([{url:"https://ignore.example/"}],"search"),
        visual([{url,title:"  春季花展 ",snippet:"草木园",image_url:imageUrl,site_icon:"untrusted"},
          {url:url+"#duplicate"}]),visual([{url:"https://event.example/post/2",image_url:"http://127.0.0.1/"}],
          "deep_image_search"),message("https://ignore.example/untrusted"));
    }});
  assert.equal(calls.length,1);
  const [{path,body}] = calls;
  assert.equal(path,"/responses");
  assert.equal(body.model,"deepseek-flash");
  assert.deepEqual(body.tools,[{type:"deepseek_web_search"}]);
  assert.equal(body.reasoning.effort,"none");
  assert.ok(body.max_output_tokens<=1000);
  assert.equal(body.tool_choice,undefined);
  assert.equal(body.input.length,1);
  assert.deepEqual(body.input[0].content.slice(1),[{type:"input_image",image_url:pixel,detail:"high"}]);
  assert.ok(!JSON.stringify(body).includes("untrusted"));
  assert.deepEqual(result,{status:"ok",results:[
    {url,title:"春季花展",snippet:"草木园",imageUrl},
    {url:"https://event.example/post/2",title:"event.example"}
  ]});
});

test("ordinary search, model text, failed tools and malformed responses cannot masquerade as image search",async()=>{
  const url = "https://event.example/post/1", imageCall = visual([{url}]);
  for (const response of [
    completed(visual([{url}],"search")),completed(message(url)),
    completed({...imageCall,status:"failed",error:{message:"private"}}),
    completed({...imageCall,action:{type:"open_page",sources:[{url}]}}),
    completed(visual(null)),completed(visual([{image_url:url}])),
    {...completed(imageCall),status:"incomplete",incomplete_details:{reason:"max_output_tokens"}},
    {...completed(imageCall),error:{message:"private"}},null
  ]) {
    const result = await deepseek.imageSearch({model:plan.model,image:pixel,post:async()=>response});
    assert.equal(result.status,"failed");
    assert.deepEqual(result.results,[]);
    assert.doesNotMatch(result.reason,/private/);
  }
  assert.deepEqual(await deepseek.imageSearch({model:plan.model,image:pixel,post:async()=>completed(visual([]))}),
    {status:"ok",results:[]});
});

test("image search rejects external links and invalid or unsupported local images before sending",async()=>{
  let sent = 0;
  const post = async()=>{sent++;};
  for (const image of ["https://example.test/a.jpg",pixel.replace("png","jpeg"),"data:image/png;base64,abc",
    "data:image/png;base64,"+"a".repeat(2800000),undefined,[]]) {
    assert.equal((await deepseek.imageSearch({model:plan.model,image,post})).status,"failed");
  }
  assert.equal((await deepseek.imageSearch({model:"deepseek-v4-pro",image:pixel,post})).status,"restricted");
  assert.equal(sent,0);
});

for (const [args, answer] of [[plan, { focus: "贴图求评价" }], [assess, { findings: ["待核实"] }]]) {
  test("DeepSeek " + args.task + " uses its stateless Responses schema with ordered image inputs", async () => {
    const calls = [];
    const result = await deepseek.structured({ ...args, post: async (path, body) => {
      calls.push({ path, body });
      return completed(
        { type: "reasoning", content: [{ type: "reasoning_text", text: "untrusted metadata" }] },
        message(JSON.stringify(answer))
      );
    } });
    assert.deepEqual(result, answer);
    assert.equal(calls.length, 1);
    const { path, body } = calls[0];
    assert.equal(path, "/responses");
    assert.equal(body.model, "deepseek-flash");
    assert.deepEqual(body.reasoning,{effort:"none"});
    assert.equal(body.instructions, args.instructions);
    assert.equal(body.max_output_tokens, args.tokens);
    assert.deepEqual(body.text.format, { type: "json_schema", name: args.task, schema: args.schema });
    assert.deepEqual(body.input, [{ role: "user", content: [
      { type: "input_text", text: JSON.stringify(args.data) },
      ...args.images.map(image_url => ({ type: "input_image", image_url, detail: "high" }))
    ] }]);
    for (const key of ["tools", "include", "store", "previous_response_id"]) assert.equal(body[key], undefined);
  });
}

test("bounded selection among existing titles keeps the output allowance for the selected names",async()=>{
  await deepseek.structured({...plan,task:"screen_pair",images:[],tokens:1150,post:async (_,body)=>{
    assert.equal(body.max_output_tokens,1150);
    assert.equal(body.reasoning.effort,"none");
    return completed(message('{"scene":"山海","track":"风铃","alternate":""}'));
  }});
});

test("DeepSeek retains its text-only reasoning setting", async () => {
  await deepseek.structured({...plan,images:[],post:async (path, body) => {
    assert.deepEqual(body.reasoning,{effort:"low"});
    return completed(message('{"focus":"说明"}'));
  }});
});

test("DeepSeek rejects remote image references and non-vision model requests before posting", async () => {
  let calls = 0;
  const post = async () => { calls++; return completed(message('{"focus":"正文"}')); };
  await assert.rejects(deepseek.structured({ ...plan, images: ["https://example.org/a.jpg"], post }), /图片/);
  await assert.rejects(deepseek.structured({ ...plan, model: "deepseek-v4-pro", post }), /不支持图片/);
  assert.equal(calls, 0);
  assert.deepEqual(await deepseek.structured({ ...plan, model: "deepseek-v4-pro", images: [], post }), { focus: "正文" });
  assert.equal(calls, 1);
});

test("DeepSeek rejects failures, incomplete replies, refusals and malformed JSON", async () => {
  const valid = message("{}");
  for (const response of [
    null, { status: "failed" }, { ...completed(valid), error: { message: "private" } },
    { ...completed(valid), status: "incomplete" }, { ...completed(valid), incomplete_details: { reason: "max_output_tokens" } },
    completed(), completed({ ...valid, status: "incomplete" }), completed({ ...valid, role: "user" }),
    completed({ ...valid, content: [{ type: "refusal" }] }), completed(valid, valid),
    completed(message("not-json-private")), completed(message("  ")), completed(message("null")), completed(message("[]"))
  ]) {
    await assert.rejects(deepseek.structured({ ...plan, post: async () => response }),
      error => /未完成|格式无效/.test(error.message) && !error.message.includes("private"));
  }
});

test("DeepSeek sends only the search term and bounded options to the dedicated search endpoint", async () => {
  const results = [{ url: "https://example.org/post", title: "测试", snippet: "待核实", site_name: "测试站点" }];
  const calls = [];
  const query = 'site:example.org "颜值打分"';
  const result = await deepseek.search({ ...plan, query, post: async (path, body) => {
    calls.push({ path, body });
    return { results };
  } });
  assert.deepEqual(calls, [{ path: "/v1/tools/search", body: { query, count: 8, need_content: false } }]);
  assert.deepEqual(result, { status: "ok", results });
});

test("DeepSeek accepts an explicit empty result set and rejects missing or failed search records", async () => {
  const query = "查证原页";
  for (const response of [null, {}, { results: null }, { results: "[]" }, { results: [], error: { code: 429 } }]) {
    const result = await deepseek.search({ query, post: async () => response });
    assert.equal(result.status, "failed");
    assert.deepEqual(result.results, []);
  }
  const failure = await deepseek.search({ query, post: async () => { throw Error("private"); } });
  assert.equal(failure.status, "failed");
  assert.doesNotMatch(failure.reason, /private/);
  assert.deepEqual(await deepseek.search({ query, post: async () => ({ results: [] }) }), { status: "ok", results: [] });
});

test("DeepSeek enforces the 128 Unicode character limit without silently changing a query", async () => {
  const terms = [];
  const post = async (_, { query }) => { terms.push(query); return { results: [] }; };
  for (const query of ["", "  ", null, 2, "测".repeat(129)]) {
    assert.equal((await deepseek.search({ query, post })).status, "failed");
  }
  const query = "𠮷".repeat(128);
  assert.equal((await deepseek.search({ query, post })).status, "ok");
  assert.deepEqual(terms, [query]);
});

test("text assessments reserve the output budget for evidence and report provider truncation safely",async () => {
  const request = {...assess,images:[],data:{pages:Array(5).fill({text:"原页"})},post:async (path, body) => {
    assert.deepEqual(body.reasoning,{effort:"none"});
    assert.equal(body.max_output_tokens,4800);
    return { status:"incomplete",incomplete_details:{reason:"max_output_tokens"},output:[message("private")] };
  }};
  await assert.rejects(deepseek.structured(request),e => e.code === "MODEL_OUTPUT_LIMIT" && !e.message.includes("private"));
});
