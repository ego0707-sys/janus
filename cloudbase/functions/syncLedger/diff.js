"use strict";

/**
 * Compare two published ledgers.
 *
 * A missing previous ledger is the baseline: record it and emit nothing.
 * A new id is a new clue. An existing id is a new sample only when
 * sampleCount or imageCount grows. Discovery time is not a supplement signal.
 */

function num(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function radNum(id) {
  const m = String(id || "").match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

function newClueTitle(id, title) {
  const text = String(title || "").replace(/\s+/g, " ").trim();
  return text ? "发现新线索 " + id + " " + text : "发现新线索 " + id;
}

function newSampleTitle(id) {
  return id + " 有新样本";
}

function notificationId(event) {
  if (!event || !event.clueId) throw new Error("event missing clue");
  if (event.type === "new_clue") return "new_clue_" + event.clueId;
  return "new_sample_" + event.clueId + "_" + num(event.sampleCount) + "_" + num(event.imageCount);
}

function indexClues(clues) {
  if (!Array.isArray(clues) || clues.length === 0) {
    throw new Error("ledger missing clues");
  }
  const map = {};
  for (const clue of clues) {
    if (!clue || !clue.id) throw new Error("clue missing id");
    if (map[clue.id]) throw new Error("duplicate clue id");
    map[clue.id] = {
      title: String(clue.title || ""),
      imageCount: num(clue.imageCount),
      sampleCount: num(clue.sampleCount),
    };
  }
  return map;
}

function diffLedger(prev, next) {
  const nextMap = indexClues(next && next.clues);
  const state = {
    revision: (next && next.revision) || "",
    clues: {},
  };
  for (const [id, clue] of Object.entries(nextMap)) {
    state.clues[id] = {
      imageCount: clue.imageCount,
      sampleCount: clue.sampleCount,
    };
  }
  const prevClues = prev && prev.clues && typeof prev.clues === "object" ? prev.clues : null;
  if (!prevClues) {
    return { seeded: true, events: [], state: state };
  }

  const events = [];
  for (const [id, clue] of Object.entries(nextMap)) {
    const old = prevClues[id];
    if (!old) {
      events.push({
        type: "new_clue",
        clueId: id,
        title: newClueTitle(id, clue.title),
        imageCount: clue.imageCount,
        sampleCount: clue.sampleCount,
      });
      continue;
    }
    const imageUp = clue.imageCount > num(old.imageCount);
    const sampleUp = clue.sampleCount > num(old.sampleCount);
    if (imageUp || sampleUp) {
      events.push({
        type: "new_sample",
        clueId: id,
        title: newSampleTitle(id),
        imageCount: clue.imageCount,
        sampleCount: clue.sampleCount,
      });
    }
  }
  events.sort((a, b) => {
    if (a.type !== b.type) return a.type === "new_clue" ? -1 : 1;
    return radNum(b.clueId) - radNum(a.clueId);
  });
  return { seeded: false, events: events, state: state };
}

module.exports = {
  diffLedger,
  notificationId,
  newClueTitle,
  newSampleTitle,
};
