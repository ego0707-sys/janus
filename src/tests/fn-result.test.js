"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

function unwrapFnPayload(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return null;
    try { value = JSON.parse(text); } catch (err) { return null; }
  }
  return value && typeof value === "object" ? value : null;
}

function fnResult(res) {
  if (!res || typeof res !== "object") return null;
  if (res.error && res.data == null && !res.result && !res.ok) return null;
  const payload = unwrapFnPayload(res.data) || res;
  const direct = unwrapFnPayload(payload.result);
  if (direct) return direct;
  if (payload && (payload.ok === true || payload.ok === false || payload.notices || payload.action)) return payload;
  if (res.result != null) return unwrapFnPayload(res.result);
  return payload;
}

test("legacy res.result object", () => {
  const out = fnResult({ result: { ok: true, notices: [{ id: "a" }] } });
  assert.equal(out.ok, true);
  assert.equal(out.notices.length, 1);
});

test("SDK 3 Result wrapper { data: { result } }", () => {
  const out = fnResult({ data: { requestId: "r", result: { ok: true, notices: [] } }, error: null });
  assert.equal(out.ok, true);
  assert.deepEqual(out.notices, []);
});

test("result is a JSON string without parse:true", () => {
  const out = fnResult({ result: JSON.stringify({ ok: true, notices: [{ id: "n1" }] }) });
  assert.equal(out.ok, true);
  assert.equal(out.notices[0].id, "n1");
});

test("data itself is the function return", () => {
  const out = fnResult({ data: { ok: true, posts: [] }, error: null });
  assert.equal(out.ok, true);
  assert.deepEqual(out.posts, []);
});

test("auth failure is not treated as success", () => {
  assert.equal(fnResult({ error: { message: "auth" }, data: null }), null);
  const out = fnResult({ result: { ok: false, error: "auth", notices: [] } });
  assert.equal(out.ok, false);
  assert.equal(out.error, "auth");
});
