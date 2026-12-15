"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readResponseStream } = require("../functions/expandAgent/stream");
const { createModelTools } = require("../functions/expandAgent/models");

const frame = obj => "data: " + JSON.stringify(obj) + "\n\n";
const delta = text => frame({ type: "response.output_text.delta", delta: text });
const answer = summary => JSON.stringify({ needsSearch: false, summary, queries: ["private field"] });
const final = (text = answer("完成")) => ({
  id: "response-id", status: "completed", model: "test-model", usage: { output_tokens: 10 },
  output: [{ type: "message", content: [{ type: "output_text", text }] }]
});
const complete = response => frame({ type: "response.completed", response });
function sse(text, width) {
  const bytes = Buffer.from(text);
  let i = 0;
  return new Response(new ReadableStream({
    pull(ctrl) {
      if (i >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.subarray(i, i + (width || bytes.length)));
      i += width || bytes.length;
    }
  }), { headers: { "content-type": "text/event-stream" } });
}

test("UTF-8 across byte boundaries, split CRLF, comments, multiple data lines and final provider response", async () => {
  const result = final(answer("第一行\n第二行。"));
  const text = ": keep-alive\n\n" + frame({ type: "response.created" }) +
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta",\ndata: "delta":"{ \\"needsSearch\\" : false , \\"summary\\" : \\"第一行"}\n\n' +
    delta('\\n第二行。","queries":["private field"]}') + complete(result) + "data: [DONE]\n\n";
  for (const newline of ["\n", "\r", "\r\n"]) {
    const seen = [];
    const completed = await readResponseStream(sse(text.replace(/\n/g, newline), 1), value => seen.push(value));
    assert.deepEqual(completed, result);
    assert.deepEqual(seen, ["第一行", "第一行\n第二行。"]);
  }
});

test("split JSON tokens, quotes, Unicode escapes and surrogate pairs never expose raw JSON or reasoning", async () => {
  const answerText = '录入"引文"\n\t斜杠\\ / 你好🔍 🌍';
  const encoded = '\n{\t"needsSearch":false,\r"summary": "录入\\"引文\\"\\n\\t斜杠\\\\ \\/ \\u4F60\\u597D\\uD83D\\uDD0D 🌍","private":"hidden"}';
  const text = frame({ type: "response.reasoning_text.delta", delta: answer("secret") }) +
    frame({ type: "response.output_text.done", text: answer("wrong") }) +
    encoded.split("").map(delta).join("") + complete(final(encoded));
  const seen = [];
  await readResponseStream(sse(text, 13), value => seen.push(value));
  assert.equal(seen.at(-1), answerText);
  assert.deepEqual(seen, Array.from(answerText, (_, i) => Array.from(answerText).slice(0, i+1).join("")));
});

test("search, extra properties, alternate key order, malformed prefixes and empty answers do not preview", async () => {
  for (const source of [
    '{"needsSearch":true,"summary":"secret"}',
    '{"summary":"secret","needsSearch":false}',
    '{"meta":1,"needsSearch":false,"summary":"secret"}',
    '{"nested":' + answer("secret") + '}',
    '{"needsSearch":"false","summary":"secret"}',
    '{"needsSearch":false,"summary":null}',
    '{"needs Search":false,"summary":"secret"}',
    '{"needsSearch":f alse,"summary":"secret"}',
    "ignore " + answer("secret"), answer("")
  ]) {
    const seen = [];
    const raw = final(source);
    assert.deepEqual(await readResponseStream(sse(source.split("").map(delta).join("") + complete(raw)), v => seen.push(v)), raw);
    assert.deepEqual(seen, []);
  }
});

test("awaits each preview, stops at closing quote and preserves full output beyond display budget", async () => {
  const summary = "预".repeat(12000) + "后续";
  const seen = [];
  let active = 0;
  const stream = delta('{"needsSearch":false,"summary":"预') + delta(summary.slice(1)) + delta('","other":"secret"}') + complete(final(answer(summary)));
  const completed = await readResponseStream(sse(stream), async value => {
    assert.equal(active++, 0);
    await new Promise(resolve => setImmediate(resolve));
    seen.push(value);
    active--;
  });
  assert.equal(active, 0);
  assert.deepEqual(seen, ["预", summary.slice(0,12000)]);
  assert.deepEqual(completed, final(answer(summary)));
  const cap = [];
  await readResponseStream(sse(delta(answer("甲".repeat(11999) + "🔍")) + complete(final())), v => cap.push(v));
  assert.equal(cap[0], "甲".repeat(11999));
});

test("terminal completion is required and failed envelopes never leak provider data", async () => {
  const done = complete(final());
  for (const text of [
    "", delta(answer("private")), "data: [DONE]\n\n", "data: {private}\n\n" + done,
    frame({ type: "response.failed", error: { message: "private" } }) + done,
    frame({ type: "response.incomplete" }) + done, frame({ type: "response.refusal.delta", delta: "private" }) + done,
    frame({ type: "response.output_text.delta", delta: null }) + done,
    "event: response.reasoning_text.delta\n" + delta(answer("private")) + done,
    complete(null), complete({}), complete({ ...final(), status: "incomplete" }),
    complete({ ...final(), error: { message: "private" } }), done + delta("private"), done + done, done.slice(0, -1)
  ]) {
    await assert.rejects(readResponseStream(sse(text), () => {}), { message: "模型流式响应未完整结束" });
  }
});

test("malformed UTF-8, broken transport, oversized streams and preview failures are rejected safely", async () => {
  const broken = new Response(new ReadableStream({ start(ctrl) { ctrl.error(new Error("private")); } }));
  for (const res of [
    broken, new Response(Buffer.from([0xf0, 0x9f])), new Response(new Uint8Array(4 * 1024 * 1024 + 1)),
    sse(delta('{"needsSearch":false,"summary":"\\q') + complete(final())),
    sse(delta(answer("private")) + complete(final()))
  ]) {
    await assert.rejects(readResponseStream(res, async () => { throw new Error("private"); }), { message: "模型流式响应未完整结束" });
  }
  assert.deepEqual(await readResponseStream(sse(complete(final()))), final());
});

test("all built-in Responses adapters preview the direct answer before completion and validate the final plan", async () => {
  const plan = {
    needsSearch: false, summary: "直接回答", focus: "", criteria: [], exclusions: [],
    queries: [], requireComments: false, requireImages: false, targetPlatforms: [], matches: []
  };
  const input = { text: "解释什么是线索扩线", autoSearch: true };
  const env = { OPENAI_API_KEY: "mock", XAI_API_KEY: "mock", DEEPSEEK_API_KEY: "mock" };
  for (const model of ["gpt", "grok", "deepseek"]) {
    const seen = [];
    let response, ended, request;
    const tools = createModelTools({
      model, env, fetch: async (_, options) => {
        request = JSON.parse(options.body);
        const text = JSON.stringify(response), offset = text.indexOf("回答");
        const body = new ReadableStream({ start(ctrl) {
          ended = false;
          ctrl.enqueue(Buffer.from(delta(text.slice(0, offset))));
          setImmediate(() => {
            ended = true;
            ctrl.enqueue(Buffer.from(delta(text.slice(offset)) + complete(final(text))));
            ctrl.close();
          });
        } });
        return new Response(body, { headers:{ "Content-Type":"text/event-stream; charset=utf-8" } });
      },
      onPreview: value => seen.push([value, !ended])
    });
    response = plan;
    assert.deepEqual(await tools.plan({ input }), plan);
    assert.equal(request.stream, true);
    assert.deepEqual(Object.keys(request.text.format.schema.properties).slice(0, 2), ["needsSearch", "summary"]);
    assert.deepEqual(seen, [["直接", true], ["直接回答", false]]);
    response = { ...plan, criteria: false };
    await assert.rejects(tools.plan({ input }), /格式无效/);
  }
});
