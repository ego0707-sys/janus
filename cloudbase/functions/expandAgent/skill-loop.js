"use strict";

// Only trusted, committed investigations can vote. Nothing from a prompt,
// transcript, URL, attachment or assessment is interpolated into a skill.
const {createHmac,randomBytes}=require("node:crypto");
const {protectedMaterial,pageURL}=require("./inspect");
const {mentionedClues,methodSkill,offlineOnly}=require("./materials");

const DAY=86400000, WINDOW=90*DAY, REVIEW=DAY/4, LIMIT=24;
const stateId="skill_loop_v1";
const agent="Agent 总结";
const types={
  comments:{
    name:"从公开评论抽查同一事件的其他表达",
    actions:["comments","source"],
    when:"已找到相关作品，希望从回复中辨认同一事件的不同说法。",
    step:"从不同作品各抽查少量有上下文的公开评论。逐条区分正文和回复，标明每条摘录对应的作品。",
    stop:"没有可读的评论或只剩重复表达时停止抽查。"
  },
  visuals:{
    name:"逐张核对配图中的同款与变体",
    actions:["visuals","source"],
    when:"同一场景有多张配图，可能换过文字或画面。",
    step:"逐张比对主体位置与构图。单独复核图中文字，配文与画面分开记录，核对图片与作品的归属。",
    stop:"文字复核不一致或无法确认图文对应时，停止据此推断。"
  },
  cross:{
    name:"沿跨平台转述的明确链接回查原帖",
    actions:["cross","source"],
    when:"其他平台对同一事件的公开转述中有明确的原始作品链接。",
    step:"先核对转述正文和出处，再沿明确引用的作品链接回到原帖。比对实际发布平台、正文和发布时间。",
    stop:"只找到重复转载或没有可核对的出处时停止追查。"
  },
  exact:{
    name:"用完整原句查同款并核对原页",
    actions:["exact","source"],
    when:"已经有可公开检索且有辨识度的完整原句。",
    step:"保留原句作一次精确检索，回到作品正文核对是否完整出现，区分引用与原发。",
    stop:"已核对这一批候选后停下，不自动添加相近的题材词。"
  },
  trace:{
    name:"对照原帖正文和发布时间核实出处",
    actions:["source"],
    when:"需要确认已有材料是否来自某一独立发布的作品。",
    step:"回到原页逐字比对正文，并核对发布时间与作品标识。区分首发与后续转发。",
    stop:"只有转述或时间无法核实时，保留出处疑点。"
  }
};
const keys=Object.keys(types);
const rows=a=>Array.isArray(a)?a.filter(Boolean):[];
const text=s=>typeof s==="string"?s.trim():"";
const normal=s=>text(s).normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu,"");
const id=s=>typeof s==="string" && /^[a-f0-9]{32}$/.test(s);
const ownId=k=>"agent_loop_v1_"+k;
const slug=k=>"agent-loop-v1-"+k;
const privateRef=db=>db.collection("expand_quota").doc(stateId);
const skillRef=(db,k)=>db.collection("experience_skills").doc(ownId(k));
const own=(s,k)=>s?.origin===stateId && s.slug===slug(k) && !s.postId && !s.authorUid && s.authorName===agent;
const digest=(key,tag,value)=>createHmac("sha256",key).update(tag+"\0"+value).digest("hex").slice(0,32);

// These are individual observations, not complete procedures. Only labels
// travel between investigations. The sequence must be supported as a whole.
const parts={
  viaReply:{before:true,action:"comments",when:"公开回复里出现了不同于正文的短语。",
    step:"先在回复上下文核准短语，再沿该短语回查独立作品。",stop:"不清楚短语属于哪条回复时不追查。"},
  viaPicture:{before:true,action:"visuals",when:"已复核的图内文字提供了新的短语。",
    step:"先逐字核准图内短语，再沿这段图字回查作品。",stop:"图字复核不一致时不沿用配文。"},
  viaBody:{before:true,action:"source",when:"先前读到的正文出现可核实的独特措辞。",
    step:"沿正文原句回查另一作品，保留两处引文的对应关系。",stop:"缺少上下文时不以摘要替代。"},
  reply:{action:"comments",when:"原帖还保留了可读回复。",
    step:"在原作下抽查有上下文的回复，分开摘录正文和评论。",stop:"未读到对应回复时不推断互动。"},
  scene:{action:"comments",when:"相似之处可能在互动方式。",
    step:"对照正文和回复的呼应方式，区分同一种互动和同一个事件。",stop:"只有相似互动时不合并事件。"},
  picture:{action:"visuals",when:"同一作品可核对图字与画面。",
    step:"单独复核作品配图及图字，并核对归属，不把正文配图当作回复附图。",stop:"归属不清时不采用图字。"},
  caption:{action:"visuals",when:"相似画面可能更换了文字。",
    step:"对齐画面后逐行核对替换的字句，分开记下图字和发布配文。",stop:"只改配文时不认定画面改字。"},
  redraw:{action:"visuals",when:"同一场景可能被重绘。",
    step:"对照主体位置、动作与背景细节，分辨重绘和同题材画面。",stop:"仅题材一致时不认定重绘。"},
  layout:{action:"visuals",when:"相似素材可能重新排版。",
    step:"逐块对齐图文与版面位置，区分重新排版和简单裁切。",stop:"缺少可对齐的细节时不判为改版。"},
  same:{action:"visuals",when:"不同出处可能使用相同图片。",
    step:"对照原图细节和图字，把重复用图与独立发文分开记录。",stop:"同一张图不重复计为新图。"},
  timed:{action:"source",when:"原页标有发布时间。",
    step:"对照作品的发布时间和引用顺序，区分发布时间与读取时间。",stop:"时间不足以判断首发时保留疑点。"}
};
const labels=Object.keys(parts);
const MAX_STEPS=5;
const ordered=ids=>labels.filter(s=>rows(ids).includes(s)).slice(0,MAX_STEPS);
function recipe(k,ids) {
  const core=types[k],atoms=ordered(ids).map(id=>parts[id]);
  const items=[...atoms.filter(s=>s.before),core,...atoms.filter(s=>!s.before)];
  return {name:core.name,when:items.map(s=>s.when).join(""),steps:items.map(s=>s.step),
    actions:[...new Set(items.flatMap(s=>s.actions || [s.action]))],stop:items.map(s=>s.stop).join("")};
}

function publication(k,at,ids) {
  const {name,when,steps,stop}=recipe(k,ids);
  const markdown=[
    "---","name: "+JSON.stringify(name),"description: "+JSON.stringify(when),"---",
    "","# "+name,"","## 何时使用","",when,"","## 步骤","",
    ...[...steps,"记录可复核的原页和原文，同一作品的重复传播只计一次。"].map((s,i)=>(i+1)+". "+s),
    "","## 何时停止","",stop,"","## 如何核实","",
    "以实际读到的内容核对原页。访问受限、执行失败与已查未命中分别记录。",
    "","## 不要做","","- 不扩大授权，不把推测或搜索摘要当作原作。",""
  ].join("\n");
  return {origin:stateId,name,slug:slug(k),authorName:agent,sourceLabel:agent,description:when,markdown,
    status:"published",confirmedAtMs:at,confirmedLabel:"已通过独立案例验证"};
}

// A reserved name alone grants no capability. Rebuild and compare the entire
// normalized procedure; never forward a stored paragraph or a partial route.
function learnedGuidance(skill,allowed,intent,input) {
  const k=keys.find(k=>types[k].name===skill.name);
  if (!k) return;
  const ids=labels.filter(s=>skill.markdown.includes(parts[s].step.normalize("NFKC")));
  const validFor={exact:["exact"],trace:["trace","decision"],comments:["explore"],
    visuals:["explore","trace","decision"],cross:["explore","trace"]};
  if (!validFor[k].includes(intent) || ids.length>MAX_STEPS ||
      ids.filter(s=>parts[s].before).length>1 || ids.filter(s=>["same","caption","redraw","layout"].includes(s)).length>1)
    return false;
  const expected=methodSkill(publication(k,0,ids));
  if (skill.description!==expected.description || skill.markdown!==expected.markdown) return false;
  const {actions,when,steps,stop}=recipe(k,ids);
  if (actions.some(a=>!allowed.has(a)) || (actions.includes("visuals") && input.vision===false)) return false;
  return {actions,found:new Set(actions),description:when,markdown:steps.join(""),stop};
}

// Match the same sanitized, confirmed natural-language procedures used by the
// planner. A member's existing method takes precedence. Do not copy its text,
// republish it under our name or alter it in response to other people's votes.
function equivalent(raw,k) {
  if (raw.status!=="published" || own(raw,k)) return false;
  if (raw.slug===slug(k) || raw.name===types[k].name) return true;
  const skill=methodSkill(raw);
  if (!skill) return false;
  const probes={trace:"请帮我溯源原帖",exact:"搜索「活动海报上的完整句子」"};
  const input={text:probes[k] || "找同一事件的其他说法",web:true,autoSearch:true};
  const {methods}=require("./strategies").selectMethods(input,[],[skill],[],skill.name,()=>2);
  const actions=methods[0]?.actions || [];
  const core=types[k].actions[0];
  return actions.includes(core) && actions.every(a=>types[k].actions.includes(a)) &&
    (core!=="source" || /时间|日期/.test(skill.description+skill.markdown));
}

// Query only published procedures, outside transactions. An older method
// must not lose priority because it appears after the first page.
async function coveredMethods(db) {
  const found=new Set(),seen=new Set();
  for (let offset=0;;) {
    let query=db.collection("experience_skills").where({status:"published"})
      .orderBy("confirmedAtMs","desc").orderBy("_id","asc");
    if (offset) query=query.skip(offset);
    const {data}=await query.field({_id:true,status:true,name:true,description:true,markdown:true,slug:true}).limit(50).get();
    const before=seen.size;
    for (const raw of data) {
      if (seen.has(raw._id)) continue;
      seen.add(raw._id);
      for (const k of keys) if (raw._id!==ownId(k) && !found.has(k) && equivalent(raw,k)) found.add(k);
    }
    if (data.length<50 || seen.size===before || found.size===keys.length) return found;
    offset+=data.length;
  }
}

function address(value) {
  try {
    const u=pageURL(value);
    const host=u.hostname.replace(/^(www|m|mobile)\./,"");
    // Discard tracking and fragment variations. Collisions only reduce support.
    return {path:host+u.pathname.replace(/\/+$/,""),domain:host.split(".").slice(-2).join(".")};
  } catch { return {}; }
}

function quotes(source) {
  const [body,reply]=text(source.evidence).split(/\n?原页配图文字（待人工复查）/)[0].split("\n评论原文：");
  const comment=normal(reply).length>=3 && normal(reply)!==normal(body) &&
    (source.matchKind==="scene" || source.surface==="comment" || source.highlightKind==="comment");
  return {body:normal(body),reply:comment?normal(reply):""};
}

function picture(source,run) {
  return source.evidenceRunId===run.id && [0,1,2].includes(source.evidenceIndex) && run.evidenceParts>0 &&
    /^[a-f0-9]{64}$/.test(source.imageHash) && source.reviewStatus==="agreement" && normal(source.imageText).length>=3 &&
    ["same","variant"].includes(source.imageComparison?.relation);
}

// Tie an earlier page to the actual query and the inspected target. A plan,
// a parallel result or material remembered from a previous turn cannot do so.
function pathTo(source,run,check,checks) {
  const {reply}=run;
  const paths=rows(reply.investigation.hops).filter(h=>h.status==="hit" && h.round===check.round &&
    (h.finalUrl || h.url)===source.url);
  if (paths.length!==1 || check.round<=1) return {};
  const [path]=paths;
  const earlier=url=>{
    const origin=rows(reply.sources).find(s=>s.url===url && text(s.evidence));
    if (!origin || !address(url).path || address(url).path===address(source.url).path || protectedMaterial(origin)) return;
    if (checks.some(c=>c.stage==="inspect" && c.query===url && c.status==="hit" && c.round>=1 && c.round<check.round)) return origin;
  };
  if (path.via==="page" && path.relation==="reference") {
    const origin=earlier(path.fromUrl);
    if (origin?.kind==="repost" && address(origin.url).domain!==address(source.url).domain)
      return {origin,cross:true};
  }
  if (path.via!=="search" || !text(path.query) ||
      !checks.some(c=>c.stage==="search" && c.status==="hit" && c.query===path.query && c.round===check.round && !c.engine))
    return {};
  const trails=rows(reply.trails).filter(t=>t.round===check.round && t.query===path.query);
  if (trails.length!==1 || trails[0].fromHistory) return {};
  const [trail]=trails,phrase=normal(trail.evidence);
  if (phrase.length<4 || !normal(path.query).includes(phrase)) return {};
  const origin=earlier(trail.url);
  if (!origin || origin.verified!==true || !["original","trace"].includes(origin.kind)) return {};
  const {body,reply:comment}=quotes(origin);
  const fields={viaReply:comment,viaPicture:normal(origin.imageText),viaBody:body};
  const matched=Object.keys(fields).filter(key=>fields[key].includes(phrase));
  if (matched.length!==1 || (trail.comment && matched[0]!=="viaReply") ||
      (trail.imageHash && (matched[0]!=="viaPicture" || origin.imageHash!==trail.imageHash)) ||
      (matched[0]==="viaPicture" && !picture(origin,run))) return {};
  return {origin,via:matched[0],phrase};
}

// Prefer a single, specific path per outcome. A search hit, generated summary,
// local screenshot, "keep" or an appliedMethods label alone can never qualify.
function proof(source,run,checks) {
  const {reply}=run;
  if (source.verified!==true || !["original","trace"].includes(source.kind) || source.originUrl ||
      !text(source.reason) || !text(source.eventKey) || !address(source.url).path ||
      ["article","repost","chat","profile","tool"].includes(source.surface) ||
      ["topic_only","unknown","unrelated","repost"].includes(source.matchKind) ||
      protectedMaterial(source,source.evidence,source.imageText)) return;
  const check=checks.find(c=>c.stage==="inspect" && c.query===source.url && c.status==="hit");
  if (!check || !Number.isSafeInteger(check.round) || check.round<1) return;
  const {body,reply:comment}=quotes(source);
  if (body.length<3) return;
  const {intent}=reply.investigation;
  const visual=picture(source,run);
  const {cross,via,origin,phrase}=pathTo(source,run,check,checks);
  let k;
  if (intent==="exact") {
    const phrase=exactPhrase(checks);
    if (phrase.length<4 || !body.includes(phrase)) return;
    k="exact";
  } else if (cross) k="cross";
  else if (intent==="explore" && comment) k="comments";
  else if (visual) k="visuals";
  else if (intent==="trace" && source.kind==="trace" && text(source.publishedAt)) k="trace";
  if (!k) return;
  const steps=[];
  if (k!=="exact") {
    if (via) steps.push(via);
    if (comment && intent==="explore") {
      if (k!=="comments") steps.push("reply");
      if (source.matchKind==="scene") steps.push("scene");
    }
    if (visual) {
      if (k!=="visuals") steps.push("picture");
      const {relation,change}=source.imageComparison;
      if (relation==="same") steps.push("same");
      else if (["caption","redraw","layout"].includes(change)) steps.push(change);
    }
  }
  if (k!=="trace" && text(source.publishedAt)) steps.push("timed");
  return {k,steps:ordered(steps),...(k!=="exact" && origin ? {origin,phrase}:{})};
}

function usedMethods(reply) {
  const used=new Set(rows(reply.investigation.appliedMethods));
  return rows(reply.experience?.methods).filter(m=>used.has(m.name) && rows(m.actions).length && text(m.revision));
}

function exactPhrase(checks) {
  const search=checks.filter(c=>c.stage==="search");
  if (search.length!==1 || search[0].status!=="hit" || search[0].engine) return "";
  return normal(text(search[0].query).replace(/\bsite:\S+/gi,""));
}

function observations(run) {
  const {input,reply}=run;
  if (!input?.web || !input.autoSearch || run.offline || run.historyOnly || input.stationReview ||
      input.useBrowserReport || reply?.kind!=="reply" || reply.historyOnly || !reply.discovery ||
      !reply.needsSearch || !reply.searchUsed || reply.decision ||
      !["explore","trace","exact"].includes(reply.investigation?.intent) ||
      offlineOnly(text(input.text)) || protectedMaterial(input)) return [];
  const checks=rows(reply.checks);
  if (!checks.some(c=>c.stage==="search" && c.status==="hit") ||
      checks.some(c=>c.status==="restricted" && /受保护|个人隐私|未成年人保护/.test(c.reason))) return [];
  const feedback=rows(run.feedback).filter(f=>f.decision==="exclude" && text(f.reason));
  const methods=usedMethods(reply);
  const vote=feedback.find(f=>f.index===-1);
  const revision=vote && require("./strategies").methodVote(reply,vote)?.revision;
  const veto=revision && methods.find(m=>m.revision===revision);
  const vetoedType=veto && keys.find(k=>types[k].name===veto.name);
  const byType=new Map();
  for (const [index,source] of (reply.sources || []).entries()) {
    if (!source) continue;
    const hit=proof(source,run,checks);
    if (!hit || byType.has(hit.k)) continue;
    const disputed=feedback.some(f=>f.index===index || (hit.origin && reply.sources[f.index]===hit.origin)) ||
      (vetoedType ? vetoedType===hit.k : !!veto?.actions.includes(types[hit.k].actions[0]));
    byType.set(hit.k,{...hit,source,pass:!disputed});
  }
  if (byType.size) return [...byType.values()];

  // Count a clean null result only for an unambiguous method actually applied.
  // Pending evidence, duplicate hits, inaccessible pages and tool errors abstain.
  const pages=checks.filter(c=>c.stage==="inspect");
  if (rows(reply.sources).length || !pages.length ||
      rows(reply.highlights).length || rows(reply.commentLeads).length || rows(reply.wordingLeads).length ||
      checks.some(c=>["restricted","failed"].includes(c.status)) ||
      pages.some(c=>c.status!=="miss" || !text(c.reason) || !address(c.query).path)) return [];
  // Single-phrase lookups have an observable denominator from day one.
  // Other routes require one attributable method, never a guess by topic.
  if (reply.investigation.intent==="exact" && exactPhrase(checks).length>=4)
    return [{k:"exact",source:{url:pages[0].query},pass:false}];
  if (methods.length!==1) return [];
  const [method]=methods;
  const k=keys.find(k=>method.name===types[k].name && method.actions.includes(types[k].actions[0]));
  return k?[{k,source:{url:pages[0].query},pass:false}]:[];
}

// Use keyed, non-public overlap tests, never a public case locator. A second
// thread about the same source, catalog item, event or image is not a holdout.
function update(row,observation,run,secret,at) {
  const {source,pass}=observation;
  const token=digest(secret,"run",run.id);
  const existing=row.events.find(e=>e.token===token);
  if (existing) {
    if (existing.pass===pass) return false;
    existing.pass=pass;
    return true;
  }
  if (run.createdAtMs<=row.floor || run.createdAtMs<=at-WINDOW) return false;
  const anchors=[["thread",run.threadId],["root",run.rootId||run.id],["url",address(source.url).path],
    ["event",normal(source.eventKey)],["content",text(source.contentHash)],["image",text(source.imageHash)]];
  if (observation.k==="exact") anchors.push(["phrase",exactPhrase(rows(run.reply.checks))]);
  if (observation.origin) {
    const s=observation.origin;
    anchors.push(["url",address(s.url).path],["event",normal(s.eventKey)],["phrase",observation.phrase],
      ["image",text(s.imageHash)],["content",text(s.contentHash)]);
  }
  for (const s of rows(run.reply.sources)) if (s.kind==="seed") anchors.push(["url",address(s.url).path]);
  const ids=[...rows(run.seedIds),...rows(run.input.clueIds),...mentionedClues(text(run.input.text))];
  for (const clue of new Set(ids)) anchors.push(["clue",text(clue).toUpperCase()]);
  const marks=anchors.filter(([,v])=>v).slice(0,16).map(([tag,v])=>digest(secret,tag,v));
  if (row.events.some(e=>e.marks.some(mark=>marks.includes(mark)))) return false;
  row.events.push({token,marks,pass,steps:ordered(observation.steps),started:run.createdAtMs,observed:Math.max(at,run.reply.createdAtMs)});
  if (row.events.length>LIMIT) row.floor=Math.max(row.floor,row.events.shift().started);
  return true;
}

// Up to 31 subsets per observation. Test the whole chain against later
// investigations, including those that lack a step. Never splice individually
// popular steps from unrelated paths. Legacy events carry no optional labels.
function sharedSteps(cycle) {
  const candidates=new Map();
  for (const event of cycle) {
    if (!event.pass) continue;
    const steps=ordered(event.steps);
    for (let mask=1;mask<(1<<steps.length);mask++) {
      const subset=steps.filter((_,i)=>mask&(1<<i));
      const key=subset.join(",");
      if (!candidates.has(key)) candidates.set(key,{subset,hits:new Set()});
      candidates.get(key).hits.add(event);
    }
  }
  let best=[],support=0;
  for (const {subset,hits} of candidates.values()) {
    if (hits.size<4 || subset.length<best.length) continue;
    const frozen=[...hits][1];
    const held=cycle.slice(cycle.indexOf(frozen)+1).filter(e=>e.started>frozen.observed);
    const won=held.filter(e=>hits.has(e)).length;
    if (won<2 || won*4<held.length*3 || !hits.has(held.at(-1))) continue;
    if (subset.length>best.length || won>support) {
      best=subset;
      support=won;
    }
  }
  return best;
}

// The candidate is frozen after two independent successes. Only investigations
// started later can validate it. A negative is reversible when feedback changes.
function evaluate(row,at) {
  row.steps=[];
  const active=row.events.filter(e=>e.started>at-WINDOW);
  let start=0;
  for (let i=1;i<active.length;i++) if (!active[i].pass && !active[i-1].pass) start=i+1;
  const cycle=active.slice(start);
  const train=cycle.filter(e=>e.pass).slice(0,2);
  if (train.length<2) return start?"retired":"collecting";
  const held=cycle.slice(cycle.indexOf(train[1])+1).filter(e=>e.started>train[1].observed);
  if (!held.length) return "candidate";
  const won=held.filter(e=>e.pass).length;
  if (!held.at(-1).pass || won*4<held.length*3) return "paused";
  if (won<2) return "candidate";
  row.steps=sharedSteps(cycle);
  return "published";
}

function createSkillLoop({db,now=Date.now,read}) {
  const load=read || (ref=>require("./store").read(ref));
  async function apply(runId,covered) {
    const needsRoster=await db.runTransaction(async tx=>{
      const at=now();
      let run,observed;
      if (runId) {
        run=await load(tx.collection("expand_runs").doc(runId));
        if (run?.id!==runId || !id(run.threadId) || !run.uid || !Number.isSafeInteger(run.createdAtMs) ||
            !Number.isSafeInteger(run.reply?.createdAtMs) || run.reply.createdAtMs<run.createdAtMs ||
            run.reply.createdAtMs>at+1000) return; // the store's per-member clock is monotonic
        observed=observations(run);
        if (!observed.length) return;
        const t=await load(tx.collection("expand_threads").doc(run.threadId));
        if (t?.uid!==run.uid || t.id!==run.threadId || t.status==="deleting" || t.seq<run.seq) return;
      }
      const state=await load(privateRef(tx));
      if (!runId && (!state || at<state.reviewAfter)) return;
      if (state && (state.version!==1 || !/^[a-f0-9]{64}$/.test(state.secret))) throw Error("invalid method ledger");
      const ledger=state || {version:1,secret:randomBytes(32).toString("hex"),reviewAfter:at+REVIEW,methods:{}};
      const changed=[];
      if (runId) {
        for (const obs of observed) {
          const row=ledger.methods[obs.k] || {floor:0,events:[]};
          if (!update(row,obs,run,ledger.secret,at)) continue;
          ledger.methods[obs.k]=row;
          changed.push(obs.k);
        }
        if (!changed.length) return;
      } else {
        ledger.reviewAfter=at+REVIEW;
        for (const k of keys) if (ledger.methods[k]) changed.push(k);
      }
      const writes=[];
      for (const k of changed) {
        const row=ledger.methods[k];
        row.events=row.events.filter(e=>e.started>at-WINDOW);
        const previous=row.stage,before=ordered(row.steps).join(",");
        row.stage=evaluate(row,at);
        const changedPath=before!==row.steps.join(",");
        if (row.stage==="published" && (previous!=="published" || !runId || changedPath)) {
          // Re-read the run and its feedback after acquiring the roster.
          if (!covered) return true;
          if (covered.has(k)) {
            row.stage="covered";
            row.floor=at;
            row.events=[];
            row.steps=[];
          }
        }
        if (previous===row.stage && runId && !changedPath) continue;
        if (previous!=="published" && row.stage!=="published" && runId) continue;
        const ref=skillRef(tx,k);
        const saved=await load(ref);
        if (saved && !own(saved,k)) throw Error("reserved method identity conflict");
        if (row.stage==="published") {
          // A manual withdrawal is never silently undone by the timer.
          if (saved?.status!=="published" && (previous==="published" ||
              (saved && !(saved.status==="retired" && saved.retiredBy===stateId)))) {
            row.stage="retired";
            row.floor=at;
            row.events=[];
            row.steps=[];
          } else if (saved?.status!=="published" || changedPath) {
            const publishedAt=saved?.status==="published"?saved.confirmedAtMs:at;
            writes.push(()=>ref.set(publication(k,publishedAt,row.steps)));
          }
        } else if (saved?.status==="published") writes.push(()=>ref.update({status:"retired",retiredBy:stateId}));
      }
      for (const write of writes) await write();
      await privateRef(tx).set(ledger);
    });
    if (needsRoster===true) return apply(runId,await coveredMethods(db));
  }
  return {
    observe:runId=>id(runId)?apply(runId):Promise.resolve(),
    sweep:()=>apply()
  };
}

module.exports={createSkillLoop,learnedGuidance};
