"use strict";

const assert = require("assert");
const { diffLedger, notificationId } = require("./diff");

function clue(id, extra) {
  return Object.assign({
    id: id,
    title: id + " 标题",
    imageCount: 1,
    sampleCount: 1,
    foundAt: "11月28日 08:00",
  }, extra || {});
}

function ledger(clues, revision) {
  return { schema: 1, revision: revision || "rev", clues: clues };
}

const base = ledger([clue("RAD-014", { imageCount: 2, sampleCount: 1 }), clue("RAD-076")]);
const seeded = diffLedger(null, base);
assert.strictEqual(seeded.seeded, true);
assert.deepStrictEqual(seeded.events, []);
assert.strictEqual(seeded.state.clues["RAD-076"].imageCount, 1);

const sameTime = diffLedger(seeded.state, ledger([
  clue("RAD-014", { imageCount: 2, sampleCount: 1, foundAt: "11月29日 23:59" }),
  clue("RAD-076", { title: "另一个标题" }),
], "rev-2"));
assert.strictEqual(sameTime.seeded, false);
assert.deepStrictEqual(sameTime.events, []);

const added = diffLedger(seeded.state, ledger([
  clue("RAD-014", { imageCount: 2, sampleCount: 1 }),
  clue("RAD-076"),
  clue("RAD-077", { title: "新的一条", imageCount: 3, sampleCount: 2 }),
]));
assert.strictEqual(added.events.length, 1);
assert.strictEqual(added.events[0].type, "new_clue");
assert.strictEqual(added.events[0].clueId, "RAD-077");
assert.ok(added.events[0].title.indexOf("发现新线索") === 0);
assert.ok(added.events[0].title.indexOf("RAD-077") !== -1);
assert.ok(added.events[0].title.indexOf("新的一条") !== -1);
assert.strictEqual(notificationId(added.events[0]), "new_clue_RAD-077");

const sample = diffLedger(seeded.state, ledger([
  clue("RAD-014", { imageCount: 3, sampleCount: 1 }),
  clue("RAD-076"),
]));
assert.strictEqual(sample.events.length, 1);
assert.strictEqual(sample.events[0].type, "new_sample");
assert.strictEqual(sample.events[0].title, "RAD-014 有新样本");
assert.strictEqual(notificationId(sample.events[0]), "new_sample_RAD-014_1_3");

const byPosts = diffLedger(seeded.state, ledger([
  clue("RAD-014", { imageCount: 2, sampleCount: 2 }),
  clue("RAD-076"),
]));
assert.strictEqual(byPosts.events.length, 1);
assert.strictEqual(byPosts.events[0].type, "new_sample");
assert.strictEqual(byPosts.events[0].clueId, "RAD-014");

const shrunk = diffLedger(seeded.state, ledger([
  clue("RAD-014", { imageCount: 1, sampleCount: 1 }),
  clue("RAD-076"),
]));
assert.deepStrictEqual(shrunk.events, []);

const both = diffLedger(seeded.state, ledger([
  clue("RAD-010", { imageCount: 4, sampleCount: 4 }),
  clue("RAD-014", { imageCount: 4, sampleCount: 2 }),
  clue("RAD-077", { title: "后到" }),
  clue("RAD-076"),
]));
assert.deepStrictEqual(both.events.map((ev) => ev.type + ":" + ev.clueId), [
  "new_clue:RAD-077",
  "new_clue:RAD-010",
  "new_sample:RAD-014",
]);

assert.throws(() => diffLedger(null, ledger([])), /missing clues/);

const again = diffLedger(sample.state, ledger([
  clue("RAD-014", { imageCount: 3, sampleCount: 1 }),
  clue("RAD-076"),
]));
assert.deepStrictEqual(again.events, []);
assert.strictEqual(notificationId(sample.events[0]), notificationId({
  type: "new_sample",
  clueId: "RAD-014",
  sampleCount: 1,
  imageCount: 3,
}));

console.log("diff tests ok");
