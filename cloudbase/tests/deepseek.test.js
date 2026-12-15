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
