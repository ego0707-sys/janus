"use strict";

const cloudbase = require("@cloudbase/node-sdk");

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

function clipText(value, max) {
  const text = String(value || "").trim();
  return text.length > max ? text.slice(0, max) : text;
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
  const app = openApp();
  const uid = await callerUid(app);
  if (!uid) return { ok: false, error: "auth" };
  const displayName = clipText(event && event.displayName, 80) || "已登录";
  const email = clipText(event && event.email, 160);
  const db = app.database();
  const ref = db.collection("users").doc(uid);
  const row = firstRow(await ref.get());
  if (!row) {
    await ref.set({
      displayName: displayName,
      email: email,
      createdAt: db.serverDate(),
    });
  } else if (row.displayName !== displayName || row.email !== email) {
    await ref.update({
      displayName: displayName,
      email: email,
    });
  }
  return { ok: true };
};
