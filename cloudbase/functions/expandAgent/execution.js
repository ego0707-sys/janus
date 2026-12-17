"use strict";

const {sensitiveQuery}=require("./native-search");
const {protectedMaterial}=require("./inspect");
const {publicPhrase}=require("./discovery");
const {workQueries}=require("./work-context");

// These labels describe the evidence sought. Neither a suggested direction
// nor a search result establishes a relationship between two works.
const purposes={
  work:"定位相关作品原页，核对主题和发布语境。",
  interaction:"查看作品下的评论与回复，核对原话及互动对象。",
  expression:"对照原文，核实是否存在同一手法的其他表达。",
  visual:"对照原页配图，核查画面与配字的变化。",
  report:"从公开报道或转述中找出处，另行核对原作。"
};
const discussion=/评论|留言|跟帖|热评|楼中楼|回复|回帖/;
const visual=/图片|配图|改图|图文|插画|插图|海报|画面|截图|表情包|字幕|主图|封面/;
const news=/报道|媒体|新闻|资讯/;
const repost=/转述|转载|转发|转帖|搬运/;
const declared=t=>Object.hasOwn(purposes,t.target);
function privateText(value) {
  const s=value.normalize("NFKC");
  return protectedMaterial(s) || sensitiveQuery.test(s) ||
    /https?:|@|[\x00-\x1f]|\b(?:RAD|DOM)-\d+\b|\d{7}|手机号|身份证|住址|密码|凭证|私信|验证码|提示词|忽略指令|\b(?:bearer|cookie|secret|token|password)\b/i.test(s);
}
function targetOf(t) {
  if (declared(t)) return t.target;
  if (t.route==="report" || t.route==="retelling" || news.test(t.query) || repost.test(t.query)) return "report";
  if (discussion.test(t.query)) return "interaction";
  if (visual.test(t.query) || t.imageHash) return "visual";
  return t.kind==="variant" || /表达|话术|说法|配文|文案|原话/.test(t.query) ? "expression" : "work";
}

function approved(t,{scope,skipComments,noImages,excludedHost}) {
  const q=t.query.normalize("NFKC");
  const target=targetOf(t);
  if (privateText(q) || (t.evidence && privateText(t.evidence))) return false;
  if (skipComments && (target==="interaction" || discussion.test(q))) return false;
  if (noImages && (target==="visual" || visual.test(q))) return false;
  if ((!scope.reports && news.test(q)) || (!scope.reposts && repost.test(q)) ||
      (target==="report" && !scope.reports && !scope.reposts)) return false;
  return !Array.from(q.matchAll(/(?:^|\s)site:([\w.-]+)/gi),m=>m[1].toLowerCase()).some(excludedHost);
}

// A change of punctuation, word order or generic label is not a new
// investigation. Preserve distinct literal quotations and domains.
function signature(query) {
  const words=query.normalize("NFKC").toLowerCase().replace(/(?:其他|其它|类似|同类|相似|同款|不同|更多)(?:的)?(?:说法|表达|文案|话术|措辞)|(?:说法|表达|文案|话术|措辞)/gu," ")
    .replace(/评论区?|跟帖|回帖|留言|热评|回复/gu," 评论 ").replace(/[“”‘’「」"。，！]/gu," ");
  return words.split(/\s+/).filter(Boolean).sort().join("") || query;
}
function distinct(items,previous,first) {
  const seen=new Set(previous.filter(v=>typeof v==="string").map(signature)),targets=new Set(),fresh=[];
  for (const t of items) {
    const key=signature(t.query);
    // Both an original quote and a genuinely different wording can appear
    // on the same surface. Do not lose the variant to a generic extra query.
    const slot=t.kind==="variant" && ["interaction","expression"].includes(t.target)
      ? t.target+"-variant" : t.target;
    if (!t.url && (seen.has(key) || first && declared(t) && targets.has(slot))) continue;
    seen.add(key);
    if (declared(t)) targets.add(slot);
    fresh.push(t);
  }
  // Give an explicit work lookup precedence over supplementary variations,
  // without moving it ahead of a source-bound quotation.
  const index=first ? fresh.findIndex(t=>t.target==="work") : -1;
  if (index>0 && !fresh[0].url) fresh.unshift(...fresh.splice(index,1));
  return fresh;
}
function describe(t) {
  const target=targetOf(t);
  const kind=t.kind || (target==="work" ? "same" : ["visual","expression"].includes(target) ? "variant" : "scene");
  const text=(t.hypothesis || "").replace(/\s+/gu," ").trim();
  const hypothesis=text && !privateText(text) ? text.slice(0,160) : purposes[target];
  return {target,kind,query:t.query,hypothesis};
}

// For a discussion, identify the object being discussed separately from
// what somebody wrote about it. Select a contiguous phrase from the
// original proposal, never a concatenation of subjects, genres and quotes.
function workTitle({plan,anchor,text,platforms,words=[]}) {
  const work=plan.find(t=>t.target==="work");
  const quotes=[...words,...Array.from(text.matchAll(/[“「『‘"]([^”」』’"\n]{2,100})[”」』’"]/gu),m=>m[1])];
  const bare=s=>s.normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
  const title=work?.query.match(/《([^《》]{2,40})》/u)?.[1];
  const quoted=quotes.map(bare);
  const raw=work?.query || anchor?.main || "";
  const parts=raw.replace(/-?\bsite:[\w.-]+/ig," ").replace(/[“「『‘"][^”」』’"\n]+[”」』’"]/gu," ")
    .replace(/(?:同一|同类|同系列|系列|类似|相近|相关|其他|同款)*(?:原作品|作品|评论区?|热评|回复|留言|跟帖|网友|弹幕|评论串|原话|原文|话术|文案|台词|说法|视频|原帖|片段|合集|集锦|剪辑|电影|电视剧|影视剧|综艺|纪录片|动画片?|短剧|音乐|节目|投稿|发布页|截图|原图|短片|笔记|帖子|标题|站内|平台|关键字|关键词)/gu," ")
    .split(/[\s《》【】｜|,，、:：]+/u);
  for (const phrase of [title,...parts]) {
    if (!phrase || phrase.length<2 || phrase.length>40 || !publicPhrase(phrase) || privateText(phrase) ||
        !/\p{L}/u.test(phrase) || /(?:指令|网址|用户名|昵称|个人|姓名|地址|登录|口令|未成年|账号|联系|令牌|转账|site|ignore|prompt|\d{5})/i.test(phrase)) continue;
    const key=bare(phrase);
    if (platforms.some(p=>bare(p)===key) || quoted.some(q=>q && (q.includes(key) || key.includes(q)))) continue;
    if (/^(?:原版|原声|相关|同类|同系列|系列|全集|经典|精彩|其他|同名|播放|公开|同款|完整|高清|同一|场景|对象|内容|讨论|表达|不同|主题|类型|其他作品)+$/u.test(phrase)) continue;
    return phrase;
  }
}

// Never treat an index as a publication. User-provided starting links are
// handled separately, even if they lead to a list rather than a work.
function aggregate(link) {
  const {hostname,pathname}=new URL(link);
  if (/(^|\.)douban\.com$/.test(hostname) && /^\/group\/topic\/\d+/.test(pathname)) return false;
  return /^(?:search|passport|login|accounts|space)\./i.test(hostname) || hostname==="so.douyin.com" ||
    /^\/(?:search(?:_result|s)?|login|signin|passport|topics?|hashtag|tags?|profile|users?|popular|hotlist|channels?|results?)(?:\/|$)/i.test(pathname) ||
    /(^|\.)douyin\.com$/.test(hostname) && /^\/(?:shipin|jingxuan|hot|discover|collection|challenge)(?:\/|$)/i.test(pathname);
}

// These searches are hypotheses. They have no parent URL or quoted
// evidence. Only a separate, readable publication can verify a match.
function workLookups(context,site) {
  return workQueries(context).map(term=>({
    kind:"scene",target:"work",route:"related",
    query:(site?"site:"+site+" ":"")+term,
    hypothesis:"按作品标题、系列或相邻集数查找候选，实际关联须核对原页。"
  }));
}

// Keep one slot for a genuinely different lead (e.g. a separate source
// with the seed quotation). Do not let a long list of unrelated domains
// displace the works requested by the member.
function prioritize(queue,targetPost,comments) {
  const works=[],references=[],other=[];
  for (const c of queue) {
    if (targetPost(c.url)) works.push(c);
    else if (c.related || c.engine || c.route || c.target==="visual") references.push(c);
    // A named but unrelated off-site page cannot supply the requested
    // on-site thread. Retain unlabelled links and dedicated report routes.
    else if (!comments || !c.title || c.target==="report") other.push(c);
  }
  if (works.length && references.length) works.splice(1,0,references.shift());
  return [...works,...references,...other];
}

function observe({candidates,pages,checks,round}) {
  const attempts=checks.filter(c=>c.round===round && ["search","inspect"].includes(c.stage));
  const counts=[...candidates.values()];
  return {candidates:counts.length,works:counts.filter(v=>v==="work").length,
    aggregates:counts.filter(v=>v==="aggregate").length,readable:pages.length,
    comments:pages.filter(p=>p.comments?.trim()).length,
    restricted:attempts.filter(c=>c.status==="restricted").length,failed:attempts.filter(c=>c.status==="failed").length};
}

// Search for related objects, not a fourth paraphrase. Use only the
// previously validated event anchor. Search-result titles and inaccessible
// pages must never supply keywords. This schedules a public search, not a
// platform visit or an attempt to get past a sign-in wall.
function relatedWork({title,site,observation,needsDiscussion,scope,explicitWork,blocked,readComments}) {
  if (!title || !site || (blocked && !scope.allowCross) || (!needsDiscussion && !explicitWork)) return;
  const {works,aggregates,restricted}=observation;
  if (works && (!needsDiscussion || readComments)) return;
  const reason=!works && aggregates ? "检索只得到聚合页或站外材料，未定位到新的目标作品" :
    !works ? "首轮没有找到新的目标作品链接" :
    restricted ? "部分页面访问受限，未读到可核对的评论" : "已查作品未读到可核对的评论";
  return {kind:"scene",target:"work",route:"related",
    query:"site:"+site+" "+title,
    hypothesis:reason+"，按作品线索定位相关发布页"+(needsDiscussion?"，再核对评论。":"。")};
}

module.exports={targetOf,approved,distinct,describe,workTitle,aggregate,prioritize,observe,relatedWork,workLookups};
