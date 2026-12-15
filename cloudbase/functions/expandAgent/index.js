"use strict";

const { createStore } = require("./store");
const { readInput, loadCatalog, publishedSkills } = require("./materials");
const { capabilities, createModelTools } = require("./models");
const { createInspector } = require("./inspect");

const invalid = { ok:false, error:"invalid" };
const authError = { ok:false, error:"auth" };
const failure = (reason, model) => ({
  role:"reply", kind:"error", requestedModel:model, text:reason,
  checks:[{ status:"failed", query:"本次调查", reason }]
});

function allowed(uid, env) {
  const members = (env.EXPAND_ALLOWED_UIDS || "").split(",").map(s => s.trim()).filter(Boolean);
  return !!uid && (!members.length || members.includes(uid));
}

function service({ db, env = process.env, now = Date.now, load = loadCatalog, skills = publishedSkills,
  modelTools = createModelTools, inspector = createInspector,
  investigate = args => require("./investigate").investigate(args) }) {
  const limit = Number(env.EXPAND_DAILY_LIMIT);
  const store = createStore(db, { now, dailyLimit:Number.isSafeInteger(limit) && limit >= 1 ? limit : 20 });

  async function execute(uid, id) {
    const job = await store.claim(uid, id);
    if (!job) return;
    if (job.stale) {
      // A hard timeout may have happened after a billed call. Don't charge again on recovery.
      return store.finish(job, failure("上次执行中断，未取得完整结果。请重新提交调查。", job.model));
    }
    const deadlineMs = now() + 205000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 210000);
    const signal = controller.signal;
    let problem = "无法读取调查材料，请稍后重试。";
    try {
      const { input, history } = await store.context(job);
      const cap = capabilities(env);
      if (!allowed(uid, env) || !cap.models.includes(input.model) || (input.web && !cap.web)) {
        problem = "所选调查服务当前不可用，未继续调用。";
        throw new Error();
      }
      problem = "未能读取完整线索目录，本次无法核对新增样本，请稍后重试。";
      const materials = await load(input, signal);
      const warnings = [...materials.warnings];
      const confirmed = await skills(db).catch(() => {
        warnings.push({ status:"failed", query:"团队经验", reason:"未取到已确认的经验，本次只使用已提供的材料与历史。" });
        return [];
      });
      problem = "调查未完成，请稍后重试。";
      const model = modelTools({ model:input.model, env, signal });
      const reply = await investigate({
        input:{ ...input, images:materials.images, imageRefs:materials.imageRefs }, history, catalog:materials.catalog, skills:confirmed,
        tools:{ ...model, inspect:inspector({ signal }) }, deadlineMs,
        onProgress:({ message }) => message ? store.progress(job, message).catch(() => {}) : undefined
      });
      if (!reply || !reply.text) throw new Error();
      const result = {
        ...reply, role:"reply", requestedModel:input.model, model:model.modelId,
        checks:[...warnings, ...(reply.checks || [])], catalogRevision:materials.revision
      };
      problem = "未能完整保存调查证据，本次没有计入新增，请稍后重试。";
      await store.finish(job, result);
    } catch {
      const message = signal.aborted ? "调查超过时间上限，未获得完整结果，请稍后重试。" : problem;
      await store.finish(job, failure(message, job.model));
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  async function dispatch(uid, event) {
    if (!allowed(uid, env)) return authError;
    const { action, threadId, requestId, before } = event;
    if (before != null && (!Number.isSafeInteger(before) || before < 0)) return invalid;
    const cap = capabilities(env);
    switch (action) {
      case "capabilities":
        return { ok:true, version:"expand-v1", ...cap };
      case "list": return store.list(uid, before);
      case "get": return store.get(uid, threadId, before);
      case "attachments": return store.attachments(uid, event.runId, event.evidence === true);
      case "submit": {
        const input = readInput(event);
        if (!input || typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId) ||
            (threadId !== undefined && (typeof threadId !== "string" || !threadId))) return invalid;
        if (!cap.models.includes(input.model) || (input.web && !cap.web)) return { ok:false, error:"unavailable" };
        return store.submit(uid, requestId, threadId, input);
      }
      case "execute":
        await execute(uid, threadId);
        return store.get(uid, threadId);
      default: return invalid;
    }
  }

  // This method is not a user action. No input-controlled thread ID or results on the timer path.
  async function tick() {
    const next = await store.next();
    if (next) await execute(next.uid, next.id);
    return { ok:true };
  }
  return { dispatch, tick };
}

async function handle(app, event = {}, env = process.env, runtime = {}) {
  // Identity must come exclusively from the CloudBase runtime, never the caller's payload.
  if (!event || event.httpMethod || event.requestContext) return authError;
  const auth = await app.auth().getUserInfo();
  const uids = [auth?.uid, runtime.TCB_UUID, env.TCB_UUID].filter(Boolean);
  const anonymous = [auth?.isAnonymous, runtime.TCB_ISANONYMOUS_USER, env.TCB_ISANONYMOUS_USER]
    .some(flag => flag === true || flag === "true");
  if (anonymous || new Set(uids).size > 1) return authError;
  const uid = uids[0];
  if (!uid && !event.action && (runtime.TRIGGER_SRC || env.TRIGGER_SRC) === "timer" &&
      (!event.TriggerName || event.TriggerName === "resumeExpand")) {
    return service({ db:app.database(), env }).tick();
  }
  if (typeof uid !== "string" || !uid.trim()) return authError;
  return service({ db:app.database(), env }).dispatch(uid, event);
}

exports.main = async (event, context) => {
  try {
    const cloudbase = require("@cloudbase/node-sdk");
    // The Node SDK parses SCF's serialized environment. Local function emulators
    // can supply the decoded object instead. Both are runtime context, never event data.
    const runtime = context?.environment && typeof context.environment === "object"
      ? context.environment : cloudbase.getCloudbaseContext(context);
    const app = cloudbase.init({ env:runtime.TCB_ENV || cloudbase.SYMBOL_CURRENT_ENV, throwOnCode:true });
    return await handle(app, event, process.env, runtime);
  } catch {
    // Don't log member content, cloud errors, API responses, URLs or keys.
    console.error("expandAgent: service unavailable");
    return { ok:false, error:"unavailable" };
  }
};
exports.service = service;
exports.handle = handle;
