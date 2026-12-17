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

// Both ends apply the same limits. The client can never set verified, model
// output, counts or history identity. Keep search cards apart from post excerpts.
function cleanReport(report, bodyOnly = false, device = false, skipImages = false, mode) {
  if (!report || !(["done","failed","restricted",...(device ? ["login"] : [])].includes(report.status)) ||
      !Array.isArray(report.results) || !Array.isArray(report.candidates)) return;
  let invalid = false;
  function text(value, limit) {
    if (value === undefined) return "";
    if (typeof value !== "string" || (!device && value.length > limit)) { invalid = true; return ""; }
    const s = value.replace(/\s+/gu, " ").trim();
    if (sensitive.test(s)) { if (!device) invalid = true; return ""; }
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
  const results = take(report.results, 6, p=>{
    if (!validWork(p.url) || !Array.isArray(p.comments) || (bodyOnly && p.comments.length)) return;
    const body = text(p.text,480);
    const comments = take(p.comments,10,c=>{
      if (c.position!==undefined && (typeof c.position!=="string" ||
          !/^(?:评论 (?:[1-9]|10)(?: · 回复 (?:[1-9]|10))?|回复 (?:[1-9]|10))$/.test(c.position))) return;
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
  const candidates = take(report.candidates,12,p=>validWork(p.url) ? {url:p.url,title:text(p.title,100)} : null,"url");
  if (report.covers !== undefined && !Array.isArray(report.covers)) return;
  const covers = take(report.covers || [],12,p=>{
    if (!validWork(p.url) || !p.text || skipImages) return;
    const body = text(p.text,260);
    if (body) return {url:p.url,title:text(p.title,100),text:body};
  },"url");
  const extra = covers.length ? {covers} : {};
  if (report.coverStats !== undefined) {
    const {seen,read,duplicates} = report.coverStats || {};
    if (![seen,read,duplicates].every(n=>Number.isSafeInteger(n) && n>=0 && n<=36) ||
        read+duplicates>seen || read<covers.length || (skipImages && seen)) return;
    if (seen) extra.coverStats={seen,read,duplicates};
  }
  const reason = text(report.reason,160);
  if (invalid) return;
  return {status:report.status,reason,results,candidates,...extra,...(report.queries ? {queries:report.queries} : {})};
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
module.exports = {validWork,validQuery,validQueries,safeTerm,browserTask,cleanReport,browserEvidence,followupText,textOnly};
