"use strict";

const cloudbase = require("@cloudbase/node-sdk");

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

async function callerUid(app) {
  try {
    let info = app.auth().getUserInfo();
    if (info && typeof info.then === "function") info = await info;
    if (!info) return "";
    return String(info.uid || info.customUserId || (info.userInfo && info.userInfo.uid) || "");
  } catch (err) {
    return "";
  }
}

function firstRow(res) {
  if (!res || !Array.isArray(res.data)) return null;
  return res.data[0] || null;
}

exports.main = async (event) => {
  const id = event && event.id;
  if (!id || typeof id !== "string" || !/^[A-Za-z0-9_-]{1,180}$/.test(id)) {
    return { ok: false, error: "bad-id" };
  }
  const app = openApp();
  const uid = await callerUid(app);
  if (!uid) return { ok: false, error: "auth" };
  const db = app.database();
  const ref = db.collection("notices").doc(id);
  const row = firstRow(await ref.get());
  if (!row || row.uid !== uid) return { ok: false, error: "missing" };
  if (row.readAt) return { ok: true, already: true };
  await ref.update({ readAt: db.serverDate() });
  return { ok: true };
};
