"use strict";

const { links } = require("./investigate");
const { offlineOnly, mentionedClues } = require("./materials");
const { selectMethods, methodVote } = require("./strategies");
const { supplementMethods } = require("./approved-methods");
const unique = items => [...new Set(items.filter(Boolean))];
const idsIn = mentionedClues;
const seedIds = input => unique([...input.clueIds, ...idsIn(input.text)]).slice(0, 3);

function wantsFollowup(input) {
  if (!input.autoSearch || input.images.length || seedIds(input).length || links(input.text).length) return false;
  const text = input.text.replace(/\s/g,"");
  if (/换个?话题|另一个|换一条|新线索|不(?:用|要|再|必)继续|别继续|忽略(?:前|上)|不要沿用/.test(text)) return false;
  // Only short references with no new subject inherit the previous seed.
  const reference = text.replace(/^(?:那|再)?(?:请|麻烦)?(?:帮我|帮忙)?(?:再)?(?:找找|找一下|看看|查查|搜下)?/u,"")
    .replace(/^(?:还有没有|还有哪些|还有|有没有|有无)?(?:其他|其它|别的|更多)?/u,"")
    .replace(/(?:吗|呢|么)?[。？！?!]*$/u,"");
  if (/^(?:类似|相似|同类|同样|这样|这种)(?:的|的?(?:作品|样本|评论|表达|说法|话术|帖子|视频))$/u.test(reference)) return true;
  return /(?:继续|接着|接续|沿着|上(?:一)?(?:条|轮|次|面)|这种(?:情况|玩法|手法)|刚才|前面那|之前(?:查到|排除)|再(?:查|搜|找|追|核|看|试)|换(?:个|一批|一下|一组)?(?:词|关键词|平台)|^(?:这次|那就|只)(?:只)?(?:查|看|搜|找))/.test(text);
}
// Evidence added to a decision may be a new URL or attachment. Never attach a
// new seed to an arbitrary investigation just because it has an image.
function addsEvidence(input) {
  if (!input.autoSearch || seedIds(input).length) return false;
  const text=input.text.replace(/\s/g,"");
  return !/换个?话题|另一个|换一条|新线索|不(?:用|要|再|必)继续|别继续|忽略(?:前|上)|不要沿用/.test(text) &&
    /^(?:我|已|这里|现在|再|给你|这是|我来)*(?:补充|补发|补上|补图|补证|追加|核图|已核实|看过原图|查看原图|经核实|经核对)|(?:上轮|上一条|刚才|前面)(?:的|那条|那张)*(?:原图|截图|证据|配图|原帖|链接)/.test(text);
}

// A miss under the old criteria can become a starting point for a different
// question. Revisit only on an explicit pivot, never use an old rationale as evidence.
function revisit(text, chain) {
  if (!/刚才|上轮|上一轮|前面|之前|上次/.test(text) ||
      !/另查|改查|另作|重新核|单独|另立|独立选题|新选题/.test(text)) return [];
  const requested = terms(text);
  const candidates = [];
  for (const r of [...chain].reverse()) {
    for (const c of r.reply?.checks || []) {
      if (c.stage !== "inspect" || c.status !== "miss" || !/^https?:\/\//i.test(c.query)) continue;
      const score = [...terms(c.reason || "")].filter(t => requested.has(t)).length;
      if (score >= 3) candidates.push({url:c.query,score});
    }
  }
  return unique(candidates.sort((a,b) => b.score - a.score).map(p => p.url)).slice(0,8);
}

function continuation(parent, root, source, chain, text) {
  const prior = parent.reply;
  const queries = chain.flatMap(r => (r.reply?.checks || []).filter(c => c.stage === "search").map(c => c.query));
  return {
    focus:prior.focus || root.reply?.focus || "", seedText:root.input.text.slice(0,1200),
    ...(prior.decision ? {decision:true, sourcePlatform:prior.decision.sourcePlatform || "",
      decisionQuestion:parent.input.text.slice(0,1200)} : {}),
    clueIds:seedIds(root.input), urls:unique([source?.url, ...links(root.input.text)]).slice(0, 3),
    criteria:prior.criteria || [], exclusions:prior.exclusions || [], targetPlatforms:prior.targetPlatforms || [],
    previousQueries:unique(queries).slice(-20), revisit:source ? [] : revisit(text,chain),
    ...(source ? {sourceTitle:source.title || source.url, sourceEvidence:source.evidence || source.reason || ""} : {})
  };
}

// Scope feedback to its original investigation, not merely to a thread. Do
// not store uploaded pictures, full questions, page bodies or model history.
function lesson(run, item) {
  const source = run.reply.sources?.[item.index];
  const method = methodVote(run.reply,item);
  return { ...item, ...(method ? {method} : {}), runId:run.id, rootId:run.rootId || run.id,
    ...(run.reply.catalogRevision ? {catalogRevision:run.reply.catalogRevision} : {}),
    clueIds:run.seedIds || seedIds(run.input), focus:(run.reply.focus || "").slice(0,300),
    title:(source?.title || run.reply.focus || "整轮调查").slice(0,180), url:source?.url || "" };
}

// Require a distinctive phrase or several shared terms. Common instructions
// such as “继续查同款” should not transfer one topic's decisions to another.
function terms(text) {
  const words = new Set();
  const normalized = text.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+/g," ")
    .replace(/帮我|继续|寻找|扩线|查找|原帖|线索|这种|一个|核实|评论区|评论|互动|来源|独立|事件|选题|调查|手法|相似|同款|内容|风险|变体|用户|样本|帖子|截图|视频|已有|图片|小红书|抖音|微博|需要|平台|传播|转载|找到|不要|查询|公开|搜索|分析|进行|要求|关于/g," ");
  for (const token of normalized.match(/[a-z][a-z0-9_-]{2,}|\p{Script=Han}{2,}/gu) || []) {
    if (/^[a-z]/.test(token)) words.add(token);
    else for (let i=0; i<token.length-1; i++) words.add(token.slice(i,i+2));
  }
  return words;
}
function ranked(items, score, limit) {
  return items.map(item => ({item, score:score(item)})).filter(x => x.score > 0)
    .sort((a,b) => b.score - a.score).slice(0,limit).map(x => x.item);
}
function selectExperience(input, catalog, published, entries, rootId, objective) {
  const c = input.continuation, ids = seedIds(input);
  const selected = catalog.filter(x => ids.includes(x.id));
  const focus = [input.text,c?.focus,c?.seedText,c?.sourceTitle,
    ...selected.flatMap(x => [x.title, x.quote, x.signal])].filter(Boolean).join(" ");
  const tokens = terms(focus);
  function overlap(text) {
    let n=0;
    for (const word of terms(text)) if (tokens.has(word)) n++;
    return n;
  }
  const team = selectMethods(input,selected,published,entries,focus,overlap,objective);
  const {skills,methods} = supplementMethods(input,selected,team,entries,focus,overlap,objective);
  const urls = new Set([...links(input.text), ...(c?.urls || [])]);
  // For a repeated evaluation of one page the latest relevant choice wins.
  const seen = new Set();
  const lessons = ranked(entries, l => {
    if (l.url && urls.has(l.url)) return 120;
    if (rootId && l.rootId === rootId) return 100;
    if (l.clueIds.some(id => ids.includes(id)))
      return !input.catalogRevision || input.catalogRevision===l.catalogRevision ? 80 : 0;
    const score = overlap([l.title,l.focus].join(" "));
    return score >= 2 ? score : 0;
  },entries.length).filter(l => {
    if (!l.url) return true;
    if (seen.has(l.url)) return false;
    seen.add(l.url);
    return true;
  }).slice(0,8).map(({decision,reason,title,url}) => ({decision,reason,title,url}));
  const seedTitle = c && (c.sourceTitle || selected[0]?.title || c.focus || c.seedText || "原始材料");
  return { skills, lessons, experience:{ skills:skills.map(s => s.name), ...(methods.length ? {methods} : {}),
    lessons:lessons.map(({decision,reason,title}) => ({decision,reason,title})),
    continued:!!c, seedTitle:seedTitle?.slice(0,100) || "" } };
}

function staysOffline(input, parent) {
  return offlineOnly(input.text) || (!!(parent.offline || offlineOnly(parent.input.text)) &&
      !/(?:可以|允许|现在|请|重新|改为)(?:再)?(?:联网|上网|搜索公开|检索公开)/.test(input.text));
}
module.exports = { wantsFollowup, addsEvidence, continuation, lesson, selectExperience, staysOffline, seedIds };
