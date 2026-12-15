"use strict";

// Only a user click starts a device-side task. The cloud never navigates a
// member's browser or accepts arbitrary URLs/cookies from the companion.
const validWork = v => typeof v === "string" && /^https:\/\/www\.douyin\.com\/(?:video|note)\/\d{10,22}$/.test(v);
const sensitive = /(?:[\x00-\x1f\x7f]|https?:|@|＠|[0-9０-９]{7}|手机号|身份证|验证码|账号|微信号|住址|密码|凭证|bearer|cookie|secret|token|sessionid|authorization|\b[A-Za-z0-9_-]{30,}\b)/i;
const validQuery = q => typeof q === "string" && q.length <= 64 && q === q.trim() && !sensitive.test(q) &&
  /^[\p{L}\p{N}\s，。！？、…「」“”‘’·-]{2,64}$/u.test(q) && /\p{L}/u.test(q);
const rows = a => Array.isArray(a) ? a : [];
function browserTask({input, site, checks, seed, skipComments, rejected}) {
  if (site !== "douyin.com" || !input.web || !input.autoSearch || !input.discovery ||
      /(?:别|不要|不看|不查|不搜|排除|跳过|无需|禁止|不用)(?:去|查|搜|访问|打开|看|用)?(?:抖音|浏览器|站内)/.test(input.text)) return;
  const posts = [];
  for (const c of checks) {
    if (c.stage !== "inspect") continue;
    const url = c.query.split(/[?#]/)[0].replace(/\/$/,"");
    if (validWork(url) && !rejected(url) && !posts.includes(url)) posts.push(url);
  }
  const terms = checks.filter(c=>c.stage === "search").map(c=>c.query.replace(/\bsite:[\w.-]+/ig,"")
    .replace(/[“”"「」]/g,"").replace(/抖音(?:站内)?/g,"").replace(/\s+/gu," ").trim());
  const scene = seed?.platform === "抖音" && seed.scene;
  // Looking for variants: anchor the search to the scene, not the exact old caption.
  const query = [scene, ...terms, seed?.words?.[0]].find(validQuery);
  if (!query) return;
  return {query, urls:posts.slice(0,3), bodyOnly:!!skipComments ||
    /(?:仅|只)(?:看|查|核对|核实|关注|分析)(?:原文|正文|文案|原帖)/.test(input.text)};
}

// Both ends apply the same limits. The client can never set verified, model
// output, counts or history identity. Keep search cards apart from post excerpts.
function cleanReport(report, bodyOnly = false, device = false) {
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
  const results = take(report.results, 3, p=>{
    if (!validWork(p.url) || !Array.isArray(p.comments) || (bodyOnly && p.comments.length)) return;
    const body = text(p.text,480);
    if (!body) return;
    const comments = take(p.comments,10,c=>({text:text(c.text,220),time:text(c.time,40)}),"text");
    return {url:p.url,title:text(p.title,100),text:body,time:text(p.time,40),comments};
  },"url");
  const candidates = take(report.candidates,5,p=>validWork(p.url) ? {url:p.url,title:text(p.title,100)} : null,"url");
  const reason = text(report.reason,160);
  if (invalid) return;
  return {status:report.status,reason,results,candidates};
}
module.exports = {validWork,validQuery,browserTask,cleanReport};
