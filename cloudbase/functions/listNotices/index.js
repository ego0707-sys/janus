"use strict";

const cloudbase = require("@cloudbase/node-sdk");
const { callerUid, firstRow, createdAtMs } = require("./callerUid");
const { backfillUserNotices } = require("./backfill");

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

exports.main = async (event, context) => {
  const app = openApp();
  const uid = await callerUid(app, event, context);
  if (!uid) return { ok: false, error: "auth", notices: [] };
  const db = app.database();
  try {
    const user = firstRow(await db.collection("users").doc(uid).get());
    const sinceMs = createdAtMs(user && user.createdAt);
    await backfillUserNotices(db, uid, sinceMs);
  } catch (err) {
    console.error("backfill", err && err.message ? err.message : "failed");
  }
  const res = await db.collection("notices").where({ uid: uid }).limit(80).get();
  const notices = ((res && res.data) || []).filter((row) => row && row.uid === uid);
  notices.sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
  return { ok: true, notices: notices };
};
