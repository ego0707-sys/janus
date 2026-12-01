"use strict";

const { firstRow } = require("./callerUid");

function noticeDocId(uid, eventId) {
  const safeUid = String(uid).replace(/[^A-Za-z0-9_-]/g, "_");
  return (safeUid + "__" + String(eventId || "")).slice(0, 180);
}

function eventIdOf(event) {
  if (!event) return "";
  return String(event._id || event.id || event.eventId || "");
}

async function listLedgerEvents(db, limit) {
  const cap = Math.min(Math.max(Number(limit) || 80, 1), 120);
  try {
    const res = await db.collection("ledger_events").orderBy("createdAtMs", "desc").limit(cap).get();
    if (res && Array.isArray(res.data)) return res.data;
  } catch (err) {
    try {
      const res = await db.collection("ledger_events").limit(cap).get();
      const rows = (res && res.data) || [];
      rows.sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
      return rows;
    } catch (err2) {
      return [];
    }
  }
  return [];
}

async function backfillUserNotices(db, uid, sinceMs) {
  if (!uid) return 0;
  const events = await listLedgerEvents(db, 80);
  if (!events.length) return 0;
  const floor = Number(sinceMs) || 0;
  let written = 0;
  for (const event of events) {
    const eventId = eventIdOf(event);
    if (!eventId) continue;
    const created = Number(event.createdAtMs) || 0;
    if (floor && created && created < floor) continue;
    const id = noticeDocId(uid, eventId);
    const ref = db.collection("notices").doc(id);
    const existing = firstRow(await ref.get());
    if (existing) continue;
    await ref.set({
      uid: uid,
      type: event.type || "new_clue",
      clueId: event.clueId || "",
      title: event.title || "",
      createdAt: event.createdAt || db.serverDate(),
      createdAtMs: created,
      readAt: null,
      timeLabel: event.timeLabel || "",
      seq: event.seq || 0,
      eventId: eventId,
    });
    written += 1;
  }
  return written;
}

module.exports = { backfillUserNotices, listLedgerEvents, noticeDocId, eventIdOf };
