"use strict";

/**
 * Resolve the signed-in caller in a CloudBase function.
 * Node SDK 4 re-exports the JS SDK, so auth may be `app.auth()` or `app.auth`,
 * and the uid may also appear on event / context. Try every known shape.
 */
function asObject(value) {
  return value && typeof value === "object" ? value : null;
}

function firstString(values) {
  for (const value of values) {
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return "";
}

function uidFrom(obj) {
  const row = asObject(obj);
  if (!row) return "";
  const user = asObject(row.userInfo) || asObject(row.user) || asObject(row.data) || row;
  return firstString([
    row.uid,
    row.userId,
    row.user_id,
    row.customUserId,
    row.UUID,
    row.uuid,
    user.uid,
    user.userId,
    user.user_id,
    user.customUserId,
  ]);
}

async function readAuthInfo(app) {
  if (!app || !app.auth) return null;
  try {
    const auth = typeof app.auth === "function" ? app.auth() : app.auth;
    if (!auth) return null;
    if (typeof auth.getUserInfo === "function") {
      let info = auth.getUserInfo();
      if (info && typeof info.then === "function") info = await info;
      if (info) return info;
    }
    if (typeof auth.getEndUserInfo === "function") {
      const info = await auth.getEndUserInfo();
      if (info) return info;
    }
  } catch (err) {
    return null;
  }
  return null;
}

function uidFromContext(event, context) {
  const ctx = asObject(context) || {};
  const ev = asObject(event) || {};
  return uidFrom(ctx) ||
    uidFrom(ctx.auth) ||
    uidFrom(ctx.userInfo) ||
    uidFrom(ctx.extendedContext) ||
    uidFrom(ev.userInfo) ||
    uidFrom(ev.auth) ||
    firstString([
      ctx.TCB_UUID,
      ev.TCB_UUID,
      process.env.TCB_UUID,
    ]);
}

async function callerUid(app, event, context) {
  const fromAuth = uidFrom(await readAuthInfo(app));
  if (fromAuth) return fromAuth;
  return uidFromContext(event, context);
}

function firstRow(res) {
  if (!res) return null;
  if (Array.isArray(res.data)) return res.data[0] || null;
  if (res.data && typeof res.data === "object" && !Array.isArray(res.data)) return res.data;
  return null;
}

function createdAtMs(value) {
  if (value == null || value === "") return 0;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof value === "object") {
    if (typeof value.getTime === "function") {
      const ms = value.getTime();
      return Number.isNaN(ms) ? 0 : ms;
    }
    if (value.$date) return createdAtMs(value.$date);
    if (value.seconds) return Number(value.seconds) * 1000;
  }
  const raw = String(value);
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

module.exports = { callerUid, firstRow, createdAtMs, uidFrom };
