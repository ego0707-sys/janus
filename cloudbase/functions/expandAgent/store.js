"use strict";

const { createHash, randomUUID } = require("node:crypto");
const hash = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
const isId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const running = t => t.status === "queued" || t.status === "running";
const filePart = 384 * 1024;
const pageSize = 20;
const expired = (t, now) => t.status === "running" && t.leaseUntil <= now;
const denied = { ok:false, error:"not_found" };
const doc = (db, table, id) => db.collection("expand_" + table).doc(id);

function missingDocument(err) {
  if (!err || typeof err !== "object") return false;
  const code = err.code || err.errCode || err.data?.code;
  if (code === "DOCUMENT_NOT_FOUND") return true;
  const message = typeof err.message === "string" ? err.message : "";
  if (message.includes("DOCUMENT_NOT_FOUND")) return true;
  try {
    const parsed = JSON.parse(message);
    return parsed?.code === "DOCUMENT_NOT_FOUND" || parsed?.data?.code === "DOCUMENT_NOT_FOUND";
  } catch {
    return false;
  }
}

async function read(ref) {
  let result;
  try {
    result = await ref.get();
  } catch (err) {
    // PG Document returns HTTP 404 DOCUMENT_NOT_FOUND for a missing id.
    // With throwOnCode enabled, the SDK rejects instead of returning an empty document.
    if (missingDocument(err)) return null;
    throw err;
  }
  if (!result || result.code === "DOCUMENT_NOT_FOUND") return null;
  const { data } = result;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  const { _id, ...rest } = row;
  return rest;
}

function view(t) {
  const { id, title, status, model, progress, updatedAtMs } = t;
  return { id, title, status, model, progress, updatedAtMs };
}

function messages(runs) {
  return runs.flatMap(r => {
    const { text, clueIds, model, modelLabel, requestedVersion, displayModel } = r.input;
    const question = { role:"member", text, clueIds, model, modelLabel, requestedVersion, hasImage:r.parts > 0,
      ...(displayModel ? {displayModel} : {}), runId:r.id, createdAtMs:r.createdAtMs };
    return r.reply ? [question, { modelLabel, requestedVersion,
      ...(displayModel && !r.reply.model ? {displayModel} : {}), ...r.reply }] : [question];
  });
}

// Keep binary data out of history/list responses. Chunked documents use the same
// owner check and transaction as their run, without creating public storage URLs.
async function putImages(tx, uid, id, images) {
  if (!images.length) return 0;
  const text = JSON.stringify(images);
  let count = 0;
  for (let i = 0; i < text.length; i += filePart) {
    await doc(tx, "assets", hash(id, count++)).set({ uid, runId:id, data:text.slice(i, i + filePart) });
  }
  return count;
}

function createStore(db, { now = Date.now, dailyLimit = 20 } = {}) {
  // Use one monotonic cursor per member. Concurrent updates in the same millisecond
  // must not strand a thread on the boundary between two pages.
  async function activity(tx, uid, submit) {
    const ref = doc(tx, "quota", hash(uid));
    const previous = await read(ref);
    const time = now(), day = Math.floor((time + 8 * 3600000) / 86400000);
    const count = previous?.day === day ? previous.count : 0;
    if (submit && count >= dailyLimit) return null;
    const at = Math.max(time, (previous?.lastMs || 0) + 1);
    await ref.set({ day, count:count + Number(submit), lastMs:at });
    return at;
  }
  async function images(uid, run) {
    if (run.uid !== uid || !run.parts) return [];
    const parts = await Promise.all(Array.from({ length:run.parts }, (_, i) =>
      read(doc(db, "assets", hash(run.id, i)))));
    if (parts.some(p => p?.uid !== uid || p.runId !== run.id)) throw new Error("missing image");
    return JSON.parse(parts.map(p => p.data).join(""));
  }
  async function list(uid, before) {
    const filter = { uid };
    if (before) filter.updatedAtMs = db.command.lt(before);
    const { data } = await db.collection("expand_threads").where(filter)
      .orderBy("updatedAtMs", "desc").limit(80).get();
    const threads = data.filter(t => t.uid === uid).map(view);
    return { ok:true, threads, before:threads.length === 80 ? threads.at(-1).updatedAtMs : 0 };
  }
  async function runs(uid, t, before) {
    const filter = { uid, threadId:t.id, seq:db.command.lt(before || t.seq + 1) };
    const { data } = await db.collection("expand_runs").where(filter).orderBy("seq", "desc").limit(pageSize).get();
    return data.filter(r => r.uid === uid && r.threadId === t.id).reverse();
  }
  async function get(uid, id, before) {
    if (!isId(id)) return denied;
    const t = await read(doc(db, "threads", id));
    if (t?.uid !== uid) return denied;
    const rows = await runs(uid, t, before);
    const thread = view(t);
    // Partial output is visible only to this turn's owner, never in the thread list or model history.
    if (!before && t.status === "running" && t.preview) thread.preview = t.preview;
    return { ok:true, thread, messages:messages(rows), before:rows[0]?.seq > 1 ? rows[0].seq : 0 };
  }
  async function attachments(uid, id, evidence) {
    if (!isId(id)) return denied;
    const r = await read(doc(db, "runs", id));
    if (r?.uid !== uid) return denied;
    const target = evidence ? { uid, id:hash("evidence", id), parts:r.evidenceParts } : r;
    return { ok:true, images:await images(uid, target) };
  }
  async function submit(uid, requestId, threadId, input) {
    const id = hash("request", uid, requestId);
    const tid = threadId || hash("thread", uid, requestId);
    if (!isId(tid)) return denied;
    // Keep idempotency tied to the member's original request, including pre-upgrade runs.
    const { route, modelLabel, requestedVersion, displayModel, ...original } = input;
    const digest = hash(tid, original);
    const result = await db.runTransaction(async tx => {
      const current = doc(tx, "threads", tid), run = doc(tx, "runs", id);
      const old = await read(run);
      if (old) return old.uid === uid && old.digest === digest ? { ok:true } : { ok:false, error:"conflict" };
      const t = await read(current);
      if (threadId ? t?.uid !== uid : !!t) return denied;
      if (t && running(t)) return { ok:false, error:"busy" };
      const at = await activity(tx, uid, true);
      if (at === null) return { ok:false, error:"quota" };
      const { images:files, ...question } = input;
      const parts = await putImages(tx, uid, id, files);
      const seq = (t?.seq || 0) + 1;
      await run.set({ id, threadId:tid, seq, uid, digest, input:question, parts, createdAtMs:at });
      const title = t?.title || input.text.slice(0, 38) || input.clueIds.join("、") || "图片线索";
      await current.set({ id:tid, uid, seq, title, model:input.model, status:"queued", progress:"已排队，等待调查",
        updatedAtMs:at, runId:id, leaseUntil:0, token:"" });
      return { ok:true };
    });
    return result.ok ? get(uid, tid) : result;
  }

  // Writers race only inside short transactions. No model or network call runs inside one.
  async function claim(uid, id) {
    if (!isId(id)) return null;
    return db.runTransaction(async tx => {
      const ref = doc(tx, "threads", id), t = await read(ref);
      if (t?.uid !== uid || (t.status !== "queued" && !expired(t, now()))) return null;
      const stale = t.status === "running";
      const token = randomUUID();
      await ref.update({ status:"running", progress:"正在读取线索和调查经验", token, leaseUntil:now() + 260000 });
      return { ...t, token, stale };
    });
  }
  async function progress(job, message, preview = "") {
    const { id, uid, token } = job;
    await db.collection("expand_threads").where({ _id:id, uid, token, status:"running" })
      .update({ progress:String(message).slice(0, 140), preview:preview.slice(0,12000) });
  }
  async function finish(job, reply) {
    const evidence = [];
    const sources = (reply.sources || []).map(({ evidenceImage, ...item }) => {
      if (typeof evidenceImage === "string" && evidenceImage.length <= 700000 && evidence.length < 3) {
        item.evidenceRunId = job.runId;
        item.evidenceIndex = evidence.push(evidenceImage) - 1;
      }
      return item;
    });
    const saved = JSON.parse(JSON.stringify({ ...reply, sources }));
    if (Buffer.byteLength(JSON.stringify(saved)) > 90000) throw new Error("reply limit");
    return db.runTransaction(async tx => {
      const ref = doc(tx, "threads", job.id), t = await read(ref);
      if (t?.token !== job.token || t.runId !== job.runId || t.uid !== job.uid) return false;
      const at = await activity(tx, t.uid, false);
      const run = doc(tx, "runs", t.runId);
      const evidenceParts = await putImages(tx, t.uid, hash("evidence", t.runId), evidence);
      await run.update({ reply:{ ...saved, createdAtMs:at }, evidenceParts });
      await ref.update({ status:reply.kind === "error" ? "failed" : "done", updatedAtMs:at,
        progress:"", preview:"", token:"", leaseUntil:0 });
      return true;
    });
  }
  async function context(job) {
    const rows = await runs(job.uid, job);
    const current = rows.pop();
    if (current?.id !== job.runId) throw new Error("missing run");
    return { input:{ ...current.input, images:await images(job.uid, current) }, history:messages(rows) };
  }
  async function next() {
    // A client may close between submit and execute. The timer never accepts a job
    // or owner from its payload and never exposes the selected task.
    for (const [where, sort] of [[{status:"running", leaseUntil:db.command.lt(now())}, "leaseUntil"],
      [{status:"queued"}, "updatedAtMs"]]) {
      const { data } = await db.collection("expand_threads").where(where).orderBy(sort, "asc").limit(1).get();
      if (data[0]) return data[0];
    }
    return null;
  }
  return { list, get, attachments, submit, claim, context, progress, finish, next };
}
module.exports = { createStore };
