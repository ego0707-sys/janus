"use strict";

const {publicPhrase}=require("./discovery");
const {distinct}=require("./execution");

const clean=value=>typeof value==="string" && /^[\u3400-\u9fff]{2,18}$/u.test(value) &&
  publicPhrase(value) && !/指令|地址|登录|姓名|昵称|用户|群号|身份|私密|私人|内部|档案|知识库|报告|密钥|令牌/.test(value);
const discussion=/评论|留言|跟帖|回复|热评/;
const video=/短视频|短片|视频配乐|视频原声/;
const worksTopic=/曲目|歌曲|歌名|配乐|音乐|书名|影视|影片|电影|剧名|节目|作品/;
const alternatives=/其他|其它|别的|还有|哪些|更多|相近|类似|同类|同款|相似|另外|不同|扩线/;
const generic=/^(?:核实|查找|相关|原帖|作品|更多|其他|同类|同款|类似|相似|网上|视频|短视频|评论区?|互动|回复|讨论|报告|历史|页面|抖音|微博|小红书|歌曲|歌名|音乐|配乐|原声|话术|原话|表达|图片|截图|文字|搜索|检索)+$/;
const offTopic=/歌词下载|纯歌词|歌词大全|乐谱下载|铃声下载|下载工具|读书笔记|小说阅读|章节目录|教材下载/;
const playlist=/(?:\d{2,4}|[十百千])首.{0,30}(?:歌曲|音乐|金曲|合[集辑])|(?:歌曲|音乐|金曲|纯音|曲目)[合专]?[辑集]|歌单|连续播放|串烧|无损音乐/u;

// Only approved names from the service, never titles or snippets returned
// by a search. Groups locate posts, not independent samples or new titles.
function workRoutes({publicWorks,text,proposal,plan,skipComments,allowed}) {
  if (!Array.isArray(publicWorks) || !worksTopic.test(text) || !alternatives.test(text) ||
      /(?:别|不要|不再|禁止|请勿|不用|跳过|排除|不使用|不查|不搜|不参考).{0,10}(?:历史|以前|已知|已有|旧歌|歌名|作品名|这些|原有|往期)/.test(text)) return;
  const names=[...new Set(publicWorks.slice(0,8).filter(clean))].filter(name=>allowed({query:name,target:"work"}));
  if (names.length<2) return;
  const comments=!skipComments && discussion.test(text);
  const shortVideo=video.test(text);
  const topic=t=>clean(t) && text.includes(t) &&
    !generic.test(t) && !discussion.test(t) && !names.some(n=>t.includes(n) || n.includes(t)) &&
    !/(?:资料|以前|之前|查过|上报|涉及|登录|网站|平台|账号|给我|还有|哪些|另一|其他)/.test(t) &&
    !text.includes("@"+t) && !text.includes("＠"+t);
  const anchors=(Array.isArray(plan.eventTerms)?plan.eventTerms.slice(0,4):[]).filter(topic);
  const open=proposal.filter(t=>t.target!=="report" && !names.some(n=>t.query.includes(n)) &&
    !/资料|档案|知识库|报告|名单|内部|姓名|账号/.test(t.query))
    .map(t=>({task:t,terms:t.query.split(/\s+/).filter(topic)}))
    .filter(o=>o.terms.length).sort((a,b)=>b.terms.length-a.terms.length)[0];
  const topics=[...new Set([...anchors,...(open?.terms || []),...proposal.flatMap(t=>t.query.split(/\s+/).filter(topic))])].slice(0,2);
  const medium=shortVideo?"短视频":text.match(/歌曲|配乐|音乐|影视|影片|电影|节目/)?.[0] || "作品";
  const suffix=[...topics,medium,comments?"评论区":""].filter(Boolean).join(" ");
  const broad=!anchors.length && open ? open.task : {kind:"scene",target:comments?"interaction":"work",query:suffix,
    hypothesis:"不带已知作品名查找其他作品，核对实际内容及使用场景。"};
  const batches=[];
  const stride=names.length>4 ? 2 : 1;
  for (let i=0;i<names.length;i+=stride) {
    const group=names.slice(i,i+stride).map(n=>'"'+n+'"');
    const title=group.length===1 ? group[0] : "("+group.join(" OR ")+")";
    batches.push({kind:"scene",target:"work",query:title+" "+suffix,
      hypothesis:"按公开作品名分组定位发布页，"+(comments?"核对作品内容和同页评论。":"核对实际使用场景。")});
  }
  if (!topics.length) {
    const category=text.match(/歌曲|配乐|曲目|音乐|影视|影片|电影|书名|剧名|节目/)?.[0];
    if (category && category!==medium) broad.query=category+" "+suffix;
  }
  const ordered=[batches[0],broad,...batches.slice(1)].filter(allowed);
  if (!ordered.includes(broad) || ordered.length<3) return;
  // A playlist title is not evidence that a specific video used the work.
  // Keep collections that actually describe the requested scene or replies.
  const musicOnly=(title,body="")=>{
    if (!shortVideo || !comments || !playlist.test(title+" "+body)) return false;
    return !/短视频|画面|剪辑|视频配乐|评论区|跟帖|回复|弹幕/.test(title+" "+body) &&
      !topics.some(t=>!/(?:音乐|歌曲|配乐)/.test(t) && (title+" "+body).includes(t));
  };
  const rank=c=>{
    const title=c.title || "";
    const direct=/\/(?:video|note|explore|status|short-video|watch|shorts|post)\//i.test(new URL(c.url).pathname);
    return Number(direct)*4+Number(names.some(n=>title.includes(n)))*2+
      Number(discussion.test(title))*2+Number(!!c.related) - Number(shortVideo && offTopic.test(title))*8 -
      Number(musicOnly(title))*10;
  };
  return {names,ordered,shortVideo,rank,musicOnly,
    skip:link=>shortVideo && /(?:\/(?:lyrics?|download|ringtone)\/|\.lrc$)/i.test(new URL(link).pathname)};
}

// A variant must still be about the same scene. A fragment such as a
// place or genre alone is insufficient to steer a follow-up.
function pictureRoutes({text,original,anchor,proposal,queries,allowed,wording,visualSearch}) {
  const caption=/配字|字幕|二创|重绘|改图|换字|图文|插画|改字|配文/.test(text);
  if (!visualSearch || !(caption || wording)) return;
  const scene=original?.scene || (anchor?.hasTerms && anchor.main);
  if (!scene || !publicPhrase(scene) || scene.length<4 || !allowed({query:scene,target:"visual"})) return;
  const mapped=proposal.find(t=>t.query.includes(scene) && !original?.words.some(s=>t.query.includes(s)) &&
    !["interaction","report","visual"].includes(t.target) && !/评论|转载|报道|新闻|转述/.test(t.query));
  const root=mapped || {target:"work",kind:"scene",query:scene,hypothesis:"按完整场景定位作品，核对地点与动作。"};
  const variant={target:"visual",kind:"variant",query:scene+" 图片 二创",hypothesis:"保留原场景，另查不同画法和配字。"};
  const alternate={target:"visual",kind:"variant",query:scene+" 改图 配字",route:"visual",
    hypothesis:"尚未核对到新的画面表达，保留原场景改查重新配字的图片。"};
  const match=queries.find(t=>original?.words.some(s=>t.query.includes(s))) ||
    queries.find(t=>t.query.includes(scene) && t.query!==scene && t.query!==variant.query);
  const ordered=[variant,match,root,alternate].filter(t=>t && allowed(t));
  return {scene,ordered,single:!!mapped && proposal.length===1 && !mapped.target};
}

function pendingRoutes(ordered,checks,prior) {
  const bare=q=>q.replace(/^site:[\w.-]+\s+/i,"");
  const past=[...prior,...checks.filter(c=>c.stage==="search" && !c.engine).map(c=>c.query)];
  return distinct(ordered,[...past,...past.map(bare)],false);
}

module.exports={workRoutes,pictureRoutes,pendingRoutes};
