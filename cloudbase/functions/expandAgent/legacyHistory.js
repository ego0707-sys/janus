"use strict";

const {createHash} = require("node:crypto");

// experienceApi exposes one synthetic conversation per member. Its messages
// can belong to several physical threads, some in the same collection as v1.
const conversation = uid => "exu_" + createHash("sha256").update("expand-conversation:" + uid)
  .digest("hex").slice(0,24);
const maxThreads = 100, maxMessages = 200;
const invalid = {ok:false,error:"invalid"};
const missing = {ok:false,error:"not_found"};
const changed = {ok:false,error:"conflict"};
const busy = {ok:false,error:"busy"};
const member = m => m.role === "member" || m.role === "user";
const answered = m => ["reply","alan","assistant"].includes(m.role) || ["reply","error"].includes(m.kind);
const validId = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const validIds = ids => Array.isArray(ids) && ids.length > 0 && ids.length <= maxThreads * maxMessages &&
  ids.every(validId) && new Set(ids).size === ids.length;
const same = (a,b) => a.length === b.length && a.every((id,i) => id === b[i]);
const timestamp = value => Number.isSafeInteger(value) && value >= 0;
const order = (a,b) => (a.createdAtMs || 0) - (b.createdAtMs || 0) || (a.seq || 0) - (b.seq || 0);

function completeGroup(rows,starts,selected) {
  const boundaries = new Set(starts);
  const positions = [];
  for (const [i,row] of rows.entries()) {
    if (!boundaries.has(row._id)) continue;
    if (!member(row) || starts[positions.length] !== row._id) return false;
    positions.push(i);
  }
  const i = starts.indexOf(selected[0]);
  return positions.length === starts.length && positions[0] === 0 && i >= 0 &&
    same(selected,rows.slice(positions[i],positions[i+1]).map(row => row._id));
}

const imageKey = img => typeof img === "string" ? img : img?.fileId || img?.fileID || img?.data || img?.url;

// Older threads may mirror a member's message in their header. A standalone
// header could be the only copy of a different submission. Never discard it.
function headerMatches(thread,rows) {
  const images = thread.images || [], text = thread.text || "";
  if (!Array.isArray(images) || typeof text !== "string") return false;
  if (!images.length && !text) return true;
  return rows.some(m => member(m) && (!text || m.body === text) && images.every(img => {
    const key = imageKey(img);
    return !!key && m.images?.some(other => imageKey(other) === key);
  }));
}

function planThread(thread,rows,selected) {
  const keep = rows.filter(m => !selected.has(m._id));
  if (keep.length === rows.length) return {};
  if (!headerMatches(thread,rows)) return null;
  if (!keep.length) return {remove:true};
  const members = keep.filter(member), first = members[0], last = members.at(-1);
  const patch = {messageCount:keep.length};
  if (!headerMatches(thread,keep)) {
    patch.text = first?.body || "";
    patch.images = first?.images || [];
  }
  if (thread.lastMemberMessageId) patch.lastMemberMessageId = last?._id || "";
  if (thread.lastSubmittedAtMs) patch.lastSubmittedAtMs = last?.createdAtMs || 0;
  return {patch};
}

async function load(tx,uid,threadId,updatedAtMs) {
  // Read one extra row at both old service limits. A truncated client
  // snapshot must never authorize removal of a partially visible thread.
  const threads = (await tx.collection("expand_threads").where({authorUid:uid}).limit(maxThreads+1).get()).data;
  if (!threads.length) return missing;
  if (threads.length > maxThreads) return changed;
  const ids = new Set();
  for (const t of threads) {
    if (t.authorUid !== uid || !validId(t._id) || ids.has(t._id) || (t.id && t.id !== t._id) ||
        "uid" in t || "runId" in t || (t._id.startsWith("exu_") && t._id !== threadId)) return missing;
    if (["pending","queued","running"].includes(t.status)) return busy;
    if (t.status !== "replied") return changed;
    ids.add(t._id);
  }
  threads.sort((a,b) => (a.submittedAtMs || 0) - (b.submittedAtMs || 0));
  const base = threads.find(t => t._id === threadId) || threads.at(-1);
  if ((base.updatedAtMs || 0) !== updatedAtMs) return changed;
  const all = [];
  for (const t of threads) {
    const rows = (await tx.collection("expand_messages").where({threadId:t._id}).limit(maxMessages+1).get()).data;
    if (rows.length > maxMessages) return changed;
    for (const m of rows) {
      if (m.threadId !== t._id || (m.authorUid && m.authorUid !== uid) ||
          (member(m) && m.authorUid !== uid) || "runId" in m || "uid" in m) return missing;
      if (!validId(m._id) || (m.id && m.id !== m._id) || member(m) === answered(m) ||
          !timestamp(m.createdAtMs ?? 0) || !timestamp(m.seq ?? 0) ||
          (m.images != null && !Array.isArray(m.images))) return changed;
      all.push(m);
    }
  }
  all.sort(order);
  if (!all.length || !member(all[0])) return changed;
  if (member(all.at(-1))) return busy;
  for (let i=1;i<all.length;i++) {
    if (!order(all[i-1],all[i]) || (member(all[i-1]) && member(all[i]))) return changed;
  }
  return {ok:true,threads,all};
}

async function deleteLegacyGroup(db,uid,event) {
  if (typeof uid !== "string" || !uid.trim()) return {ok:false,error:"auth"};
  const {threadId,updatedAtMs,allMessageIds,groupStarts,messageIds} = event || {};
  if (threadId !== conversation(uid)) return missing;
  if (!timestamp(updatedAtMs) || ![allMessageIds,groupStarts,messageIds].every(validIds)) return invalid;
  try {
    return await db.runTransaction(async tx => {
      const current = await load(tx,uid,threadId,updatedAtMs);
      if (!current.ok) return current;
      const {threads,all} = current;
      if (!same(allMessageIds,all.map(row => row._id))) return changed;
      if (!completeGroup(all,groupStarts,messageIds)) return invalid;
      const selected = new Set(messageIds), changes = [];
      for (const t of threads) {
        const plan = planThread(t,all.filter(row => row.threadId === t._id),selected);
        if (!plan) return changed;
        if (plan.remove || plan.patch) changes.push({id:t._id,...plan});
      }
      // Only remove the database references. Storage objects may be shared.
      async function remove(table,id) {
        const res = await tx.collection(table).doc(id).remove();
        if (res?.deleted !== 1) throw new Error("legacy record changed");
      }
      for (const id of messageIds) await remove("expand_messages",id);
      for (const {id,remove:empty,patch} of changes) {
        if (empty) await remove("expand_threads",id);
        else {
          const res = await tx.collection("expand_threads").doc(id).update(patch);
          if (res?.code || res?.updated === 0) throw new Error("legacy thread changed");
        }
      }
      return {ok:true,deleted:messageIds.length};
    });
  } catch {
    return {ok:false,error:"unavailable"};
  }
}

module.exports = {deleteLegacyGroup};
