"use strict";

const cloudbase = require("@cloudbase/node-sdk");
const { callerUid, firstRow, createdAtMs } = require("./callerUid");
const { backfillUserNotices } = require("./backfill");

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

function clipText(value, max) {
  const text = String(value || "").trim();
  return text.length > max ? text.slice(0, max) : text;
}

exports.main = async (event, context) => {
  const app = openApp();
  const uid = await callerUid(app, event, context);
  if (!uid) return { ok: false, error: "auth" };
  const displayName = clipText(event && event.displayName, 80) || "已登录";
  const email = clipText(event && event.email, 160);
  const db = app.database();
  const ref = db.collection("users").doc(uid);
  const row = firstRow(await ref.get());
  if (!row) {
    await ref.set({
      uid: uid,
      displayName: displayName,
      email: email,
      createdAt: db.serverDate(),
    });
  } else {
    const patch = {};
    if (row.uid !== uid) patch.uid = uid;
    if (row.displayName !== displayName) patch.displayName = displayName;
    if (row.email !== email) patch.email = email;
    if (Object.keys(patch).length) await ref.update(patch);
  }
  const latest = firstRow(await ref.get()) || row || {};
  const sinceMs = createdAtMs(latest.createdAt);
  let backfilled = 0;
  try {
    backfilled = await backfillUserNotices(db, uid, sinceMs);
  } catch (err) {
    console.error("backfill", err && err.message ? err.message : "failed");
  }
  return { ok: true, backfilled: backfilled };
};
