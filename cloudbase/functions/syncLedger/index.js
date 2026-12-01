"use strict";

/**
 * Fan-out for 清澜书 in-site notifications.
 *
 * A timer runs this every five minutes. An HTTP POST with header
 * x-fanout-secret can run the same sync after a publish. The secret is the
 * function environment variable FANOUT_SECRET and is never stored in the repo.
 * The first successful read records the current ledger and does not notify
 * anyone about clues that were already published.
 */

const crypto = require("crypto");
const cloudbase = require("@cloudbase/node-sdk");
const { diffLedger, notificationId } = require("./diff");

const UPDATE_URL = process.env.LEDGER_UPDATE_URL || "https://ego0707-sys.github.io/janus/update.json";
const LEDGER_URL = process.env.LEDGER_MANIFEST_URL || "https://ego0707-sys.github.io/janus/ledger.json";

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

function parseBeijing(text) {
  const match = String(text || "").match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!match) return null;
  const pad = (value) => String(value || "0").padStart(2, "0");
  const iso = match[1] + "-" + pad(match[2]) + "-" + pad(match[3]) + "T" + pad(match[4]) + ":" + pad(match[5]) + ":00+08:00";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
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

function firstRow(res) {
  if (!res || !Array.isArray(res.data)) return null;
  return res.data[0] || null;
}

async function listUserIds(db) {
  const ids = [];
  const seen = new Set();
  const page = 100;
  for (let skip = 0; skip < 10000; skip += page) {
    const res = await db.collection("users").skip(skip).limit(page).get();
    const rows = res.data || [];
    rows.forEach((row) => {
      if (!row) return;
      const id = String(row.uid || row._id || "").trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    });
    if (rows.length < page) break;
  }
  return ids;
}

async function writeLedgerEvents(db, events, createdAtMs, timeLabel) {
  if (!events.length) return;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const id = notificationId(event);
    const ref = db.collection("ledger_events").doc(id);
    const existing = firstRow(await ref.get());
    if (existing) continue;
    await ref.set({
      type: event.type,
      clueId: event.clueId,
      title: event.title,
      createdAt: db.serverDate(),
      createdAtMs: createdAtMs,
      timeLabel: timeLabel || "",
      seq: events.length - index,
    });
  }
}

function noticeDocId(uid, event) {
  const safeUid = String(uid).replace(/[^A-Za-z0-9_-]/g, "_");
  return (safeUid + "__" + notificationId(event)).slice(0, 180);
}

async function writeEvents(db, uids, events, createdAtMs, timeLabel) {
  if (!uids.length || !events.length) return;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const payload = {
      type: event.type,
      clueId: event.clueId,
      title: event.title,
      createdAt: db.serverDate(),
      createdAtMs: createdAtMs,
      readAt: null,
      timeLabel: timeLabel || "",
      seq: events.length - index,
      eventId: notificationId(event),
    };
    for (const uid of uids) {
      const id = noticeDocId(uid, event);
      const ref = db.collection("notices").doc(id);
      const existing = firstRow(await ref.get());
      if (existing) continue;
      await ref.set(Object.assign({ uid: uid }, payload));
    }
  }
}

async function syncLedger() {
  const db = openApp().database();
  const update = await fetchJson(UPDATE_URL);
  const ledger = await fetchJson(LEDGER_URL);
  const problem = manifestProblem(update, ledger);
  if (problem) {
    console.log(JSON.stringify({ ok: false, skipped: problem }));
    return { ok: false, seeded: false, skipped: problem, newClues: 0, newSamples: 0, users: 0 };
  }

  const stateRef = db.collection("ledger_state").doc("current");
  const prev = firstRow(await stateRef.get());
  if (prev && prev.revision === ledger.revision) {
    return { ok: true, seeded: false, skipped: "unchanged", newClues: 0, newSamples: 0, users: 0 };
  }

  const diff = diffLedger(prev && prev.clues ? prev : null, ledger);
  let users = 0;
  if (!diff.seeded && diff.events.length) {
    const createdAtMs = parseBeijing(ledger.updatedAt) || Date.now();
    await writeLedgerEvents(db, diff.events, createdAtMs, ledger.updatedLabel || "");
    const uids = await listUserIds(db);
    users = uids.length;
    await writeEvents(db, uids, diff.events, createdAtMs, ledger.updatedLabel || "");
  }

  await stateRef.set({
    revision: diff.state.revision,
    clues: diff.state.clues,
    updatedAt: db.serverDate(),
  });

  const result = {
    ok: true,
    seeded: diff.seeded,
    skipped: "",
    newClues: diff.events.filter((event) => event.type === "new_clue").length,
    newSamples: diff.events.filter((event) => event.type === "new_sample").length,
    users: users,
  };
  console.log(JSON.stringify(result));
  return result;
}

function headerValue(event, name) {
  const headers = (event && event.headers) || {};
  const wanted = name.toLowerCase();
  const key = Object.keys(headers).find((item) => item.toLowerCase() === wanted);
  return key ? headers[key] : "";
}

function isHttp(event) {
  return !!(event && (event.httpMethod || event.requestContext));
}

function secretOk(event) {
  const expected = process.env.FANOUT_SECRET || "";
  const got = String(headerValue(event, "x-fanout-secret") || "");
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function httpResult(status, body) {
  return {
    statusCode: status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

exports.main = async (event) => {
  if (isHttp(event)) {
    const method = String(event.httpMethod || "GET").toUpperCase();
    if (method !== "POST") return httpResult(405, { ok: false, error: "method" });
    if (!secretOk(event)) return httpResult(403, { ok: false, error: "forbidden" });
    try {
      const result = await syncLedger();
      return httpResult(result.ok ? 200 : 409, result);
    } catch (err) {
      console.error("fanout", err && err.message ? err.message : "failed");
      return httpResult(500, { ok: false, error: "sync" });
    }
  }
  return syncLedger();
};
