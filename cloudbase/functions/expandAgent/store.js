"use strict";

const { createHash, randomUUID } = require("node:crypto");
const {cleanReport,browserEvidence,reportByteLimit} = require("./browser");
const {createHandoff} = require("./handoff");
const {createSkillLoop}=require("./skill-loop");
const {withFeedback,actionOf}=require("./debrief");
const {stationContext}=require("./station");
const { wantsFollowup, addsEvidence, continuation, lesson, staysOffline, seedIds } = require("./learning");
const hash = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
const isId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const running = t => t.status === "queued" || t.status === "running";
const filePart = 384 * 1024;
const pageSize = 20;
const expired = (t, now) => t.status === "running" && t.leaseUntil <= now;
const denied = { ok:false, error:"not_found" };
const invalid = { ok:false, error:"invalid" };
const catalogVersion = run => {
  const supplied=run.input.catalogRevision;
  if (supplied && run.reply?.catalogRevision && supplied!==run.reply.catalogRevision) return;
  const v=supplied || run.reply?.catalogRevision;
  return typeof v==="string" && /^[a-f0-9]{16}$/.test(v) ? v : undefined;
};
const doc = (db, table, id) => db.collection("expand_" + table).doc(id);
const notebook = (db, uid) => doc(db, "quota", hash("feedback",uid));
const removed = (db, uid, id) => doc(db, "quota", hash("removed-thread",uid,id));
const visible = (t, uid) => t?.uid === uid && t.status !== "deleting";
// Never advance past a child whose removal wasn't acknowledged. A throw
// rolls back this batch and the deletion marker remains available for retry.
async function removeOne(ref) {
  const result = await ref.remove();
  if (Number(result?.deleted) !== 1) throw Error("history record changed");
}
const validIndex = index => Number.isSafeInteger(index) && index >= -1;
const reviewable = (r, index) => r?.reply?.discovery && (r.reply.needsSearch || (index === -1 && r.reply.decision)) &&
  (index === -1 || !!r.reply.sources?.[index]);
const hasLeads = (report,task) => report?.results?.length || report?.covers?.length ||
  (task?.mode==="explore" && report?.candidates?.length);
const canUseReport = (input,parent) => input.useBrowserReport && input.continueRunId === parent.id &&
  input.sourceIndex === -1 && input.web && parent.input.web && !staysOffline(input,parent) &&
  parent.reply.browserTask && hasLeads(parent.browserReport,parent.reply.browserTask) &&
  parent.input.route === input.route && parent.input.model === input.model;
// Only a continuation on the same route can reuse saved search leads.
// The owner's original history remains intact when switching topics/models.
function modelHistory(runs, next) {
  // Do not reintroduce a withheld prompt through history on a later topic.
  runs=runs.filter(r=>!r.input.stationReview && !r.historyOnly && !r.reply?.historyOnly &&
    !r.reply?.decision?.ruleIds?.includes("protected"));
  const allowed = new Set();
  for (const run of runs.slice().reverse()) {
    if (!next?.route || run.input.route !== next.route || run.input.model !== next.model) break;
    allowed.add(run.id);
  }
  return messages(runs).map(({browserReport,expressionLeads,debrief,...message})=>{
    if (allowed.has(message.runId) && Array.isArray(expressionLeads)) message.expressionLeads=expressionLeads;
    return message;
  });
}

const reviewStates=new Set(["agreement","partial","conflict","unverified"]);
function pictureReview(pic, data) {
  if (pic.reviewStatus === undefined) return {};
  const digest = createHash("sha256").update(Buffer.from(data.split(",")[1],"base64")).digest("hex");
  if (pic.imageHash !== digest || !reviewStates.has(pic.reviewStatus))
    return {reviewStatus:"unverified",imageText:""};
  return {imageHash:digest,reviewStatus:pic.reviewStatus,
    ...(["conflict","unverified"].includes(pic.reviewStatus) ? {imageText:""} : {})};
}

// Attachment slots are local to a run. A discarded or duplicate companion
// can change the displayed position of a later image, never its source.
function savedHighlights(reply, sources, positions, withheld) {
  const result=[], used=new Set();
  for (const h of reply.highlights.slice(0,5)) {
    if (!Number.isSafeInteger(h?.sourceIndex) || used.has(h.sourceIndex)) continue;
    const {sourceIndex,kind,text}=h, s=sources[sourceIndex];
    if (!s || typeof text!=="string" || !text.trim() || text.length>180) continue;
    const record={sourceIndex,kind,text};
    if (kind==="image") {
      const index=positions[sourceIndex].get(h.pictureIndex);
      const pic=index===0?s:s.extraPictures?.[index-1];
      if (!pic || !["agreement","partial"].includes(pic.reviewStatus) ||
          !pic.imageText?.includes(text) || text.length>100) {
        withheld.add(text);
        continue;
      }
      record.pictureIndex=index;
      s.highlightPictureIndex=index;
    } else {
      if (!["body","comment"].includes(kind) || typeof s.evidence!=="string") continue;
      const quote=s.evidence.split("原页配图文字（待人工复查）")[0].split("评论原文：");
      if (!quote[kind==="comment"?1:0]?.includes(text)) continue;
    }
    s.highlightKind=kind;
    s.highlight=text;
    used.add(sourceIndex);
    result.push(record);
  }
  return result;
}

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

// An ephemeral activity trail is made only from server operation names.
// Never echo prompts, links, model drafts or model reasoning into this list.
function operation(message) {
  if (/^正在(?:阅读|理解|读取线索|重新核对调查计划)/.test(message)) return "plan";
  if (/^正在(?:搜索|换一组|按首轮|沿原页|检查还有)/.test(message)) return "search";
  if (/^正在深度检索/.test(message)) return "research";
  if (/^正在交叉核对/.test(message)) return "read";
  if (/^正在(?:读取提供的原页|核查原页|核对 \d+ 个公开页面)/.test(message)) return "inspect";
  if (/^正在查阅历史/.test(message)) return "archive";
  if (/^正在逐张/.test(message)) return "images";
  if (/^正在(?:比对|核对材料)/.test(message)) return "assess";
  if (/^正在(?:回答|根据核实)/.test(message)) return "compose";
}
function view(t) {
  const { id, title, status, model, progress, updatedAtMs } = t;
  return { id, title, status, model, progress, updatedAtMs,
    ...(status==="running" && Array.isArray(t.activity) && t.activity.length ? {activity:t.activity.slice(-4)} : {}) };
}

function messages(runs, present, recover) {
  return runs.flatMap(r => {
    const { text, clueIds, model, modelLabel, requestedVersion, displayModel } = r.input;
    const revision=catalogVersion(r);
    const question = { role:"member", text, clueIds, model, modelLabel, requestedVersion,
      ...(revision ? {catalogRevision:revision} : {}),
      ...(r.seedIds?.length ? {catalogBound:true} : {}),
      hasImage:r.parts > 0 && (!r.input.stationReview || !!r.reply),
      ...(r.input.stationReview ? {stationReview:r.input.stationReview} : {}),
      ...(displayModel ? {displayModel} : {}), runId:r.id, createdAtMs:r.createdAtMs };
    if (!r.reply) return [question];
    // Both live reads and restored history pass this point. Only an authorized
    // member view may resolve private references. Model history has no presenter.
    const {historyRef,historyOnly,historical,gptUsage:ignoredUsage,...answer}=r.reply;
    if (!revision && r.input.catalogRevision) delete answer.catalogRevision;
    const local=!!(r.historyOnly || historyOnly);
    const retry=local && !historyRef && recover?.(r);
    const view=present && (local || historyRef) ? present(r.uid,historyRef || retry,local,answer) : undefined;
    return [question, { modelLabel, requestedVersion,
      ...(displayModel && !answer.model ? {displayModel} : {}), ...answer,
      ...(answer.debrief?{debrief:withFeedback(answer,r.feedback)}:{}),
      ...(local && present ? {historyOnly:true} : {}),
      ...view,
      ...(retry && view?.historical ? {text:"此前未能查阅，已按当前权限重新查询。"+view.text} : {}),
      ...(r.reply.discovery ? { runId:r.id, feedback:r.feedback || [] } : {}),
      ...(r.browserReport ? {browserReport:r.browserReport} : {}) }];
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

function createStore(db, { now = Date.now, dailyLimit = 20, notifyHandoff, presentHistory, recoverHistory, historyOnly, historyScope } = {}) {
  const loop=createSkillLoop({db,now,read});
  // Only process committed evidence, outside the user's transaction. A
  // secondary write failure must never turn a completed task into a retry.
  async function observe(id) {
    try { await loop.observe(id); }
    catch { console.warn("expandAgent: skill observation deferred"); }
  }
  async function sweepSkills() {
    if(Math.floor(now()/60000)%10===0) {
      try { await require("./system-cards").syncSystemCards(db,read,now); }
      catch { console.warn("expandAgent: method catalog update deferred"); }
    }
    if(Math.floor(now()/60000)%60!==0)return;
    try { await loop.sweep(); }
    catch { console.warn("expandAgent: skill review deferred"); }
  }
  const handoff=createHandoff({db,now,read,hash,isId,notify:notifyHandoff,
    async loadTask(tx,uid,threadId,runId) {
      const run=await read(doc(tx,"runs",runId));
      if (run?.uid!==uid || run.threadId!==threadId || run.id!==runId || run.browserReport ||
          !reviewable(run,-1) || !run.input?.web || run.offline || !run.reply.browserTask) return;
      const thread=await read(doc(tx,"threads",threadId));
      if (!visible(thread,uid) || thread.id!==threadId || !Number.isSafeInteger(run.seq) ||
          run.seq<1 || run.seq>thread.seq || (thread.seq===run.seq && thread.runId!==runId)) return;
      return run.reply.browserTask;
    }
  });
  // Use one monotonic cursor per member. Concurrent updates in the same millisecond
  // must not strand a thread on the boundary between two pages.
  async function activity(tx, uid, submit, local=false) {
    const ref = doc(tx, "quota", hash(uid));
    const previous = await read(ref);
    const time = now(), day = Math.floor((time + 8 * 3600000) / 86400000);
    const count = previous?.day === day ? previous.count : 0;
    const historyCount = previous?.day === day ? previous.historyCount || 0 : 0;
    if (submit && (local ? historyCount : count) >= dailyLimit) return null;
    const at = Math.max(time, (previous?.lastMs || 0) + 1);
    await ref.set({ day, count:count + Number(submit && !local), lastMs:at,
      historyCount:historyCount + Number(submit && local) });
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
    const threads = [];
    while (threads.length < 80) {
      const filter = { uid }, limit = 80 - threads.length;
      if (before) filter.updatedAtMs = db.command.lt(before);
      const { data } = await db.collection("expand_threads").where(filter)
        .orderBy("updatedAtMs", "desc").limit(limit).get();
      threads.push(...data.filter(t => visible(t, uid)).map(view));
      if (data.length < limit) break;
      before = data.at(-1).updatedAtMs;
    }
    return { ok:true, threads, before:threads.length === 80 ? threads.at(-1).updatedAtMs : 0 };
  }
  async function runs(uid, t, before) {
    const filter = { uid, threadId:t.id, seq:db.command.lt(before || t.seq + 1) };
    const { data } = await db.collection("expand_runs").where(filter).orderBy("seq", "desc").limit(pageSize).get();
    return data.filter(r => r.uid === uid && r.threadId === t.id).reverse();
  }
  async function get(uid, id, before) {
    if (!isId(id)) return denied;
    const ref = doc(db, "threads", id), t = await read(ref);
    if (!visible(t,uid)) return denied;
    const rows = await runs(uid, t, before);
    if (!visible(await read(ref),uid)) return denied;
    const thread = view(t);
    // Partial output is visible only to this turn's owner, never in the thread list or model history.
    if (!before && t.status === "running" && t.preview) thread.preview = t.preview;
    return { ok:true, thread, messages:messages(rows,presentHistory,recoverHistory), before:rows[0]?.seq > 1 ? rows[0].seq : 0,
      ...(historyScope ? {historyScope:historyScope(uid)} : {}) };
  }
  async function attachments(uid, id, evidence) {
    if (!isId(id)) return denied;
    const r = await read(doc(db, "runs", id));
    if (r?.uid !== uid || !isId(r.threadId) || (r.input?.stationReview && !r.reply)) return denied;
    const parent = doc(db,"threads",r.threadId);
    if (!visible(await read(parent),uid)) return denied;
    const target = evidence ? { uid, id:hash("evidence", id), parts:r.evidenceParts } : r;
    let files;
    try { files = await images(uid, target); }
    catch (error) {
      if (!visible(await read(parent),uid)) return denied;
      throw error;
    }
    return visible(await read(parent),uid) ? { ok:true, images:files } : denied;
  }
  async function submit(uid, requestId, threadId, input) {
    const id = hash("request", uid, requestId);
    const tid = threadId || hash("thread", uid, requestId);
    if (!isId(tid)) return denied;
    const explicit = input.continueRunId !== undefined || input.sourceIndex !== undefined;
    if (explicit && (!input.autoSearch || !threadId || !isId(input.continueRunId) ||
        !validIndex(input.sourceIndex))) return invalid;
    // Keep idempotency tied to the member's original request, including pre-upgrade runs.
    const { route, modelLabel, requestedVersion, displayModel, ...original } = input;
    const digest = hash(tid, original);
    const result = await db.runTransaction(async tx => {
      const current = doc(tx, "threads", tid), run = doc(tx, "runs", id);
      const old = await read(run);
      if (old) return old.uid === uid && old.digest === digest ? { ok:true } : { ok:false, error:"conflict" };
      const t = await read(current);
      if (threadId ? !visible(t,uid) : t || await read(removed(tx,uid,tid))) return denied;
      if (t && running(t)) return { ok:false, error:"busy" };
      const link = {};
      // Mark local-only prompts before a queued job can fail, time out or
      // outlive its model route. The question must never enter a later prompt.
      const local=historyOnly?.(input,t?.historyOnly);
      const follow=t && wantsFollowup(input);
      if (explicit || (!local && (follow || (t && addsEvidence(input))))) {
        const parent = await read(doc(tx, "runs", input.continueRunId || t.runId));
        if (parent?.uid !== uid || parent.threadId !== tid || !parent.reply) return denied;
        if (explicit && !reviewable(parent, input.sourceIndex)) return denied;
        if (input.stationReview && !stationContext(input,parent)) return {ok:false,error:"browser_unavailable"};
        if (input.useBrowserReport && !canUseReport(input,parent)) return {ok:false,error:"browser_unavailable"};
        // A fact check may have used the web. It remains chat history, not
        // a saved discovery task to inherit on “继续” or “换个说法”.
        if (!local && !parent.historyOnly && !parent.reply.historyOnly && !parent.reply.question && (parent.reply.decision || ((explicit || follow) &&
            (parent.reply.needsSearch || parent.input.clueIds.length || parent.parts || parent.rootId)))) {
          link.parentId = parent.id;
          link.rootId = parent.rootId || parent.id;
          link.seedIds = parent.seedIds || seedIds(parent.input);
          // Catalog numbers can be reused. Reject a mismatched continuation
          // before quota accounting, regardless of the follow-up wording.
          if (link.seedIds.length && input.catalogRevision && input.catalogRevision!==catalogVersion(parent))
            return {ok:false,error:"catalog_changed"};
          if (input.sourceIndex >= 0) link.source = {runId:parent.id, index:input.sourceIndex};
          else if (parent.source) link.source = parent.source;
          link.offline = staysOffline(input, parent);
        }
      }
      if (input.stationReview && link.parentId!==input.continueRunId) return invalid;
      const at = await activity(tx, uid, true, !!(local && historyScope?.(uid)));
      if (at === null) return { ok:false, error:"quota" };
      if (input.stationReview) await handoff.finish(tx,uid,link.parentId);
      const { images:files, ...question } = input;
      const parts = await putImages(tx, uid, id, files);
      const seq = (t?.seq || 0) + 1;
      const privateTurn=local?{historyOnly:true}:{};
      await run.set({ id, threadId:tid, seq, uid, digest, input:question, parts, createdAtMs:at, ...link, ...privateTurn });
      const title = t?.title || input.text.slice(0, 38) || input.clueIds.join("、") || "图片线索";
      await current.set({ id:tid, uid, seq, title, model:input.model, status:"queued", progress:"已排队，等待调查",
        ...(input.stationReview ? {station:true} : {}), ...privateTurn,
        updatedAtMs:at, runId:id, leaseUntil:0, token:"" });
      return { ok:true };
    });
    return result.ok ? get(uid, tid) : result;
  }

  // The small per-member recall index lives in a separate server-only document.
  // Run feedback remains available in history even after an index entry expires.
  async function lessons(uid, dbOrTx = db) {
    const row = await read(notebook(dbOrTx, uid));
    if (!row) return [];
    if (row.uid !== uid || !Array.isArray(row.entries)) throw Error("invalid notebook");
    return row.entries;
  }

  // Read only a closed action on the latest matching investigation. Keeping
  // this projection on its run makes deletion and feedback changes atomic.
  async function correctionFor(job,reviewKey) {
    if (!reviewKey) return;
    const {data}=await db.collection("expand_runs").where({uid:job.uid,reviewKey})
      .orderBy("createdAtMs","desc").field({uid:true,threadId:true,reviewKey:true,reviewAction:true,createdAtMs:true})
      .limit(1).get();
    const latest=data?.[0];
    if (!latest || latest.uid!==job.uid || latest.reviewKey!==reviewKey || !isId(latest.threadId) ||
        !Number.isSafeInteger(latest.createdAtMs) || latest.createdAtMs>=job.updatedAtMs ||
        latest.createdAtMs<now()-30*86400000 || !actionOf(latest.reviewAction)) return;
    if (visible(await read(doc(db,"threads",latest.threadId)),job.uid)) return latest.reviewAction;
  }

  function checkVersion(t, {expectedTitle, expectedUpdatedAtMs}) {
    if ((expectedTitle !== undefined && typeof expectedTitle !== "string") ||
        (expectedUpdatedAtMs !== undefined && !Number.isSafeInteger(expectedUpdatedAtMs))) return invalid;
    if ((expectedTitle !== undefined && expectedTitle !== t.title) ||
        (expectedUpdatedAtMs !== undefined && expectedUpdatedAtMs !== t.updatedAtMs))
      return {ok:false,error:"conflict"};
  }
  async function renameThread(uid, event) {
    const {threadId, title} = event;
    if (!isId(threadId) || typeof title !== "string" || !title.trim() ||
        /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(title) || [...title.trim()].length > 60) return invalid;
    return db.runTransaction(async tx => {
      const ref = doc(tx,"threads",threadId), t = await read(ref);
      if (!visible(t,uid)) return denied;
      const error = checkVersion(t,event);
      if (error) return error;
      const patch = {title:title.trim()};
      // The list cursor denotes message activity. Renaming never advances it.
      await ref.update(patch);
      return {ok:true,thread:view({...t,...patch})};
    });
  }

  // Pre-upgrade feedback lacks a threadId. Resolve only the IDs in this
  // member's bounded notebook; newer concurrent entries carry their owner.
  async function legacyLessons(uid, threadId) {
    const entries = await lessons(uid);
    const ids = [...new Set(entries.filter(e => !e.threadId && isId(e.runId)).map(e => e.runId))];
    const result = new Set();
    for (let i=0; i<ids.length; i+=10) {
      const {data} = await db.collection("expand_runs").where({_id:db.command.in(ids.slice(i,i+10))})
        .field({_id:true,uid:true,threadId:true}).limit(10).get();
      for (const r of data) if (r.uid === uid && r.threadId === threadId) result.add(r._id);
    }
    return result;
  }
  async function deleteThread(uid, event) {
    const {threadId} = event;
    if (!isId(threadId)) return invalid;
    const legacy = await legacyLessons(uid,threadId);
    const lock = await db.runTransaction(async tx => {
      const ref = doc(tx,"threads",threadId), t = await read(ref);
      if (!t) return (await read(removed(tx,uid,threadId)))?.deleted ?
        {ok:true,threadId,deleted:true} : denied;
      if (t.uid !== uid || t.id !== threadId) return denied;
      if (t.status === "deleting") return t;
      if (running(t)) return {ok:false,error:"busy"};
      const error = checkVersion(t,event);
      if (error) return error;
      const old = await lessons(uid,tx);
      const entries = old.filter(e => e.threadId !== threadId && !legacy.has(e.runId));
      await handoff.finish(tx,uid,null,threadId);
      if (entries.length !== old.length) {
        if (entries.length) await notebook(tx,uid).set({uid,entries});
        else await removeOne(notebook(tx,uid));
      }
      // Close all public paths before child cleanup. A timer can resume
      // solely from this server-created row if the caller disconnects.
      const marker = {id:threadId,uid,status:"deleting",updatedAtMs:t.updatedAtMs,deleteVersion:0};
      await ref.set(marker);
      return marker;
    });
    return lock.status === "deleting" ? purge(lock) : lock;
  }
  async function purge(marker) {
    const {id:threadId,uid} = marker;
    const done = {ok:true,threadId,deleted:true};
    const until = Date.now()+6000;
    for (let batch=0; batch<8 && Date.now()<until; batch++) {
      // Project identifiers only. Never transfer historical images or full
      // replies to enumerate children. Keep runs until all parts are gone.
      const {data:runs} = await db.collection("expand_runs").where({uid,threadId})
        .field({_id:true,id:true,uid:true,threadId:true}).limit(5).get();
      if (runs.some(r => !isId(r.id) || r.id !== r._id || r.uid !== uid || r.threadId !== threadId))
        throw Error("invalid history");
      const owners = runs.flatMap(r => [r.id,hash("evidence",r.id)]);
      const {data:assets} = owners.length ? await db.collection("expand_assets")
        .where({uid,runId:db.command.in(owners)}).field({_id:true,uid:true,runId:true}).limit(11).get() : {data:[]};
      if (assets.some(a => !isId(a._id) || a.uid !== uid || !owners.includes(a.runId)))
        throw Error("invalid asset");
      marker = await db.runTransaction(async tx => {
        const ref = doc(tx,"threads",threadId), current = await read(ref);
        if (!current) return null;
        if (current.uid !== uid || current.status !== "deleting") throw Error("invalid deletion");
        // A concurrent retry or timer already committed this batch.
        if (current.deleteVersion !== marker.deleteVersion) return current;
        if (!runs.length) {
          // The first request ID deterministically generates this thread ID.
          // Keep only a hashed replay guard, without member or message data.
          await removed(tx,uid,threadId).set({deleted:true});
          await removeOne(ref);
          return null;
        }
        for (const a of assets.slice(0,10)) await removeOne(doc(tx,"assets",a._id));
        if (assets.length <= 10) for (const r of runs) await removeOne(doc(tx,"runs",r.id));
        const deleteVersion = current.deleteVersion+1;
        await ref.update({deleteVersion});
        return {...current,deleteVersion};
      });
      if (!marker) return done;
    }
    return {ok:true,threadId,deleted:false,pending:true};
  }
  async function resumeDeletion() {
    const {data} = await db.collection("expand_threads").where({status:"deleting"})
      .orderBy("updatedAtMs","asc").limit(1).get();
    const marker = data[0];
    if (marker?.uid && isId(marker.id) && marker.id === marker._id) await purge(marker);
  }

  async function feedback(uid, {threadId, runId, index, decision, reason = ""}) {
    if (!isId(threadId) || !isId(runId) || !validIndex(index) ||
        !["keep","exclude","clear"].includes(decision) || typeof reason !== "string" ||
        reason.length > 300 || (decision !== "clear" && !reason.trim())) return invalid;
    const saved=await db.runTransaction(async tx => {
      const t = await read(doc(tx,"threads",threadId));
      if (!visible(t,uid)) return denied;
      const ref = doc(tx,"runs",runId), run = await read(ref);
      if (run?.uid !== uid || run.threadId !== threadId || !reviewable(run, index)) return denied;
      if (running(t)) return { ok:false, error:"busy" };
      const entries = (await lessons(uid, tx)).filter(l => l.runId !== runId || l.index !== index);
      const feedback = (run.feedback || []).filter(f => f.index !== index);
      if (decision !== "clear") {
        const item = {index,decision,reason:reason.trim()};
        feedback.push(item);
        entries.unshift({...lesson(run,item),threadId});
      }
      const debrief=withFeedback(run.reply,feedback);
      await ref.update({feedback,...(debrief && run.reviewAction!==undefined?{reviewAction:debrief.next?.action || ""}:{})});
      await notebook(tx,uid).set({ uid, entries:entries.slice(0,50) });
      return {ok:true,feedback,...(debrief?{debrief}:{})};
    });
    if(saved.ok)await observe(runId);
    return saved;
  }

  // User-supplied local readings are separate from the cloud's verified findings.
  // Keep the original reply immutable and make retries safe without a second charge.
  async function saveBrowserReport(uid,{threadId,runId,report}) {
    if (!isId(threadId) || !isId(runId)) return invalid;
    return db.runTransaction(async tx=>{
      const ref=doc(tx,"runs",runId), run=await read(ref);
      if (run?.uid!==uid || run.threadId!==threadId || !visible(await read(doc(tx,"threads",threadId)),uid)) return denied;
      const task=run.reply?.browserTask;
      if (!task || !reviewable(run,-1) || !run.input.web || run.offline) return invalid;
      const clean=cleanReport(report,task.bodyOnly,false,task.textOnly,task.mode);
      if (!clean || Buffer.byteLength(JSON.stringify(clean))>reportByteLimit ||
          (task.mode==="exact" && (clean.results.length>3 || clean.coverStats?.seen>12)) ||
          (clean.coverage && clean.coverStats?.seen && !clean.queries?.length) ||
          (clean.covers?.length && (!task.mode || !clean.queries?.length)) ||
          clean.queries?.some((q,i) => q !== (task.queries || [task.query])[i])) return invalid;
      if (run.browserReport) {
        return run.browserDigest===hash(clean) ? {ok:true,report:run.browserReport} : {ok:false,error:"conflict"};
      }
      const saved={...clean,savedAt:new Date(now()).toISOString()};
      await handoff.finish(tx,uid,runId);
      await ref.update({browserReport:saved,browserDigest:hash(clean)});
      return {ok:true,report:saved};
    });
  }

  // Writers race only inside short transactions. No model or network call runs inside one.
  async function claim(uid, id) {
    if (!isId(id)) return null;
    return db.runTransaction(async tx => {
      const ref = doc(tx, "threads", id), t = await read(ref);
      if (t?.uid !== uid || (t.status !== "queued" && !expired(t, now()))) return null;
      const stale = t.status === "running";
      const token = randomUUID();
      await ref.update({ status:"running", progress:"正在阅读你的问题…", activity:[], token, leaseUntil:now() + 260000 });
      return { ...t, token, stale, activity:[] };
    });
  }
  async function progress(job, message, preview = "") {
    const { id, uid, token } = job;
    const step=operation(message);
    if (step && job.activity?.at(-1)!==step)
      job.activity=[...(job.activity || []).slice(-3),step];
    await db.collection("expand_threads").where({ _id:id, uid, token, status:"running" })
      .update({ progress:String(message).slice(0, 140), activity:job.activity || [], preview:preview.slice(0,12000) });
  }
  async function finish(job, reply, {remember,key}={}) {
    const evidence = [];
    const withheldText = new Set();
    const validPicture = data => typeof data==="string" && data.length<=700000 &&
      /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data);
    const positions=[];
    const sources = (reply.sources || []).map(({ evidenceImage, extraPictures, evidenceRunId, evidenceIndex,
        highlight, highlightKind, highlightPictureIndex, ...item }) => {
      const slots=new Map();
      positions.push(slots);
      if (validPicture(evidenceImage) && evidence.length < 3) {
        const caption=item.imageText;
        Object.assign(item,pictureReview(item,evidenceImage));
        if (typeof caption==="string" && caption.trim() && item.imageText==="") {
          withheldText.add(caption);
          if (typeof item.evidence==="string") item.evidence=item.evidence.split("原页配图文字")[0].trim();
        }
        item.evidenceRunId = job.runId;
        item.evidenceIndex = evidence.push(evidenceImage) - 1;
        slots.set(0,0);
      }
      return item;
    });
    // Keep one shared, private evidence budget. Allocate principal images
    // before companions and never persist inline bytes inside history.
    for (const [i,item] of sources.entries()) {
      if (item.evidenceRunId!==job.runId || !Array.isArray(reply.sources[i].extraPictures)) continue;
      for (const [j,pic] of reply.sources[i].extraPictures.slice(0,2).entries()) {
        if(evidence.length>=3) break;
        if (!validPicture(pic?.image) || evidence.includes(pic.image)) continue;
        (item.extraPictures ??= []).push({
          evidenceRunId:job.runId,evidenceIndex:evidence.push(pic.image)-1,
          change:["redraw","caption","layout","frame","none"].includes(pic.change)?pic.change:"uncertain",
          imageText:typeof pic.imageText==="string" ? pic.imageText.slice(0,100) : "",
          ...pictureReview(pic,pic.image)
        });
        positions[i].set(j+1,item.extraPictures.length);
      }
    }
    // Missing means legacy. An empty list means no excerpt passed review.
    const highlights=Array.isArray(reply.highlights)?savedHighlights(reply,sources,positions,withheldText):undefined;
    const saved = JSON.parse(JSON.stringify({ ...reply, sources, highlights }));
    // Both inline summaries and the line-by-line Markdown quote may have
    // been rendered before attachment verification.
    if (withheldText.size && typeof saved.text==="string") {
      for (const text of withheldText) {
        const quote=text.split("\n").map(line=>"> "+line.trim().replace(/\s+/gu," ")
          .replace(/([\\`*_\[\]<>|~])/g,"\\$1")).join("\n");
        saved.text=saved.text.replaceAll(quote,"（配图文字未核实）").replaceAll(text,"（配图文字未核实）")
          .replaceAll(text.trim().replace(/\s+/gu," "),"（配图文字未核实）");
      }
    }
    if (Array.isArray(saved.expressionLeads)) {
      saved.expressionLeads = saved.expressionLeads.filter(lead=>lead?.kind!=="image" ||
        sources.some(source=>source.url===lead.url && [source,...(source.extraPictures||[])].some(pic=>
          pic.evidenceRunId===job.runId && pic.reviewStatus==="agreement" && pic.imageHash===lead.imageHash &&
          typeof lead.phrase==="string" && lead.phrase && pic.imageText?.includes(lead.phrase))));
      if (!saved.expressionLeads.length) delete saved.expressionLeads;
    }
    if (Buffer.byteLength(JSON.stringify(saved)) > 90000) throw new Error("reply limit");
    const committed=await db.runTransaction(async tx => {
      const ref = doc(tx, "threads", job.id), t = await read(ref);
      if (t?.token !== job.token || t.runId !== job.runId || t.uid !== job.uid) return false;
      const at = await activity(tx, t.uid, false);
      const run = doc(tx, "runs", t.runId);
      const evidenceParts = await putImages(tx, t.uid, hash("evidence", t.runId), evidence);
      const patch={reply:{ ...saved, createdAtMs:at }, evidenceParts};
      // Save only trusted observations beside the reply in its existing
      // owner-checked transaction, outside model history and reply size limits.
      if (job.model==="gpt" && job.gptUsage) patch.gptUsage=job.gptUsage;
      if (remember && saved.debrief && saved.investigation?.intent==="explore") {
        if (key) patch.reviewKey=key;
        patch.reviewAction=actionOf(saved.debrief.next?.action)?.action || "";
      }
      if (t.station) {
        // A timeout or an unreadable/login screen must never leave a
        // retrievable attachment. Compact all accepted images atomically,
        // keeping original shot numbers independent of the attachment index.
        const row=await read(run);
        if (row?.uid!==t.uid || row.id!==t.runId || !row.input.stationReview) throw Error("station owner");
        const keep=new Set((saved.stationReview?.checks || []).filter(c=>
          c.status==="hit" || c.status==="miss").map(c=>c.shotIndex));
        const files=keep.size ? await images(t.uid,row) : [];
        const accepted=[];
        const shots=row.input.stationReview.shots.map((meta,i)=>{
          if (!keep.has(i)) return meta;
          if (!files[i]) throw Error("station attachment");
          return {...meta,imageIndex:accepted.push(files[i])-1};
        });
        patch.input={...row.input,stationReview:{shots}};
        if (accepted.length!==shots.length) {
          patch.parts=await putImages(tx,t.uid,t.runId,accepted);
          for (let i=patch.parts;i<row.parts;i++) await removeOne(doc(tx,"assets",hash(t.runId,i)));
        }
      }
      await run.update(patch);
      await ref.update({ status:reply.kind === "error" ? "failed" : "done", updatedAtMs:at,
        progress:"", activity:[], preview:"", token:"", leaseUntil:0 });
      return true;
    });
    if(committed && !job.historyOnly && !reply.historyOnly && reply.kind==="reply" && reply.discovery)
      await observe(job.runId);
    return committed;
  }
  async function context(job) {
    const rows = await runs(job.uid, job);
    const current = rows.pop();
    if (current?.id !== job.runId) throw new Error("missing run");
    const input = { ...current.input, images:await images(job.uid, current) };
    const result = { input, history:modelHistory(rows) };
    const previous=rows.at(-1);
    if (!current.parentId && (previous?.historyOnly || previous?.reply?.historyOnly))
      result.previousHistory={only:true,ref:previous.reply?.historyRef || recoverHistory?.(previous)};
    if (!current.parentId && input.stationReview) throw Error("missing station task");
    if (!current.parentId) return result;
    const saved = new Map(rows.map(r => [r.id, r]));
    async function earlier(id) {
      const run = saved.get(id) || await read(doc(db,"runs",id));
      if (run?.uid !== job.uid || run.threadId !== job.id || run.seq >= current.seq || !run.reply)
        throw Error("missing previous investigation");
      saved.set(id,run);
      return run;
    }
    const parent = await earlier(current.parentId);
    if (input.stationReview) {
      const station=stationContext(input,parent);
      if (!station || !reviewable(parent,-1)) throw Error("station unavailable");
      if (!station.objective && current.rootId && current.rootId!==parent.id) {
        const origin=await earlier(current.rootId);
        if (origin.input.model===input.model && origin.input.route===input.route) station.objective=origin.reply.focus;
      }
      return {input,history:[],station};
    }
    const root = await earlier(current.rootId);
    const source = current.source && (await earlier(current.source.runId)).reply.sources[current.source.index];
    const chain = [parent];
    while (saved.has(chain[0].parentId) && chain.length < pageSize) chain.unshift(saved.get(chain[0].parentId));
    // Branching from an older answer must not inherit unrelated later turns.
    if (chain[0].id !== root.id) chain.unshift(root);
    result.history = modelHistory(chain,input);
    result.rootId = root.id;
    if (!parent.historyOnly && !parent.reply.historyOnly && parent.input.model===input.model &&
        parent.input.route===input.route && parent.input.requestedVersion===input.requestedVersion &&
        parent.reply.investigation?.intent==="explore" && parent.createdAtMs>=now()-30*86400000)
      result.previousCorrection=actionOf(parent.reviewAction)?.action;
    if (seedIds(root.input).length) {
      const original=catalogVersion(root);
      const expected=input.catalogRevision || catalogVersion(parent);
      if (expected && original!==expected)
        throw Object.assign(new Error("catalog changed"),{code:"CATALOG_REVISION_MISMATCH"});
      if (original) input.catalogRevision=original;
    }
    input.continuation = continuation(parent, root, source, chain, input.text);
    if (current.offline) input.web = false;
    if (input.useBrowserReport) {
      if (!canUseReport(input,parent)) throw Error("unavailable report");
      const task = parent.reply.browserTask;
      const report = cleanReport(parent.browserReport,task.bodyOnly,false,task.textOnly,task.mode);
      if (!hasLeads(report,task)) throw Error("missing report");
      input.browserEvidence = browserEvidence(report);
      // Only a deliberate follow-up on a saved exploration may reuse the
      // remaining work links. They have no verified content of their own.
      if (task.mode==="explore" && input.web && report.candidates.length)
        input.browserCandidates=report.candidates;
      if (parent.reply.browserTask.bodyOnly) input.browserBodyOnly = true;
      if (parent.reply.browserTask.textOnly) input.browserTextOnly = true;
    }
    input.clueIds = [...new Set([...input.clueIds,...root.input.clueIds])].slice(0,3);
    const material = parent.reply.decision ? [...chain].reverse().find(r=>r.parts) : root;
    if (!input.images.length && material?.parts) {
      if (material.input.route === input.route && material.input.model === input.model) input.images = await images(job.uid,material);
      else result.imageWithheld = true;
    }
    return result;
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
  return { list, get, attachments, submit, claim, context, progress, finish, next, feedback, lessons, correctionFor, saveBrowserReport,
    renameThread, deleteThread, resumeDeletion, sweepSkills,
    handoff:handoff.dispatch };
}
module.exports = { createStore, read, hash, isId };
