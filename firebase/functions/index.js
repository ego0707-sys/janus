"use strict";

/**
 * Fan-out for 清澜书 in-site notifications.
 *
 * pollLedger reads the public GitHub Pages manifests every five minutes.
 * fanoutLedger is the same sync, as a POST hook for right after a publish.
 * The hook stays closed unless FANOUT_SECRET is set on the function and sent
 * in the x-fanout-secret header. Setup steps live in the repository README.
 *
 * The first successful read records the current ledger and does not notify
 * anyone about clues that were already published.
 */

const crypto = require("crypto");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldPath, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { diffLedger, notificationId } = require("./diff");

const UPDATE_URL = process.env.LEDGER_UPDATE_URL || "https://ego0707-sys.github.io/janus/update.json";
const LEDGER_URL = process.env.LEDGER_MANIFEST_URL || "https://ego0707-sys.github.io/janus/ledger.json";
const REGION = "asia-east1";

initializeApp();

function parseBeijing(text) {
  const match = String(text || "").match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!match) return null;
  const pad = (value) => String(value || "0").padStart(2, "0");
  const iso = match[1] + "-" + pad(match[2]) + "-" + pad(match[3]) + "T" + pad(match[4]) + ":" + pad(match[5]) + ":00+08:00";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function fetchJson(url) {
  const sep = url.indexOf("?") === -1 ? "?" : "&";
  const res = await fetch(url + sep + "t=" + Date.now(), { cache: "no-store" });
  if (!res.ok) throw new Error("fetch failed " + res.status);
  return res.json();
}

function manifestProblem(update, ledger) {
  if (!update || !ledger) return "missing";
  if (!update.revision || update.revision !== ledger.revision) return "revision-mismatch";
  if (ledger.schema !== 1) return "schema";
  if (!Array.isArray(ledger.clues) || ledger.clues.length === 0) return "empty";
  if (Number(update.clueCount) !== ledger.clues.length) return "count-mismatch";
  if (!update.topId || !ledger.clues[0] || update.topId !== ledger.clues[0].id) return "top-mismatch";
  return "";
}

async function listUserIds(db) {
  const ids = [];
  let cursor = "";
  while (true) {
    let query = db.collection("users").orderBy(FieldPath.documentId()).limit(300);
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    if (snap.empty) break;
    snap.docs.forEach((doc) => ids.push(doc.id));
    cursor = snap.docs[snap.docs.length - 1].id;
    if (snap.size < 300) break;
  }
  return ids;
}

async function writeEvents(db, uids, events, createdAt, timeLabel) {
  if (!uids.length || !events.length) return;
  const jobs = [];
  events.forEach((event, index) => {
    const payload = {
      type: event.type,
      clueId: event.clueId,
      title: event.title,
      createdAt: createdAt,
      readAt: null,
      timeLabel: timeLabel || "",
      seq: events.length - index,
    };
    const id = notificationId(event);
    uids.forEach((uid) => {
      jobs.push({
        ref: db.doc("users/" + uid + "/notifications/" + id),
        payload: payload,
      });
    });
  });
  for (let i = 0; i < jobs.length; i += 100) {
    const chunk = jobs.slice(i, i + 100);
    const snaps = await db.getAll.apply(db, chunk.map((job) => job.ref));
    const missing = [];
    snaps.forEach((snap, n) => {
      if (!snap.exists) missing.push(chunk[n]);
    });
    for (let j = 0; j < missing.length; j += 400) {
      const batch = db.batch();
      missing.slice(j, j + 400).forEach((job) => batch.create(job.ref, job.payload));
      await batch.commit();
    }
  }
}

async function syncLedger() {
  const db = getFirestore();
  const update = await fetchJson(UPDATE_URL);
  const ledger = await fetchJson(LEDGER_URL);
  const problem = manifestProblem(update, ledger);
  if (problem) {
    console.log(JSON.stringify({ ok: false, skipped: problem }));
    return { ok: false, seeded: false, skipped: problem, newClues: 0, newSamples: 0, users: 0 };
  }

  const stateRef = db.doc("ledgerState/current");
  const stateSnap = await stateRef.get();
  if (stateSnap.exists && stateSnap.get("revision") === ledger.revision) {
    return { ok: true, seeded: false, skipped: "unchanged", newClues: 0, newSamples: 0, users: 0 };
  }

  const prev = stateSnap.exists ? stateSnap.data() : null;
  const diff = diffLedger(prev && prev.clues ? prev : null, ledger);
  let users = 0;
  if (!diff.seeded && diff.events.length) {
    const when = parseBeijing(ledger.updatedAt);
    const createdAt = when ? Timestamp.fromDate(when) : Timestamp.now();
    const uids = await listUserIds(db);
    users = uids.length;
    await writeEvents(db, uids, diff.events, createdAt, ledger.updatedLabel || "");
  }

  await stateRef.set({
    revision: diff.state.revision,
    clues: diff.state.clues,
    updatedAt: FieldValue.serverTimestamp(),
  });

  const newClues = diff.events.filter((event) => event.type === "new_clue").length;
  const newSamples = diff.events.filter((event) => event.type === "new_sample").length;
  const result = {
    ok: true,
    seeded: diff.seeded,
    skipped: "",
    newClues: newClues,
    newSamples: newSamples,
    users: users,
  };
  console.log(JSON.stringify(result));
  return result;
}

function secretOk(headerValue) {
  const expected = process.env.FANOUT_SECRET || "";
  const got = String(headerValue || "");
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const pollLedger = onSchedule({
  schedule: "every 5 minutes",
  region: REGION,
  timeZone: "Asia/Shanghai",
  timeoutSeconds: 120,
  memory: "256MiB",
}, async () => {
  await syncLedger();
});

const fanoutLedger = onRequest({
  region: REGION,
  timeoutSeconds: 120,
  memory: "256MiB",
  invoker: "public",
}, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "method" });
    return;
  }
  if (!secretOk(req.get("x-fanout-secret"))) {
    res.status(403).json({ ok: false, error: "forbidden" });
    return;
  }
  try {
    const result = await syncLedger();
    res.status(result.ok ? 200 : 409).json(result);
  } catch (err) {
    console.error("fanout", err && err.message ? err.message : "failed");
    res.status(500).json({ ok: false, error: "sync" });
  }
});

module.exports = { pollLedger, fanoutLedger };
