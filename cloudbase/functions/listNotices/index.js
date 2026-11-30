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

exports.main = async () => {
  const app = openApp();
  const uid = await callerUid(app);
  if (!uid) return { ok: false, error: "auth", notices: [] };
  const res = await app.database().collection("notices").where({ uid: uid }).limit(80).get();
  const notices = (res.data || []).filter((row) => row && row.uid === uid);
  return { ok: true, notices: notices };
};
