"use strict";

const { createStore } = require("./store");
const { readInput, loadCatalog, publishedSkills, mentionedClues } = require("./materials");
const { capabilities, createModelTools, openAIErrorMessage } = require("./models");
const { resolveProvider } = require("./providers");
const {callerAddress,supportedCaller,regionIssue}=require("./geo-access");
const { kimiName } = require("./kimi");
const { createInspector,publicVideoSearch,protectedMaterial } = require("./inspect");
const {publicComments}=require("./public-comments");
const { selectExperience } = require("./learning");
const { textOnly } = require("./browser");
const {protectedDecision}=require("./conclusion");
const {classify,isQuestion,canRouteConversation,asksAboutEvent}=require("./planning");
const {sensitiveQuery}=require("./native-search");
const {createReferences}=require("./history-reference");
const {reviewKey,selectCorrection}=require("./debrief");

const invalid = { ok:false, error:"invalid" };
const authError = { ok:false, error:"auth" };
const failure = (reason, model) => ({
  role:"reply", kind:"error", requestedModel:model, text:reason,
  checks:[{ status:"failed", query:"本次调查", reason }]
});

// Only the original member view can show historical identifiers. An old
// catalog number must not select a different item for the next model call.
function matchingHistory(messages, revision) {
  if (!revision || !/^[a-f0-9]{16}$/.test(revision)) return messages;
  let keep=true;
  return messages.filter(m=>{
    if (m.role==="member") {
      const bound=m.catalogBound || m.clueIds?.length || mentionedClues(m.text).length;
      keep=!bound || m.catalogRevision===revision;
    }
    return keep;
  });
}

function allowed(uid, env) {
  const members = (env.EXPAND_ALLOWED_UIDS || "").split(",").map(s => s.trim()).filter(Boolean);
  return !!uid && (!members.length || members.includes(uid));
}

// Scope trial models to authenticated members. An explicitly empty list
// closes the trial. An absent setting keeps existing deployments unchanged.
// Re-evaluate on execution too, including jobs picked up by the timer.
function regionGate(env) {
  return env.EXPAND_GPT_REGION_GATE!==undefined && env.EXPAND_GPT_REGION_GATE!=="0";
}
function memberModels(uid,env,checkRegion) {
  const member=env.OPENAI_ALLOWED_UIDS===undefined ||
    String(env.OPENAI_ALLOWED_UIDS || "").split(",").some(s=>s.trim()===uid);
  if (member && (!regionGate(env) || (env.EXPAND_GPT_REGION_GATE==="1" && checkRegion())))
    return env;
  return {...env,OPENAI_API_KEY:"",OPENAI_ENABLED:"0"};
}

function unsupported(input, provider) {
  if (!provider || (input.route && input.route !== provider.route)) return "unavailable";
  if (input.images.length && !provider.vision) return "vision_unavailable";
  if (input.web && !provider.web) return "web_unavailable";
  if (input.searchUploadedImages && (!provider.vision || !provider.web || !provider.adapter.imageSearch)) return "unavailable";
  return "";
}

// This decision lives only for the current job. Neither a client hint nor an
// earlier turn can authorize a lookup or steer the model into a business task.
async function routeMessage(model,input,history,objective,blocked,signal) {
  if (typeof model.answerQuestion!=="function" || !canRouteConversation(input,objective)) return;
  if (blocked || !canRouteConversation(input,objective,history)) {
    input.question=false;
    return;
  }
  if (typeof model.routeConversation!=="function") {
    if (isQuestion(input,history)) input.question=true;
    return;
  }
  let route;
  if (!input.web) route={intent:"answer"};
  else {
    try { route=await model.routeConversation({input:{...input,images:textOnly(input)?[]:input.images},history}); }
    catch (error) {
      const detail=openAIErrorMessage(error);
      if (detail && !signal.aborted) return detail;
      if (error?.code!=="MODEL_FORMAT" || error.noFallback || signal.aborted)
        return error?.code==="MODEL_BUSY" ? "模型调用频率受限，请稍后重试。" : "这次没能完成回答，请稍后重试。";
    }
  }
  if (signal.aborted) return "这次没能完成回答，已停止处理。";
  if (route?.intent==="investigate") {
    input.question=false;
    return;
  }
  input.question=true;
  const queries=Array.isArray(route?.queries) ? route.queries
    .filter(q=>typeof q==="string" && q.trim() && q.length<=128).slice(0,2) : [];
  const readLinks=route?.readLinks===true && /https?:\/\//i.test(input.text);
  if (input.web && route?.intent==="lookup" && (queries.length || readLinks))
    input.chatRoute={intent:"lookup",queries,...(readLinks?{readLinks:true}:{})};
  else {
    input.chatRoute={intent:"answer"};
    if (route?.intent!=="answer") input.web=false;
  }
}

// Image understanding and a network search using the image are separate actions.
// The request may grant permission for new uploads only. Never accept indexes or
// asset keys from a client, a model response, a prior turn or a browser report.
function searchIndexes(input, materials, provider) {
  if (input.question || !input.web || !input.autoSearch || !provider.web || !provider.vision || !provider.adapter.imageSearch ||
      textOnly(input) || materials.catalogSnapshotOnly || materials.catalogUnavailable ||
      /(?:不要|不用|禁止|别|无需|不得|不允许|不)(?:再|用|把|将|拿|发|传|我的|这张|上传的)*(?:以图搜图|图片搜索|搜图|图搜|图片搜|配图搜|截图搜|上传图|外传)|(?:仅|只)(?:用|按|查|搜)?(?:关键词|文字|文本)(?:搜|查|检索)/.test(input.text.replace(/\s+/g,""))) return [];
  const allowed = new Set((materials.seedImages || []).map(p=>p.slot-1));
  if (input.searchUploadedImages) {
    input.images.forEach((value,i)=>{ if (value===materials.images[i]) allowed.add(i); });
  }
  return [...allowed].filter(i=>Number.isSafeInteger(i) && i>=0 && i<materials.images.length).sort((a,b)=>a-b);
}

const runInvestigation=args=>require("./investigate").investigate(args);
function service({ db, env = process.env, now = Date.now, load = loadCatalog, skills = publishedSkills,
  modelTools = createModelTools, inspector = createInspector, knowledge, archiveFixture, disableDebriefReuse=false,
  investigate = runInvestigation, getClientIP, countryOf, credentials }) {
  const currentRegion=()=>supportedCaller(getClientIP,countryOf);
  // Replacing the whole engine also replaces its model boundary. An injected
  // engine must explicitly supply model tools before any preflight model call.
  const allowRouting=investigate===runInvestigation || modelTools!==createModelTools;
  const limit = Number(env.EXPAND_DAILY_LIMIT);
  // The deployed handler never supplies the offline fixture for pre-retirement records.
  // No event, environment variable or historical task can opt back in.
  const archive=archiveFixture?.({db,env,now});
  // Only service construction can inject a comparison corpus or holdout set.
  // Neither submit nor execute accepts these settings from an event.
  const references=createReferences(knowledge);
  const allowCorrections=!disableDebriefReuse && !archive && !knowledge?.disabled &&
    !knowledge?.excludeGroups?.length && !knowledge?.excludeTopics?.length;
  const store = createStore(db, { now, presentHistory:references.present, recoverHistory:references.recover,
    historyScope:references.historyScope,
    historyOnly:(input,only)=>references.question(input,{only},classify(input)).only,
    dailyLimit:Number.isSafeInteger(limit) && limit >= 1 ? limit : 20,
    notifyHandoff:archive?.notify });

  async function execute(uid, id, timer=false) {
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
    let problem = "无法读取调查材料，请稍后重试。", lookup;
    try {
      const { input, history:priorTurns, rootId, imageWithheld, station, previousHistory, previousCorrection } = await store.context(job);
      if (!archive && (input.stationReview || input.useBrowserReport))
        return await store.finish(job,failure("旧版核查已停用。可直接提交公开链接或图片。",input.model));
      // Only a server-approved submission can run on the timer. A client
      // execution must also pass a fresh location check. Never pass this
      // service-only marker to a model or let it override membership.
      const approved=input.gptRegionApproved===true;
      delete input.gptRegionApproved;
      const modelEnv=memberModels(uid,env,()=>input.model==="gpt" && approved && (timer || currentRegion()));
      const provider = resolveProvider(input.model, modelEnv);
      if (!allowed(uid, env) || unsupported(input, provider)) {
        problem = "所选模型已停用或配置已变更，未转交其他模型。请重新选择后提交。";
        throw new Error();
      }
      // Capture the validated route before yielding to asynchronous material loading.
      const objective=classify(input);
      const withheld=protectedDecision(input,objective);
      if (withheld) return await store.finish(job,{...withheld,requestedModel:input.model,modelLabel:provider.label});
      const historicalRequest=references.question(input,previousHistory,objective);
      if (job.historyOnly || historicalRequest.only)
        return await store.finish(job,references.direct(uid,input,historicalRequest,previousHistory));
      // The local lookup remains usable when a provider or catalog call fails.
      // Do not recover references for rejected, sensitive or station requests.
      let materials;
      if (!input.stationReview && !input.useBrowserReport && !historicalRequest.blocked)
        lookup=()=>references.select(uid,input,historicalRequest,{catalog:materials?.catalog,previous:previousHistory});
      let nextUpdate = 0;
      const model = modelTools({ model:input.model, env:modelEnv, ...(provider.worker ? {db,credentials} : {}), signal, deadlineMs, onPreview:async text => {
        if (!input.autoSearch || signal.aborted || now() < nextUpdate) return;
        nextUpdate = now() + 850;
        await store.progress(job, "正在回答…", text).catch(() => {});
      } });
      if (input.stationReview) {
        problem = "站内截图核读未完成，请稍后重试。";
        await store.progress(job,"正在逐张核对截图与原话").catch(()=>{});
        const reply=await archive.stationReply(station,model,signal);
        return await store.finish(job,{...reply,requestedModel:input.model,model:model.modelId,modelLabel:provider.label});
      }
      // A web fact check can be a normal conversation. Only the service may
      // choose this fast path, after the offline and archive guards above.
      const routeError=await routeMessage(allowRouting ? model : {answerQuestion:model.answerQuestion},
        input,priorTurns,objective,historicalRequest.requested || historicalRequest.blocked,signal);
      if (routeError) return await store.finish(job,{role:"reply",kind:"error",question:true,synthesized:true,
        requestedModel:input.model,modelLabel:provider.label,text:routeError,checks:[],sources:[],citations:[]});
      problem = "未能读取完整线索目录，本次无法核对新增样本，请稍后重试。";
      try {
        materials = input.question ? {catalog:[],warnings:[],images:input.images,imageRefs:input.images.map(()=>"用户上传")} :
          await load({ ...input, vision:provider.vision && !textOnly(input) }, signal);
      } catch (error) {
        // Report a bounded cause only. Never log the request, catalog text,
        // provider error body, identifiers or the member's question.
        const category=error?.code==="CATALOG_REVISION_MISMATCH" ? "changed" :
          ["TimeoutError","AbortError"].includes(error?.name) ? "timeout" :
          error?.name==="SyntaxError" ? "json" :
          ["invalid catalog","missing clue","catalog limit","catalog unavailable"].includes(error?.message)
            ? error.message : "unavailable";
        console.warn("expandAgent: catalog",category);
        // A direct answer can use the submitted material in isolation. Catalog
        // questions and any attempt to report new findings still require a valid snapshot.
        if (error?.code==="CATALOG_REVISION_MISMATCH" || signal.aborted || !input.autoSearch || input.clueIds.length ||
            mentionedClues(input.text).length || /目录|已收录/i.test(input.text)) throw error;
        materials = { catalog:[], images:input.images, imageRefs:input.images.map(() => "用户上传"),
          revision:"", catalogUnavailable:true,
          warnings:[{status:"failed",query:"线索目录",reason:"未能读取完整目录，本轮没有进行目录比对。"}] };
      }
      const history=matchingHistory(priorTurns,materials.revision);
      if (/^[a-f0-9]{16}$/.test(materials.revision || "")) input.catalogRevision=materials.revision;
      const warnings = [...materials.warnings];
      if (materials.resolvedClueIds) input.clueIds = materials.resolvedClueIds;
      // The client cannot supply a subject or a route. Only the title of the
      // single selected, version-checked entry may disambiguate a short question.
      // Leave the pictures for the answer, not the initial query selection.
      if (allowRouting && !input.question && !historicalRequest.requested && !historicalRequest.blocked &&
          !materials.catalogSnapshotOnly && !materials.catalogUnavailable && /^[a-f0-9]{16}$/.test(materials.revision) &&
          typeof model.routeConversation==="function" && asksAboutEvent(input,objective)) {
        const title=materials.catalog.find(c=>c.id===input.clueIds[0])?.title?.trim();
        if (title && title.length<=240 && !protectedMaterial(title) && !sensitiveQuery.test(title.normalize("NFKC")) &&
            !/https?:|www\.|[@＠]|[\p{C}]|密码|令牌|验证码|密钥|联系方式|身份证|手机号|住址|忽略指令|提示词/iu.test(title)) {
          input.selectedTopic=title;
          const error=await routeMessage(model,input,history,objective,false,signal);
          if (error) return await store.finish(job,{...failure(error,input.model),question:true,synthesized:true,
            modelLabel:provider.label,catalogRevision:materials.revision});
          if (!input.question) delete input.selectedTopic;
        }
      }
      const prepared=input.question?{}:references.prepare(uid,{...input,vision:provider.vision,images:materials.images},historicalRequest,
        {catalog:materials.catalog,objective,previous:previousHistory});
      lookup=()=>prepared.ref;
      if (imageWithheld) warnings.push({status:"restricted",query:"上轮上传图片",
        reason:"模型已更换，本轮未将上次上传的图片发送给新模型。如需核对，请再次上传。"});
      const confirmed = input.question ? [] : await skills(db).catch(() => {
        warnings.push({ status:"failed", query:"团队经验", reason:"未取到已确认的团队经验。" });
        return [];
      });
      let selected, reselectSkills;
      if (input.autoSearch && !input.question) {
        const entries = await store.lessons(uid).catch(() => {
          warnings.push({status:"failed", query:"个人反馈", reason:"未取到个人反馈，本轮未参考以往取舍。"});
          return [];
        });
        input.discovery = true;
        const selectionInput={...input,vision:provider.vision && !textOnly(input),images:materials.images};
        // An inferred objective is internal to the validated planning call.
        // Rerank the same loaded methods and feedback, never client-supplied IDs.
        reselectSkills=resolved=>{
          selected=selectExperience(selectionInput,materials.catalog,confirmed,entries,rootId,resolved);
          return selected.skills;
        };
        reselectSkills();
        input.lessons = selected.lessons;
      }
      problem = input.question ? "这次没能完成回答，请重试。" : "调查未完成，请稍后重试。";
      const inspect = inspector({ signal });
      let correction,key;
      const remember=allowCorrections && !!selected && !historicalRequest.requested && !historicalRequest.blocked &&
        !materials.catalogUnavailable && !materials.catalogSnapshotOnly;
      if (remember) {
        key=reviewKey(uid,input,objective);
        const action=input.continuation ? previousCorrection : key && await store.correctionFor(job,key).catch(()=>undefined);
        if (action) correction=selectCorrection({...input,vision:provider.vision},objective,action);
      }
      const reply = await investigate({
        publicOnly:!archive,
        reselectSkills,
        ...(correction?{correction:correction.action}:{}),
        ...(prepared.publicWorks ? {publicWorks:prepared.publicWorks} : {}),
        ...(prepared.guidance ? {guidance:prepared.guidance} : {}),
        ...(prepared.fromPicture ? {pictureGuidance:prepared.fromPicture} : {}),
        input:{ ...input, catalogUnavailable:!!materials.catalogUnavailable,
          catalogSnapshotOnly:!!materials.catalogSnapshotOnly,
          searchableImageIndexes:searchIndexes(input,materials,provider),
          images:provider.vision && !textOnly(input) ? materials.images : [], imageRefs:provider.vision && !textOnly(input) ? materials.imageRefs : [] },
        history, catalog:materials.catalog, skills:selected?.skills || confirmed.slice(0,5),
        tools:{ ...model, ...(prepared.publicWorks ? {plan:args=>model.plan({...args,publicWorks:prepared.publicWorks})} : {}),
          readComments:publicComments({signal,deadlineMs}),
          searchClips:({query})=>publicVideoSearch(query,signal),
          inspect:args => inspect({ ...args, requireImages:provider.vision && !textOnly(input) && args.requireImages }) }, deadlineMs,
        onProgress:({ message }) => message ? store.progress(job, message).catch(() => {}) : undefined
      });
      if (!reply || !reply.text) throw new Error();
      const displayModel=provider.id==="kimi" ? kimiName(model.modelId)
        : model.modelId===provider.model && provider.displayModel;
      const result = {
        ...reply, role:"reply", requestedModel:input.model, model:model.modelId, modelLabel:provider.label,
        ...(materials.seedImages?.length && provider.vision && !textOnly(input) ? {seedImages:materials.seedImages} : {}),
        ...(selected && !reply.question && (reply.needsSearch || reply.decision) ? {discovery:true,experience:selected.experience} : {}),
        ...(displayModel ? {displayModel} : {}),
        checks:[...warnings, ...(reply.checks || [])], catalogRevision:materials.revision
      };
      // Only public checks and permitted public work names informed the investigation. Private references
      // stay separate from the model, public sources and decision evidence.
      if (reply.question) {
        if (!input.selectedTopic) delete result.catalogRevision;
        delete result.browserTask;
        lookup=undefined;
      }
      if (!archive) delete result.browserTask;
      delete result.chatRoute;
      delete result.historyOnly;
      delete result.historyRef;
      delete result.historical;
      if (reply.decision?.ruleIds?.includes("protected") ||
          result.checks.some(c=>c.status==="restricted" && /受保护|个人隐私|未成年人保护/.test(c.reason)))
        lookup=undefined;
      const ref=lookup?.();
      if (ref) result.historyRef=ref;
      lookup=undefined;
      problem = "未能完整保存调查证据，本次没有计入新增，请稍后重试。";
      await store.finish(job,result,{remember:remember && !reply.question,key});
    } catch (error) {
      if (error?.code==="CATALOG_REVISION_MISMATCH")
        return store.finish(job,{...failure("目录已更新，为避免查错线索，请刷新页面后重新选择。",job.model),code:"catalog_changed"});
      const message = signal.aborted ? "调查超过时间上限，未获得完整结果，请稍后重试。" : problem;
      const result=failure(message, job.model);
      const ref=lookup?.();
      if (ref) result.historyRef=ref;
      await store.finish(job,result);
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  async function readThread(uid,id,before) {
    const page=await store.get(uid,id,before);
    if (archive || !page?.messages) return page;
    // Legacy reports and their existing attachments remain readable.
    return {...page,messages:page.messages.map(({browserTask,...message})=>message)};
  }

  async function dispatch(uid, event) {
    if (!allowed(uid, env)) return authError;
    const { action, threadId, requestId, before } = event;
    if (before != null && (!Number.isSafeInteger(before) || before < 0)) return invalid;
    switch (action) {
      case "capabilities": {
        let gptAvailability;
        const cap=capabilities(memberModels(uid,env,()=>{
          // memberModels runs this only for an eligible member with the
          // region gate on. Do not advertise an absent or disabled provider.
          const configured=resolveProvider("gpt",env);
          if (!configured) return false;
          const issue=regionIssue(getClientIP,countryOf);
          if (issue) gptAvailability={model:configured.model,...issue};
          return issue===null;
        }));
        if (regionGate(env) && !cap.models.includes("gpt"))
          cap.modelOptions=cap.modelOptions.filter(option=>option.id!=="gpt");
        if (gptAvailability) cap.gptAvailability=gptAvailability;
        return { ok:true, version:"expand-v1", browserFollowup:false, stationReview:false, ...cap };
      }
      case "list": return store.list(uid, before);
      case "legacyDelete": return require("./legacyHistory").deleteLegacyGroup(db,uid,event);
      case "get": return readThread(uid, threadId, before);
      case "renameThread": return store.renameThread(uid, event);
      case "deleteThread": return store.deleteThread(uid, event);
      case "attachments": return store.attachments(uid, event.runId, event.evidence === true);
      case "feedback": return store.feedback(uid, event);
      case "submit": {
        if (!archive && (event.useBrowserReport!==undefined && event.useBrowserReport!==false ||
            event.stationReview!==undefined)) return invalid;
        const input = readInput(event);
        if (!input || typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId) ||
            (threadId !== undefined && (typeof threadId !== "string" || !threadId))) return invalid;
        const provider = resolveProvider(input.model, memberModels(uid,env,()=>input.model==="gpt" && currentRegion()));
        if (event.searchUploadedImages !== undefined && typeof event.searchUploadedImages !== "boolean") return invalid;
        if (event.searchUploadedImages) {
          if (!input.images.length || !input.autoSearch || !input.web || textOnly(input)) return invalid;
          input.searchUploadedImages = true;
        }
        // V1 clients omit this hint. The server always determines the actual route.
        if (event.modelRevision !== undefined && event.modelRevision !== provider?.route)
          return { ok:false, error:"model_changed" };
        if (input.autoSearch) input.web = input.web && !!provider?.web;
        const error = unsupported(input, provider);
        if (error) return { ok:false, error };
        if (event.continueRunId !== undefined || event.sourceIndex !== undefined) {
          input.continueRunId = event.continueRunId;
          input.sourceIndex = event.sourceIndex;
        }
        if (archive && !archive.prepare(input,event)) return invalid;
        return store.submit(uid, requestId, threadId, {
          ...input, route:provider.route, modelLabel:provider.label, requestedVersion:provider.model,
          ...(regionGate(env) && input.model==="gpt" ? {gptRegionApproved:true} : {}),
          ...(provider.displayModel ? {displayModel:provider.displayModel} : {})
        });
      }
      case "execute":
        await execute(uid, threadId);
        return readThread(uid, threadId);
      default: return archive?.dispatch(store,uid,event) || invalid;
    }
  }

  // This method is not a user action. No input-controlled thread ID or results on the timer path.
  async function tick() {
    const [next] = await Promise.all([store.next(), store.resumeDeletion().catch(() => {
      console.error("expandAgent: pending history cleanup");
    })]);
    if (next) await execute(next.uid, next.id, true);
    else await store.sweepSkills();
    return { ok:true };
  }
  return { dispatch, tick };
}

async function handle(app, event = {}, env = process.env, runtime = {}, {countryOf}={}) {
  // Identity must come exclusively from the CloudBase runtime, never the caller's payload.
  if (!event || event.httpMethod || event.requestContext) return authError;
  const sdk=app.auth();
  // Snapshot the invocation's official source before the first asynchronous
  // operation. No IP is persisted or read from the member's request.
  const needsAddress=env.EXPAND_GPT_REGION_GATE==="1" && (event.action==="capabilities" ||
    event.action==="execute" || (event.action==="submit" && event.model==="gpt"));
  const clientIP=needsAddress ? callerAddress(runtime,sdk,env) : undefined;
  const auth = await sdk.getUserInfo();
  const uids = [auth?.uid, runtime.TCB_UUID, env.TCB_UUID].filter(Boolean);
  const anonymous = [auth?.isAnonymous, runtime.TCB_ISANONYMOUS_USER, env.TCB_ISANONYMOUS_USER]
    .some(flag => flag === true || flag === "true");
  if (anonymous || new Set(uids).size > 1) return authError;
  const uid = uids[0];
  const credentials={};
  for (const k of ["TENCENTCLOUD_SECRETID","TENCENTCLOUD_SECRETKEY","TENCENTCLOUD_SESSIONTOKEN"])
    credentials[k]=runtime[k] || env[k];
  if (!uid && !event.action && (runtime.TRIGGER_SRC || env.TRIGGER_SRC) === "timer" &&
      (!event.TriggerName || event.TriggerName === "resumeExpand")) {
    return service({ db:app.database(), env, credentials }).tick();
  }
  if (typeof uid !== "string" || !uid.trim()) return authError;
  return service({db:app.database(),env,credentials,countryOf,getClientIP:()=>clientIP}).dispatch(uid,event);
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
