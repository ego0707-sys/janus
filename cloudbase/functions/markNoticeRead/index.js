"use strict";

const cloudbase = require("@cloudbase/node-sdk");
const { callerUid, firstRow } = require("./callerUid");

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

exports.main = async (event, context) => {
  const id = event && event.id;
  if (!id || typeof id !== "string" || !/^[A-Za-z0-9_-]{1,180}$/.test(id)) {
    return { ok: false, error: "bad-id" };
  }
  const app = openApp();
  const uid = await callerUid(app, event, context);
  if (!uid) return { ok: false, error: "auth" };
  const db = app.database();
  const ref = db.collection("notices").doc(id);
  const row = firstRow(await ref.get());
  if (!row || row.uid !== uid) return { ok: false, error: "missing" };
  if (row.readAt) return { ok: true, already: true };
  await ref.update({ readAt: db.serverDate() });
  return { ok: true };
};
