"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { callerUid, uidFrom, createdAtMs } = require("./callerUid");

test("uidFrom reads common shapes", () => {
  assert.equal(uidFrom({ uid: "u1" }), "u1");
  assert.equal(uidFrom({ userInfo: { uid: "u2" } }), "u2");
  assert.equal(uidFrom({ user: { user_id: "u3" } }), "u3");
  assert.equal(uidFrom(null), "");
});

test("callerUid prefers auth then context", async () => {
  const app = {
    auth() {
      return { getUserInfo() { return { uid: "from-auth" }; } };
    }
  };
  assert.equal(await callerUid(app, { userInfo: { uid: "from-event" } }, {}), "from-auth");
  assert.equal(await callerUid({}, { userInfo: { uid: "from-event" } }, {}), "from-event");
  assert.equal(await callerUid({ auth: { getUserInfo() { return { customUserId: "c1" }; } } }, {}, {}), "c1");
});

test("createdAtMs accepts date-like values", () => {
  assert.equal(createdAtMs(1700000000000), 1700000000000);
  assert.ok(createdAtMs(new Date("2026-12-01T00:00:00+08:00")) > 0);
  assert.equal(createdAtMs(null), 0);
});
