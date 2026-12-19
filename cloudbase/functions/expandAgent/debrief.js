"use strict";

const {createHash}=require("node:crypto");
const {offlineOnly,mentionedClues}=require("./materials");
const {skipComments,scopeOf,canInferExplore}=require("./planning");
const {textOnly}=require("./browser");
const {protectedMaterial}=require("./inspect");

// A correction is a choice among directions already permitted for this task.
// Never interpolate a previous query, source, assessment or feedback text.
const directions={
  work:"先用本轮材料里的作品名、场景或动作定位具体发布页，再核对原文。",
  interaction:"优先定位有公开讨论的具体作品，逐条核对同页留言及其归属。",
  visual:"优先查同场景的其他配图或改绘，回原页核对画面与配字。",
  report:"在允许范围内优先查可读的公开报道，从明确引用找原作。遇到限制就停止，转述只作线索。",
  expression:"保留本轮主题和关键特征，优先查不同表达或独立发布的变体，排除同源转载。"
};
const actionOf=action=>typeof action==="string" && Object.hasOwn(directions,action) ?
  {action,reason:directions[action]} : undefined;
const rows=value=>Array.isArray(value)?value.filter(Boolean):[];
const optedOut=text=>/(?:不使用|不参考|不要|不用|禁止|跳过|不看|忽略|排除|无需|不采用|别用|不沿用|忘掉).{0,10}(?:复盘|纠偏|经验|反馈|技能|历史|前[一上]?[次轮]|上[一回]?[轮次]|先前|之前|以前|过去|旧记录|skills?)|(?:独立|全新|重新开始|从零|从头)(?:地|进行|开始|做)?(?:测试|评测|检索|调查|核查|查找)|盲测|换个?话题|另一个话题|新话题|新线索/iu.test(text);

function eligible(input) {
  return input.autoSearch===true && input.web===true && !input.catalogUnavailable && !input.catalogSnapshotOnly &&
    !input.stationReview && !input.useBrowserReport && !offlineOnly(input.text || "") &&
    !protectedMaterial(input.text,input.continuation?.seedText);
}

// Cross-thread recall needs an exact member, model route, task and seed.
// Avoid matching two unrelated attachments or generic follow-up questions.
function reviewKey(uid,input,objective) {
  if (!uid || !eligible(input) || objective.decision || objective.intent!=="explore" ||
      input.continuation || input.images?.length || optedOut(input.text)) return;
  const ids=[...new Set([...rows(input.clueIds),...mentionedClues(input.text)])].sort();
  const question=input.text.normalize("NFKC").replace(/\s+/gu," ").trim();
  const distinctive=question.replace(/其他|这些|同类|类似|帮我|还有|查找|哪些|说法|调查|样本|继续|再查|再找|看看|一下|找找|公开|搜搜|话术|评论|回复|表达|内容|同款|[^\p{L}\p{N}]/gu,"");
  if (!ids.length && (question.length<10 || distinctive.length<4)) return;
  const scope=ids.length ? ["clues",ids,skipComments(input),textOnly(input),
    /评论|回复|互动|跟帖|留言/.test(question),/图片|改图|配图|图文|配字|画面/.test(question)] : ["question",question];
  if (ids.length && input.catalogRevision) scope.push(input.catalogRevision);
  return createHash("sha256").update(JSON.stringify(["debrief-v1",uid,input.model,input.route,input.requestedVersion,scope])).digest("hex");
}

function permitted(input,action) {
  if (action==="interaction" && (skipComments(input) || skipComments({text:input.continuation?.seedText || ""}) ||
      /(?:禁止|请勿|不要|无需|不许|跳过).{0,6}(?:评论|留言|回复|跟帖)/u.test(input.text))) return;
  if (action==="visual" && (textOnly(input) || input.vision===false)) return;
  if (action==="report") {
    const scope=scopeOf(input);
    if (!scope.allowCross || !scope.reports || !scope.reposts) return;
  }
  return actionOf(action);
}

function selectCorrection(input,objective,action) {
  if (!eligible(input) || objective.decision || optedOut(input.text) || optedOut(input.continuation?.seedText || "") ||
      (objective.intent!=="explore" && !(input.continuation && canInferExplore(input,objective)))) return;
  return permitted(input,action);
}

// Do not replace grounded follow-ups, exact searches or dedicated schedules.
// Returning the moved task lets the caller distinguish advice from execution.
function prioritize(queries,action,targetOf) {
  if (!actionOf(action) || queries.length<2 || queries[0].url) return;
  const index=queries.findIndex(t=>!t.url && !t.engine && !t.precision && targetOf(t)===action);
  if (index<=0 || queries.slice(0,index).some(t=>t.url || t.precision)) return;
  const [task]=queries.splice(index,1);
  queries.unshift(task);
  return task;
}

const explanations={
  no_candidates:"本轮未取得可继续核查的公开链接。",
  restricted:"访问受限，未能取得足够的公开证据。",
  failed:"检索或核查未完成，无法据此判断是否有新样本。",
  missing_evidence:"已取得候选，但还缺少能核实独立样本的证据。",
  known:"核对到的样本与已有记录或同源内容重复。",
  repost:"目前只核对到转述或转载，尚未证实原作。",
  confirmed:"已核实原作或独立样本。",
  topic:"发现可单独跟进的选题，尚未核实为新增样本。",
  rejected:"已按你的反馈排除本轮结果，原始核查记录仍保留。"
};

// Only classify recorded actions and outcomes. Search hits can be dictionary
// lookups; they do not by themselves prove either a candidate or an original.
function reviewRun(reply,input,{candidates=0,emptySearches=0,commentTask=false,requireImages=false,correction,applied=false}={}) {
  if (!eligible(input) || !reply.needsSearch || !reply.discovery || reply.decision || reply.historyOnly ||
      !["explore","exact","trace"].includes(reply.investigation?.intent)) return;
  const checks=rows(reply.checks).filter(c=>["search","inspect","comments","assess"].includes(c.stage));
  if (!checks.length || checks.some(c=>c.status==="restricted" && /受保护|个人隐私|未成年人保护/.test(c.reason))) return;
  const pages=checks.filter(c=>c.stage==="inspect" && /^https?:\/\//i.test(c.query));
  const hits=new Set(pages.filter(c=>c.status==="hit").map(c=>c.query));
  const sources=rows(reply.sources);
  const tally=kind=>sources.filter(s=>s.kind===kind).length;
  const confirmed=sources.filter(s=>s.verified===true && ["original","trace"].includes(s.kind) &&
    hits.has(s.url) && s.evidence && !s.originUrl).length;
  const counts={
    searches:reply.stats?.searches || 0,emptySearches,candidates,pages:new Set(pages.map(p=>p.query)).size,
    restricted:checks.filter(c=>c.status==="restricted").length,failed:checks.filter(c=>c.status==="failed").length,
    missing:new Set(pages.filter(p=>p.status==="miss").map(p=>p.query)).size,
    known:tally("duplicate"),reposts:tally("repost"),pending:tally("pending"),confirmed
  };
  const blocked=checks.find(c=>c.stage!=="search" && c.status==="restricted");
  const interrupted=checks.find(c=>c.stage!=="search" && c.status==="failed");
  // One inaccessible article does not explain the outcome of independent,
  // readable works. Keep comments/evaluation failures on the same work
  // explicit, since a readable page alone is insufficient in that case.
  const incomplete=new Set(checks.filter(c=>["failed","restricted"].includes(c.status)).map(c=>c.query));
  const independentMiss=pages.some(p=>p.status==="miss" && !incomplete.has(p.query));
  const partial=independentMiss && (counts.restricted || counts.failed) &&
    !checks.some(c=>c.stage==="assess" && incomplete.has(c.query));
  const outcome=confirmed?"confirmed":tally("topic")?"topic":
    partial?"missing_evidence":
    blocked || (!counts.pages && counts.restricted)?"restricted":
    interrupted || (!counts.pages && counts.failed)?"failed":
    counts.pending?"missing_evidence":counts.reposts?"repost":counts.known?"known":
    counts.pages || candidates?"missing_evidence":"no_candidates";
  const stage={comments:"评论核查",inspect:"原页核查",assess:"证据评估"};
  const conclusion=outcome==="restricted" ? (stage[blocked?.stage] || "公开检索")+"受限，尚未取得足够的证据。" :
    outcome==="failed" ? (stage[interrupted?.stage] || "公开检索")+"未完成，无法据此判断是否有新样本。" :
    outcome==="missing_evidence" && commentTask ?
    "尚未同时核实作品内容和同一作品下的相关留言原话。" :
    outcome==="missing_evidence" && requireImages ? "尚未核实原页画面及对应的图文证据。" : explanations[outcome];
  const detail=[emptySearches && emptySearches+" 次检索未返回候选",counts.missing && counts.missing+" 个原页未命中",
    counts.restricted && counts.restricted+" 项受限",counts.failed && counts.failed+" 项执行失败"].filter(Boolean);
  const summary=outcome==="missing_evidence" && (partial || emptySearches) ? detail.join("，")+"。"+conclusion : conclusion;
  const action=outcome==="confirmed" || outcome==="topic" ? undefined :
    outcome==="restricted" ? "report" : outcome==="known" ? "expression" :
    outcome==="no_candidates" && rows(reply.trails).some(t=>t.target==="work") ? "expression" :
    outcome==="missing_evidence" && commentTask ? "interaction" :
    outcome==="missing_evidence" && requireImages ? "visual" : "work";
  const next=action && reply.investigation.intent==="explore" && (permitted(input,action) || actionOf("work"));
  const reuse=actionOf(correction);
  return {outcome,summary,counts,...(next?{next}:{}),...(reuse?{reused:true}:{}),...(applied && reuse?{applied:reuse}:{})};
}

// Recompute only the disposition, without changing the recorded facts.
function withFeedback(reply,feedback) {
  const review=reply?.debrief;
  if (!review) return;
  const excluded=new Set(rows(feedback).filter(f=>f.decision==="exclude" && f.reason?.trim()).map(f=>f.index));
  const confirmed=rows(reply.sources).map((s,i)=>s.verified && ["original","trace"].includes(s.kind)?i:-1).filter(i=>i>=0);
  if (!excluded.has(-1) && !(confirmed.length && confirmed.every(i=>excluded.has(i)))) return review;
  const {next,...facts}=review;
  return {...facts,outcome:"rejected",summary:explanations.rejected,
    ...(reply.investigation?.intent==="explore"?{next:actionOf("expression")}:{})};
}

module.exports={reviewKey,selectCorrection,prioritize,reviewRun,withFeedback,actionOf};
