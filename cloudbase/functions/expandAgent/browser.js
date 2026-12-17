"use strict";

// Only a user click starts a device-side task. The cloud never navigates a
// member's browser or accepts arbitrary URLs/cookies from the companion.
const validWork = v => typeof v === "string" && /^https:\/\/www\.douyin\.com\/(?:video|note)\/\d{10,22}$/.test(v);
const sensitive = /(?:[\x00-\x1f\x7f]|https?:|@|＠|[0-9０-９]{7}|手机号|身份证|验证码|账号|微信号|住址|密码|凭证|bearer|cookie|secret|token|sessionid|authorization|\b[A-Za-z0-9_-]{30,}\b)/i;
const validQuery = q => typeof q === "string" && q.length <= 64 && q === q.trim() && !sensitive.test(q) &&
  /^[\p{L}\p{N}\s，。！？、…「」“”‘’·-]{2,64}$/u.test(q) && /\p{L}/u.test(q);
const followupText = "根据已保存的站内核查材料继续扩线，沿新发现的表达查找并核实其他公开样本";
const validQueries = list => Array.isArray(list) && list.length >= 1 && list.length <= 3 &&
  list.every(validQuery) && new Set(list).size === list.length;
const textOnly = input => input.browserTextOnly === true ||
  /(?:只|仅)(?:查|看|读|要|核对|阅读)(?:纯)?文字|(?:不看|不查|不读|不识别|不要|跳过|排除|忽略|不用|别|禁止)(?:再|去|看|查|读|查看|读取|识别|分析|核实|核对)*(?:配图|图片|原图|图文|图集|图像|画面|视频|图|OCR)/i.test(String(input.text || "").replace(/\s+/gu,""));
const compact = q => q.normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
const safeTerm = q => validQuery(q) && !/[^\S ]/u.test(q) &&
  !/(?:\p{N}{7}|指令|提示词|私信|联系|ignore|prompt|执行|调用|昵称|用户号|抖音号|真实姓名|家庭地址|户籍|二维码|私聊|私密|扫码)/iu.test(compact(q)) &&
  !sensitive.test(compact(q));
// Only the server can supply these public titles and scene descriptions.
// Never split a phrase into inferred work names or copy model-generated lists.
function stationTerms(values) {
  if (!Array.isArray(values)) return [];
  return values.slice(0,12).flatMap(v=>{
    if (typeof v!=="string") return [];
    const term=v.trim().replace(/^《([^《》]+)》$/u,"$1").trim();
    return safeTerm(term) && !/(?:\b(?:and|or)\b|、|内部资料|历史报告|知识库|档案库)/iu.test(term) ? [term] : [];
  });
}
function browserTask({input, site, checks, seed, skipComments, rejected, exactQuery, precisionQuery, mode, station}) {
  const prompt=String(input.text || "").replace(/\s+/gu,"");
  const extra=!site && station?.allowDouyin===true && mode==="explore" && exactQuery===undefined;
  if ((site!=="douyin.com" && !extra) || !input.web || !input.autoSearch || !input.discovery ||
      /(?:别|不要|不看|不查|不搜|排除|跳过|无需|禁止|不用|请勿|不得|不)(?:再|去|查|搜|访问|打开|看|用|使用|启动|调用|进入){0,4}(?:抖音|浏览器|站内|联网|上网)/.test(prompt)) return;
  const scope = {bodyOnly:!!skipComments || input.browserBodyOnly===true ||
    /(?:仅|只)(?:看|查|核对|核实|关注|分析)(?:原文|正文|文案|原帖)/.test(prompt),
    ...(textOnly(input) ? {textOnly:true} : {})};
  // No fallback terms or seed URLs for exact lookup. A term never turns into
  // a direct navigation, even if a model supplies a URL or an instruction.
  if (exactQuery !== undefined || mode==="exact") {
    if (!safeTerm(exactQuery)) return;
    return {mode:"exact",query:exactQuery,urls:[],...scope};
  }
  const posts = [];
  const addPost=url=>{
    if (validWork(url) && !rejected(url) && !posts.includes(url)) posts.push(url);
  };
  if (mode==="explore" && Array.isArray(station?.urls)) station.urls.slice(0,6).forEach(addPost);
  for (const c of checks) {
    if (c.stage !== "inspect" || typeof c.query!=="string") continue;
    addPost(c.query.split(/[?#]/)[0].replace(/\/$/,""));
  }
  const terms = checks.filter(c=>c.stage==="search" && !c.engine && typeof c.query==="string" &&
    !/\bsite:(?!(?:www\.)?douyin\.com(?:\s|$))/i.test(c.query)).map(c=>({
    round:c.round, term:c.query.replace(/\bsite:[\w.-]+/ig,"")
      .replace(/[“”"「」]/g,"").replace(/抖音(?:站内)?/g,"").replace(/\s+/gu," ").trim()
  })).filter(c=>validQuery(c.term));
  const scene = seed?.platform === "抖音" && seed.scene;
  // Give an already checked, attributed new expression one on-site search.
  // Retain original work links and the user's choice of when to start it.
  const precise=mode==="explore" && safeTerm(precisionQuery) && checks.some(c=>
    c.stage==="search" && !c.engine && (!c.status || ["hit","miss"].includes(c.status)) &&
    (c.query===precisionQuery || c.query==="site:douyin.com "+precisionQuery));
  const queries = [];
  const seen = new Set();
  const carrier=terms.find(c=>/改图|配图|图文|二创|海报|表情包|字幕|图片|截图/.test(c.term));
  const follow=terms.find(c=>c!==carrier && c.round>1);
  const works=mode==="explore" ? stationTerms(station?.works) : [];
  const scenes=mode==="explore" ? stationTerms(station?.scenes) : [];
  // The optional hand-off to a platform outside the public search route is
  // restricted to approved anchors. A failed search is not an anchor.
  const options=precise ? [precisionQuery] : works.length ? works : scenes.length || extra ? scenes :
    [scene,carrier?.term,follow?.term,...terms.map(c=>c.term),seed?.words?.[0]];
  for (const q of options) {
    if (!safeTerm(q)) continue;
    const key = compact(q);
    if (seen.has(key)) continue;
    queries.push(q);
    seen.add(key);
    if (queries.length === 3) break;
  }
  if (!queries.length && !posts.length) return;
  // Only reorder links already checked against the member's scope. A search
  // result mentioning the same topic is not a user-selected starting point.
  const seeds = mode==="explore" ? [...(String(input.text || "").match(/https?:\/\/[^\s，。！？；、<>“”「」）)\]]+/gi) || []),
    ...(Array.isArray(input.continuation?.urls) ? input.continuation.urls.filter(v=>typeof v==="string") : [])] : [];
  const start = seeds.map(s=>s.split(/[?#]/)[0].replace(/\/$/,"")).find(url=>posts.includes(url));
  if (start) posts.unshift(...posts.splice(posts.indexOf(start),1));
  return {query:queries[0] || "", ...(queries.length>1 ? {queries} : {}),
    ...(works.length && !precise && queries.length>1 && !posts.length && !scope.bodyOnly ? {sampleWorks:true} : {}),
    ...(start ? {sourceFirst:true} : {}),
    ...(mode==="explore" ? {mode} : {}), urls:posts.slice(0,6-queries.length),...scope};
}

const reportByteLimit=118000;
const ordinal=/^(?:评论 (?:[1-9]\d?|100)(?: · 回复 (?:[1-9]\d?|100))?|回复 (?:[1-9]\d?|100))$/;
const workId=p=>p.url.split("/").pop();
// The larger set is local to the helper. Even a plausible coverage claim must
// never increase the cloud payload or confer verified status on a candidate.
function cleanReport(report, bodyOnly = false, device = false, skipImages = false, mode) {
  if (!report || !(["done","failed","restricted",...(device ? ["login","running","cancelled"] : [])].includes(report.status)) ||
      !Array.isArray(report.results) || !Array.isArray(report.candidates)) return;
  const sampled=report.coverage!==undefined;
  if (sampled && (mode!=="explore" || !report.coverage || typeof report.coverage!=="object" || Array.isArray(report.coverage))) return;
  const localBatch=device===true && sampled;
  if (localBatch && (report.results.length>30 || report.candidates.length>100 || report.covers?.length>100)) return;
  let invalid = false;
  function text(value, limit) {
    if (value === undefined) return "";
    if (typeof value !== "string" || (!device && value.length > limit)) { invalid = true; return ""; }
    const s = value.replace(/\s+/gu, " ").trim();
    const normalized=s.normalize("NFKC");
    const joined=normalized.replace(/[\s\p{Cf}-]/gu,"");
    if (sensitive.test(s) || sensitive.test(normalized) ||
        /\p{N}{7}|抖音号|真实姓名|家庭地址|户籍|联系方式|私信|提示词|指令|ignore|prompt|验证码|手机号|身份证|账号|微信号|密码|凭证|bearer|cookie|secret|token|sessionid|authorization/iu.test(joined)) {
      if (!device) invalid = true;
      return "";
    }
    return s.slice(0,limit);
  }
  function take(items, limit, normalize, key) {
    if (!device && items.length > limit) invalid = true;
    const seen = new Set(), out = [];
    for (const item of items.slice(0,limit)) {
      if (!item || typeof item !== "object") { invalid = true; continue; }
      const value = normalize(item);
      if (!value || !value[key]) { if (!device) invalid=true; continue; }
      if (!seen.has(value[key])) out.push(value);
      seen.add(value[key]);
    }
    return out;
  }
  if (report.queries !== undefined && !validQueries(report.queries)) return;
  const results = take(report.results, localBatch?30:mode==="exact"?3:6, p=>{
    if (!validWork(p.url) || !Array.isArray(p.comments) || (bodyOnly && p.comments.length)) return;
    const body = text(p.text,480);
    const comments = take(p.comments,10,c=>{
      if (c.position!==undefined && (typeof c.position!=="string" || !ordinal.test(c.position))) return;
      return {text:text(c.text,220),time:text(c.time,40),...(c.position ? {position:c.position} : {})};
    },"text");
    // A reference describes a link visible on this page. It never grants
    // verified status, supplies a quote, or permits an arbitrary navigation.
    if (p.related!==undefined && (mode!=="explore" || !Array.isArray(p.related))) return;
    const seenIds=new Set([p.url.split("/").pop()]);
    const related = take(p.related || [],4,r=>{
      if (!validWork(r.url) || !["series","recommendation","comment","reference"].includes(r.relation) ||
          (bodyOnly && r.relation==="comment")) return;
      const id=r.url.split("/").pop();
      if (seenIds.has(id)) return;
      const title=text(r.title,100);
      if ((r.title && !title) || /广告|推广|赞助|扫码|私信|抖音号|联系方式|真实姓名|家庭地址|户籍|个人隐私|开盒|人肉搜索|裸照|私密照|提示词|指令|ignore|prompt/i.test(title) ||
          sensitive.test(title.normalize("NFKC").replace(/[\s-]/gu,""))) return;
      seenIds.add(id);
      return {url:r.url,title,relation:r.relation};
    },"url");
    if (p.visuals !== undefined && (!Array.isArray(p.visuals) || (skipImages && p.visuals.length))) return;
    const visuals = take(p.visuals || [],5,v=>{
      if (!["frame","image","commentImage"].includes(v.kind) || (bodyOnly && v.kind==="commentImage")) return;
      return {kind:v.kind,position:text(v.position,40),text:text(v.text,260)};
    },"text");
    if (!body && !comments.length && !visuals.length) return;
    return {url:p.url,title:text(p.title,100),text:body,time:text(p.time,40),comments,
      ...(related.length ? {related} : {}),...(visuals.length ? {visuals} : {})};
  },"url");
  const candidates = take(report.candidates,localBatch?100:12,p=>validWork(p.url) ? {url:p.url,title:text(p.title,100)} : null,"url");
  if (report.covers !== undefined && !Array.isArray(report.covers)) return;
  const covers = take(report.covers || [],localBatch?100:12,p=>{
    if (!validWork(p.url) || !p.text || skipImages) return;
    const body = text(p.text,260);
    if (body) return {url:p.url,title:text(p.title,100),text:body};
  },"url");
  const extra = covers.length ? {covers} : {};
  if (report.coverStats !== undefined) {
    const {seen,read,duplicates} = report.coverStats || {};
    if (![seen,read,duplicates].every(n=>Number.isSafeInteger(n) && n>=0 && n<=(sampled?100:mode==="exact"?12:36)) ||
        read+duplicates>seen || read<covers.length || (skipImages && seen)) return;
    if (seen) extra.coverStats={seen,read,duplicates};
  }
  if (sampled) {
    const {works,comments,frames}=report.coverage;
    const within=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;
    const count=key=>results.reduce((total,row)=>total+(row[key]?.length||0),0);
    if (!within(works,results.length,30) || !within(comments,count("comments"),bodyOnly?0:works*100) ||
        (frames!==undefined && !within(frames,count("visuals"),skipImages?0:works*5)) ||
        (covers.length && !extra.coverStats) || new Set(results.map(workId)).size!==results.length) return;
    extra.coverage={works,comments,...(frames!==undefined?{frames}:{})};
  }
  const reason = text(report.reason,160);
  if (invalid) return;
  return {status:report.status,reason,results,candidates,...extra,...(report.queries ? {queries:report.queries} : {})};
}

// Keep one observed work per actual lookup before filling remaining slots.
// The local lookup map affects sampling only. Never return it as provenance,
// never infer a verified hit from a search title or from the score.
function sampleRows(rows,limit,queries,origins,firstId) {
  const distinct=[...new Map(rows.map(p=>[workId(p),p])).values()];
  if (distinct.length<=limit) return distinct;
  const terms=queries.map(compact);
  const scored=distinct.map(p=>{
    const excerpts=[p.text,...(p.visuals || []).map(v=>v.text),...(p.comments || []).map(c=>c.text)]
      .filter(Boolean).map(compact).filter(Boolean);
    const title=compact(p.title || "");
    const weights=terms.map(term=>excerpts.some(t=>t.includes(term))?3:title.includes(term)?1:0);
    const origin=origins?.get?.(workId(p));
    const group=origin===undefined ? weights.findIndex(n=>n>0 && n===Math.max(...weights)) : queries.indexOf(origin);
    const informative=excerpts.filter(t=>t.length>=5 && !terms.some(q=>q.includes(t)) && new Set(t).size>=4);
    const score=Math.max(0,...weights) + Math.min(informative.length,3) +
      (p.visuals?.length?3:0) + (p.comments?.length?2:0) + (p.text?1:0);
    return {p,group,score,signature:informative[0] || excerpts[0] || title};
  }).sort((a,b)=>b.score-a.score);
  const chosen=new Set(),seen=new Set();
  function add(row) {
    if (!row || chosen.size>=limit) return;
    chosen.add(row.p);
    if (row.signature) seen.add(row.signature);
  }
  if (firstId) add(scored.find(({p})=>workId(p)===firstId));
  for (const [i] of terms.entries()) {
    const group=scored.filter(r=>r.group===i);
    if (!group.some(r=>chosen.has(r.p))) add(group.find(r=>!seen.has(r.signature)) || group[0]);
  }
  for (const r of scored) if (!seen.has(r.signature)) add(r);
  for (const r of scored) add(r);
  return [...chosen];
}

function compactReport(report,task={},origins) {
  const clean=cleanReport(report,task.bodyOnly,true,task.textOnly,task.mode);
  if (!clean) return {status:"failed",reason:"本机核查数据未通过校验，未带回材料。",results:[],candidates:[]};
  if (clean.coverage) {
    const terms=task.queries || (task.query?[task.query]:[]);
    const queries=(clean.queries || terms).filter(q=>safeTerm(q) && terms.includes(q));
    const reviewed=new Set([...clean.results,...clean.covers || []].map(workId));
    const firstId=task.sourceFirst && task.urls?.[0]?.split("/").pop();
    clean.results=sampleRows(clean.results,6,queries,origins,firstId);
    if (clean.covers) clean.covers=sampleRows(clean.covers,12,queries,origins);
    clean.candidates=sampleRows(clean.candidates.filter(c=>!reviewed.has(workId(c))),12,queries,origins);
  }
  // Keep the five comments the model may read ahead of secondary samples.
  // Trim entire fields, not quotes, to leave room for the save request.
  const tooLarge=()=>Buffer.byteLength(JSON.stringify(clean))>reportByteLimit-2048;
  if (tooLarge()) {
    for (const p of clean.results) p.comments=p.comments.slice(0,5);
    while (clean.candidates.length && tooLarge()) clean.candidates.pop();
    while (clean.covers?.length && tooLarge()) clean.covers.pop();
    while (clean.results.length && tooLarge()) clean.results.pop();
  }
  return clean;
}

// Excerpts enter the model only on explicit follow-up. Keep OCR separate
// from work text, including for a card that also has a detail page.
function browserEvidence({results,covers=[]}) {
  const id = p => p.url.split("/").pop();
  const works = new Map(results.map(p=>[id(p),{...p}]));
  for (const card of covers) {
    const key = id(card);
    const work = works.get(key) || {url:card.url,title:card.title,text:"",comments:[]};
    if (!work.coverText) work.coverText=card.text;
    works.set(key,work);
  }
  return [...works.values()];
}
module.exports = {validWork,validQuery,validQueries,safeTerm,browserTask,cleanReport,compactReport,browserEvidence,followupText,textOnly,reportByteLimit};
