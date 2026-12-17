"use strict";

const {randomBytes} = require("node:crypto");
const {validQuery,validQueries,validWork} = require("./browser");
const denied = {ok:false,error:"not_found"};
const invalid = {ok:false,error:"invalid"};
const closed = {ok:false,error:"closed"};
const maxLifetime = 180000;
const transferLifetime = 15 * 60000;
const day = 86400000;
const active = (row,at) => !!row && row.expiresAtMs>at && (row.status==="waiting" || row.status==="decided");
const ticket = ({id,threadId,runId,url,expiresAtMs,transfer}) => ({id,threadId,runId,platform:"douyin",url,expiresAtMs,
  ...(transfer ? {transfer:true} : {})});

// This is a public work or search on the official site, never the active
// browser's address, a login page, an authorization challenge or a screenshot.
function destination(task,stepQuery) {
  const {query,queries,urls,mode}=task;
  if (!Array.isArray(urls) || urls.length>6 || !urls.every(validWork) ||
      (task.sourceFirst!==undefined && (task.sourceFirst!==true || mode!=="explore" || !urls.length)) ||
      (mode!==undefined && !["exact","explore"].includes(mode)) ||
      !(validQuery(query) || (query==="" && urls.length)) ||
      (queries!==undefined && (!validQueries(queries) || queries[0]!==query)) ||
      (mode==="exact" && (urls.length || queries?.length>1))) return;
  const terms=queries || (query?[query]:[]);
  if (stepQuery!==undefined && (!validQuery(stepQuery) || !terms.includes(stepQuery))) return;
  // Match the companion's first step for old tasks that opened works first.
  if (!stepQuery && urls.length && (task.sourceFirst || !query || (!mode && (queries || urls.length>3)))) return urls[0];
  const term=stepQuery || query;
  if (validQuery(term)) return "https://www.douyin.com/search/"+encodeURIComponent(term);
}

async function notifyOnce(notify,uid,{id,expiresAtMs}) {
  if (typeof notify!=="function") return false;
  let timer;
  try {
    const outcome=await Promise.race([
      // The push transport only needs a correlation ID and expiration. No
      // search text, destination, history IDs or device key leave this path.
      notify(uid,{id,expiresAtMs}),
      new Promise(resolve=>{ timer=setTimeout(()=>resolve(null),3000); })
    ]);
    return outcome?.sent>0;
  } catch {
    // The in-app notification is already committed and remains available.
    return false;
  } finally { clearTimeout(timer); }
}

function createHandoff({db,now,read,hash,isId,loadTask,notify}) {
  // One bounded inbox per authenticated member. The local reader's client
  // ID, cookies, QR codes and session data are never part of this protocol.
  // Keep the key disjoint from daily usage, feedback and push settings in
  // the existing private collection; no new client-visible table or index.
  const ref = (tx,uid) => tx.collection("expand_quota").doc(hash("handoff",uid));
  const owner = (uid,key) => hash("desktop",uid,key);
  const own = (row,uid,id,digest) => row?.uid===uid && row.id===id && row.desktop===digest;
  const clear = row => ({
    uid:row.uid,id:row.id,status:"closed",desktop:row.desktop,expiresAtMs:row.expiresAtMs,recent:row.recent
  });

  async function open(uid,{desktopKey,threadId,runId,stepQuery,remainingMs=maxLifetime},transfer=false) {
    // A transfer is a bookmark to an owned turn, not a remote control
    // session. There is no reader, polling key or login state to migrate.
    if (transfer) {
      if (stepQuery!==undefined || desktopKey!==undefined) return invalid;
      desktopKey=randomBytes(16).toString("hex");
    }
    if (![desktopKey,threadId,runId].every(isId) || !Number.isSafeInteger(remainingMs) ||
        remainingMs<1 || remainingMs>300000 || (stepQuery!==undefined && !validQuery(stepQuery))) return invalid;
    const desktop=owner(uid,desktopKey), id=randomBytes(16).toString("hex");
    const until=now()+(transfer ? transferLifetime : Math.min(maxLifetime,remainingMs));
    const result=await db.runTransaction(async tx=>{
      const record=ref(tx,uid), row=await read(record);
      const at=now();
      if (row && row.uid!==uid) return denied;
      if (active(row,at)) {
        if (transfer && row.transfer && row.runId===runId && row.threadId===threadId)
          return {ok:true,handoff:ticket(row)};
        if (row.desktop!==desktop) return {ok:false,error:"busy"};
        if (row.threadId!==threadId || row.runId!==runId || row.step!==hash(stepQuery || "")) return {ok:false,error:"conflict"};
        return {ok:true,handoff:ticket(row)};
      }
      const recent=(row?.recent || []).filter(r=>r.at>at-day);
      if (recent.some(r=>r.desktop===desktop) || until<=at) return closed;
      if (recent.length>=20 || recent.some(r=>at-r.at<10000) || recent.filter(r=>at-r.at<600000).length>=6)
        return {ok:false,error:"rate_limited"};
      const task=await loadTask(tx,uid,threadId,runId);
      if (!task) return denied;
      const url=destination(task,stepQuery);
      if (!url) return invalid;
      const next={uid,id,threadId,runId,url,desktop,status:"waiting",expiresAtMs:until,step:hash(stepQuery || ""),
        ...(transfer ? {transfer:true} : {}),
        recent:[...recent,{at,desktop}]};
      await record.set(next);
      return {ok:true,created:true,handoff:ticket(next)};
    });
    if (!result.ok) return result;
    const {handoff}=result;
    const pushed=!!result.created && now()<until && await notifyOnce(notify,uid,handoff);
    return {ok:true,handoff,nowMs:now(),pushed};
  }

  async function peek(uid,acceptTransfer) {
    const row=await read(ref(db,uid)), nowMs=now();
    return {ok:true,nowMs,handoff:row?.uid===uid && row.status==="waiting" && active(row,nowMs) &&
      (!row.transfer || acceptTransfer===true) ? ticket(row) : null};
  }

  async function take(uid,{handoffId,decision}) {
    if (!isId(handoffId) || !["open","dismiss"].includes(decision)) return invalid;
    return db.runTransaction(async tx=>{
      const record=ref(tx,uid), row=await read(record);
      if (row?.uid!==uid || !row.transfer || row.id!==handoffId) return denied;
      if (!active(row,now())) return closed;
      const task=decision==="open" && await loadTask(tx,uid,row.threadId,row.runId);
      await record.set(clear(row));
      if (decision==="dismiss") return {ok:true};
      if (!task || !destination(task) || !active(row,now())) return closed;
      return {ok:true,threadId:row.threadId,runId:row.runId};
    });
  }

  async function decide(uid,{handoffId,decision}) {
    if (!isId(handoffId) || !["resume","skip"].includes(decision)) return invalid;
    return db.runTransaction(async tx=>{
      const record=ref(tx,uid), row=await read(record);
      if (row?.uid!==uid || row.id!==handoffId || row.transfer) return denied;
      if (!active(row,now()) || row.status!=="waiting") return closed;
      // The phone asks for a recheck. It cannot certify login or save a result.
      await record.update({status:"decided",decision});
      return {ok:true};
    });
  }

  async function desktop(uid,{handoffId,desktopKey},cancel) {
    if (![handoffId,desktopKey].every(isId)) return invalid;
    const digest=owner(uid,desktopKey);
    if (!cancel) {
      // The common case is a single document read, with no writes, joins or
      // transaction. The consuming read below rechecks all fields atomically.
      const row=await read(ref(db,uid));
      if (!own(row,uid,handoffId,digest)) return denied;
      if (!active(row,now())) return {ok:true,status:"closed"};
      if (row.status==="waiting") return {ok:true,status:"waiting"};
    }
    return db.runTransaction(async tx=>{
      const record=ref(tx,uid), row=await read(record);
      if (!own(row,uid,handoffId,digest)) return denied;
      const status=!cancel && active(row,now()) && row.status==="decided" ? row.decision : "closed";
      if (row.status!=="closed") await record.set(clear(row));
      return cancel ? {ok:true} : {ok:true,status};
    });
  }

  // A saved report ends this wait in the same transaction. A different
  // tab's unrelated run cannot cancel, replace or consume it.
  async function finish(tx,uid,runId,threadId) {
    const record=ref(tx,uid), row=await read(record);
    if (row?.uid===uid && row.status!=="closed" &&
        (threadId ? row.threadId===threadId : row.runId===runId)) await record.set(clear(row));
  }
  async function dispatch(uid,event) {
    switch(event.action) {
      case "handoffOpen": return open(uid,event);
      case "handoffTransfer": return open(uid,event,true);
      case "handoffTake": return take(uid,event);
      case "handoffPeek": return peek(uid,event.acceptTransfer);
      case "handoffDecide": return decide(uid,event);
      case "handoffCancel": return desktop(uid,event,true);
      case "handoffPoll": return desktop(uid,event,false);
      default: return invalid;
    }
  }
  return {dispatch,finish};
}
module.exports={createHandoff};
