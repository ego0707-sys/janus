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
  /(?:只|仅)(?:查|看|读|要|核对|阅读)(?:纯)?文字|(?:不看|不查|不要|跳过|排除|忽略|不用|别|禁止)(?:再|去|看|查|读|查看|读取|识别|分析|核实|核对)*(?:配图|图片|原图|图文|图集|图像|画面|视频|图|OCR)/i.test(String(input.text || "").replace(/\s+/gu,""));
function browserTask({input, site, checks, seed, skipComments, rejected}) {
  if (site !== "douyin.com" || !input.web || !input.autoSearch || !input.discovery ||
      /(?:别|不要|不看|不查|不搜|排除|跳过|无需|禁止|不用)(?:去|查|搜|访问|打开|看|用)?(?:抖音|浏览器|站内)/.test(input.text)) return;
  const posts = [];
  for (const c of checks) {
    if (c.stage !== "inspect") continue;
    const url = c.query.split(/[?#]/)[0].replace(/\/$/,"");
    if (validWork(url) && !rejected(url) && !posts.includes(url)) posts.push(url);
  }
  const terms = checks.filter(c=>c.stage === "search").map(c=>({
    round:c.round, term:c.query.replace(/\bsite:[\w.-]+/ig,"")
      .replace(/[“”"「」]/g,"").replace(/抖音(?:站内)?/g,"").replace(/\s+/gu," ").trim()
  })).filter(c=>validQuery(c.term));
  const scene = seed?.platform === "抖音" && seed.scene;
  // Looking for variants: anchor the search to the scene, not the exact old caption.
  const queries = [];
  const seen = new Set();
  const carrier=terms.find(c=>/改图|配图|图文|二创|海报|表情包|字幕|图片|截图/.test(c.term));
  const follow=terms.find(c=>c!==carrier && c.round>1);
  for (const q of [scene,carrier?.term,follow?.term,...terms.map(c=>c.term),seed?.words?.[0]]) {
    if (!validQuery(q) || /(?:指令|提示词|私信|联系|ignore|prompt|执行|调用)/i.test(q)) continue;
    const key = q.normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
    if (seen.has(key)) continue;
    queries.push(q);
    seen.add(key);
    if (queries.length === 3) break;
  }
  if (!queries.length && !posts.length) return;
  return {query:queries[0] || "", ...(queries.length>1 ? {queries} : {}), ...(textOnly(input) ? {textOnly:true} : {}),
    urls:posts.slice(0,6-queries.length), bodyOnly:!!skipComments ||
    /(?:仅|只)(?:看|查|核对|核实|关注|分析)(?:原文|正文|文案|原帖)/.test(input.text)};
}

// Both ends apply the same limits. The client can never set verified, model
// output, counts or history identity. Keep search cards apart from post excerpts.
function cleanReport(report, bodyOnly = false, device = false, skipImages = false) {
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
    const comments = take(p.comments,10,c=>({text:text(c.text,220),time:text(c.time,40)}),"text");
    if (p.visuals !== undefined && (!Array.isArray(p.visuals) || (skipImages && p.visuals.length))) return;
    const visuals = take(p.visuals || [],5,v=>{
      if (!["frame","image","commentImage"].includes(v.kind) || (bodyOnly && v.kind==="commentImage")) return;
      return {kind:v.kind,position:text(v.position,40),text:text(v.text,260)};
    },"text");
    if (!body && !comments.length && !visuals.length) return;
    return {url:p.url,title:text(p.title,100),text:body,time:text(p.time,40),comments,...(visuals.length ? {visuals} : {})};
  },"url");
  const candidates = take(report.candidates,12,p=>validWork(p.url) ? {url:p.url,title:text(p.title,100)} : null,"url");
  const reason = text(report.reason,160);
  if (invalid) return;
  return {status:report.status,reason,results,candidates,...(report.queries ? {queries:report.queries} : {})};
}
module.exports = {validWork,validQuery,validQueries,browserTask,cleanReport,followupText,textOnly};
