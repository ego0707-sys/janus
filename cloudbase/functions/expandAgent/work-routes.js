"use strict";

const {publicPhrase}=require("./discovery");
const {distinct}=require("./execution");
const {publication}=require("./work-links");
const {usableExcerpt,mundane}=require("./precision");
const {safeExpression}=require("./expression-leads");

const clean=value=>typeof value==="string" && /^[\u3400-\u9fff]{2,18}$/u.test(value) &&
  publicPhrase(value) && !/指令|地址|登录|姓名|昵称|用户|群号|身份|私密|私人|内部|档案|知识库|报告|密钥|令牌/.test(value);
const discussion=/评论|留言|跟帖|回复|热评/;
const video=/短视频|短片|视频配乐|视频原声/;
const worksTopic=/曲目|歌曲|歌名|配乐|音乐|书名|影视|影片|电影|剧名|节目|作品/;
const alternatives=/其他|其它|别的|还有|哪些|更多|相近|类似|同类|同款|相似|另外|不同|扩线/;
const generic=/^(?:核实|查找|相关|原帖|作品|更多|其他|同类|同款|类似|相似|网上|视频|短视频|评论区?|互动|回复|讨论|报告|历史|页面|抖音|微博|小红书|歌曲|歌名|音乐|配乐|原声|话术|原话|表达|图片|截图|文字|搜索|检索)+$/;
const offTopic=/歌词下载|纯歌词|歌词大全|乐谱下载|铃声下载|下载工具|读书笔记|小说阅读|章节目录|教材下载/;
const playlist=/(?:\d{2,4}|[十百千])首.{0,30}(?:歌曲|音乐|金曲|合[集辑])|(?:歌曲|音乐|金曲|纯音|曲目)[合专]?[辑集]|歌单|连续播放|串烧|无损音乐/u;
const compilation=/(?:[2-9二三四五六七八九十百千]|\d{2,4})首(?:歌|金曲|纯音|热曲|精选)|(?:听歌|纯音乐|歌曲|音乐|金曲|热曲|纯享|好听|循环|经典|精选|bgm).{0,18}(?:合[辑集]|大串联|连播|连放|不间断|盘点)|(?:合[辑集]|连播|不间断).{0,18}(?:音乐|歌曲|听歌|金曲|经典|小时|分钟)|(?:一口气|一起|连续)听完|多首歌曲/iu;
const multiple=text=>playlist.test(text) || compilation.test(text);
const version=/\s*(?:[（(【\[]\s*)?(?:(?:0\.\d{1,2}|1(?:\.\d{1,2})?)\s*(?:[xX×]|倍速)|(?:加速|慢速|变速|伴奏|纯享|翻唱|混音|慢放|DJ|remix)(?:版)?)\s*[）)】\]]?\s*$/iu;
const music=/曲目|歌曲|歌名|配乐|原声|音乐|背景乐|单曲|BGM/i;
const clip=/视频|混剪|剪辑|短片|配乐|画面|BGM/i;
const denied=/(?:未|没|没有|并非|不是|不含|无关|不使用).{0,8}(?:配乐|音乐|歌曲|原声|评论|留言|BGM)|假设|比如说|举例|示例|虚构/i;
const videoLink=url=>publication(url) && /\/(?:video|note|short-video|watch|shorts|explore)\b/.test(new URL(url).pathname);
// A platform music label can be separate from the description. Accept only
// the text of the visible primary track bound to this exact work.
function primaryTrack(page) {
  const card=page?.musicCard;
  if (!card || !videoLink(page.url) || typeof card.name!=="string" || typeof card.evidence!=="string" ||
      card.workId!==publication(page.url).key.split(":").at(-1) ||
      !card.evidence.includes(card.name) || !page.text?.includes(card.evidence) ||
      card.evidence.length>150 || /推荐|猜你喜欢|下一首|登录|指令|昵称|[＠@]/.test(card.evidence)) return;
  const name=card.name.normalize("NFKC").replace(version,"").replace(/[\s·]/gu,"");
  return clean(name) && usableExcerpt(name) ? {name,evidence:card.evidence} : undefined;
}

const musicDiscussion=text=>music.test(text) && discussion.test(text) && alternatives.test(text);
// Validate punctuation separately from the original quotation. In particular
// a question should never be reported as a statement.
const safeComment=s=>typeof s==="string" && usableExcerpt(s.replace(/[?!,]/gu,c=>({"?":"？","!":"！",",":"，"})[c]));

// In "style + songs + comments about a subject" the style describes
// the repertoire, not what was actually discussed under the video.
function subjectTerms(terms,text) {
  const score=t=>{
    const i=text.indexOf(t),before=text.slice(Math.max(i-12,0),i),after=text.slice(i+t.length,i+t.length+10);
    if (/^(?:的)?(?:歌曲|音乐|歌单|配乐|曲风|风格|曲目)/.test(after)) return -1;
    if (/(?:涉及?|谈及|谈论|关于|有关|讨论|出现|提到|滋生)(?:了|过|的)?$/.test(before)) return 3;
    if (discussion.test(before) || /^(?:的)?(?:言论|表达|话题|讨论|留言|评论)/.test(after)) return 2;
    return 1;
  };
  return terms.filter(t=>!music.test(t) && !video.test(t) && score(t)>0 &&
    !/歌手|曲风|风格|文案|题材|网友|言论|相关|表示|讨论|涉及|哪些|主题|样本/.test(t))
    .sort((a,b)=>score(b)-score(a));
}

// Keep three separate levels of support: search metadata for ranking, an
// attributed quotation in a report, and the actual work with its own comments.
function musicEvidence({names,subjects,shortVideo,reports,text}) {
  const index=new Map();
  const specific=text=>subjects.some(term=>text.includes(term));
  const otherSongs=/(?:哪些|什么|其他|其它|别的|更多|相近|类似|同类|另外|不同|新的?|哪几首|还有几首)(?:(?!视频|作品|帖子|节目)[\u3400-\u9fff]){0,5}(?:歌曲|曲目|歌名|配乐|音乐|单曲|歌(?!词|手|曲))/u.test(text);
  // The theme must appear in this individual comment, rather than a
  // neighbour, the video description, a song title or an episode synopsis.
  function relevantComment(quote) {
    if (!quote || !subjects[0] || !safeComment(quote) || mundane(quote)) return false;
    const body=quote.replace(/《[^》]*》/gu,"").replace(/\s+/gu,"");
    if (!body.includes(subjects[0])) return false;
    const rest=body.split(subjects[0]).join("").replace(/[\p{P}\p{S}]/gu,"");
    const detail=rest.replace(/特别|喜欢|好评|不错|剧情|演技|演员|角色|大?结局|配乐|音乐|旋律|电视剧|视频|精彩|非常|真是|[这首歌曲的好很太真听看棒了呀啊]/gu,"");
    return detail.length>=2;
  }
  const work=(text,withComment=false,requireClip=shortVideo)=>{
    const titles=new Set([...text.matchAll(/《([^《》\n]{2,40})》/gu)].map(m=>m[1].replace(version,"").trim()));
    for (const m of text.matchAll(/(?:配乐|原声|背景音乐|歌名|BGM)\s*[:：]\s*([\u3400-\u9fff]{2,18})(?=$|[\s，。！？；、|,])/giu))
      titles.add(m[1]);
    if (!titles.size) for (const n of names) if (text.includes(n)) titles.add(n);
    if (titles.size!==1 || denied.test(text) || multiple(text)) return;
    const [name]=titles;
    if (!clean(name) || !usableExcerpt(name)) return;
    const standalone=text.replace(/[《》]/gu,"").replace(version,"").trim();
    if (withComment && standalone===name && (names.includes(name) || version.test(text.replace(/》$/u,"")))) return name;
    if (!music.test(text) || requireClip && !clip.test(text)) return;
    const offset=text.indexOf(name);
    if (!music.test(text.slice(Math.max(0,offset-16),offset+name.length+16))) return;
    return name;
  };
  const observe=(url,title,snippet)=>{
    const text=title+" "+snippet;
    if (!specific(text) || multiple(text) || offTopic.test(text) || denied.test(text)) return;
    const name=work(text);
    if (!name || !usableExcerpt(name)) return;
    // Do not send snippets to the reader, display them as page excerpts or
    // turn their contents into follow-up queries.
    const direct=publication(url);
    const entry=direct && videoLink(url) &&
      discussion.test(text) && {name,url:direct.url};
    const signal={score:entry?18:discussion.test(text)?12:7,entry};
    if (signal.score>(index.get(url)?.score || 0)) index.set(url,signal);
  };
  const citation=page=>{
    if (!reports) return;
    const body=String(page.text || "").slice(0,12000);
    for (const match of body.matchAll(/[“「『"]([^”」』"\n]{5,72})[”」』"]/gu)) {
      const before=body.slice(Math.max(0,match.index-120),match.index).split(/[\n；！？]/u).pop();
      const prefix=before.match(/[^。]{1,90}。?[^。]{0,45}$/u)?.[0] || "";
      if (!/(?:评论区|热评|留言区|评论|跟帖|回复|留言|网友)(?:[中里下有的，、 ]|一条|网友|观众|有人|写道|写下|表示|称|说|评论|留言|回复|提到){0,7}[：:， ]*$/u.test(prefix)) continue;
      const name=work(prefix),quote=match[1].trim();
      if (name && relevantComment(quote) && safeExpression(quote,5,72) &&
          usableExcerpt(name) && usableExcerpt(quote)) return {name,quote};
    }
  };
  function pending(page) {
    if (!videoLink(page.url) || page.comments?.trim() || !subjects.length || multiple(page.title || "")) return;
    const body=String(page.text || "").slice(0,12000);
    // Keep a continuous excerpt from the work description. A title, a
    // snippet, or music in a neighbouring recommendation cannot fill gaps.
    for (const line of body.split(/[\n；]/u)) {
      if (line.length>160 || !specific(line) || /推荐|猜你喜欢|下一条|下一首|教程/.test(line)) continue;
      const name=work(line);
      if (name && !/[@＠]|https?:|昵称|账号|登录|电话|\d{6}/i.test(line) &&
          !/(?:评论区?|网友|有人)(?:想听|推荐|求|说|留言)/.test(line))
        return {name,evidence:line.trim()};
    }
  }
  const evidence=(excerpt,page,comment)=>{
    if (page.musicCard) {
      const track=primaryTrack(page);
      if (track && track.evidence===excerpt && relevantComment(comment)) return track.name;
      return;
    }
    return work(excerpt,!!comment && specific(comment) && !!videoLink(page.url));
  };
  return {observe,signal:url=>index.get(url),citation,pending,evidence,subject:subjects[0],otherSongs,relevantComment,
    priorName:excerpt=>work(excerpt,true,false)};
}

// Only approved names from the service, never titles or snippets returned
// by a search. Groups locate posts, not independent samples or new titles.
function workRoutes({publicWorks,text,proposal,plan,skipComments,allowed,sites=[],scope={},publicOnly=false}) {
  if (!Array.isArray(publicWorks) || !worksTopic.test(text) || !alternatives.test(text) ||
      /(?:别|不要|不再|禁止|请勿|不用|跳过|排除|不使用|不查|不搜|不参考).{0,10}(?:历史|以前|已知|已有|旧歌|歌名|作品名|这些|原有|往期)/.test(text)) return;
  const names=[...new Set(publicWorks.slice(0,8).filter(clean))].filter(name=>allowed({query:name,target:"work"}));
  const comments=!skipComments && discussion.test(text);
  const shortVideo=video.test(text);
  const audio=comments && music.test(text);
  if (names.length<2 && !audio) return;
  const root=t=>t.replace(/^(?:涉及|谈及|谈论|关于|有关|讨论|涉)(?=[\u3400-\u9fff]{2,}$)/u,"");
  const topic=t=>clean(t) && text.includes(t) &&
    !generic.test(t) && !discussion.test(t) && !names.some(n=>t.includes(n) || n.includes(t)) &&
    !/(?:资料|以前|之前|查过|上报|涉及|登录|网站|平台|账号|给我|还有|哪些|另一|其他)/.test(t) &&
    !text.includes("@"+t) && !text.includes("＠"+t);
  const anchors=(Array.isArray(plan.eventTerms)?plan.eventTerms.slice(0,4):[]).filter(t=>typeof t==="string").map(root).filter(topic);
  const queryTerms=t=>t.query.split(/\s+/).map(root).filter(topic);
  const open=proposal.filter(t=>t.target!=="report" && !names.some(n=>t.query.includes(n)) &&
    !/资料|档案|知识库|报告|名单|内部|姓名|账号/.test(t.query))
    .map(t=>({task:t,terms:queryTerms(t)}))
    .filter(o=>o.terms.length).sort((a,b)=>b.terms.length-a.terms.length)[0];
  const terms=[...new Set([...anchors,...(open?.terms || []),...proposal.flatMap(queryTerms)])];
  const topics=terms.slice(0,2);
  const subjects=subjectTerms(terms,text);
  const subject=subjects[0];
  if (names.length<2 && !subject) return;
  const reports=scope.reports && scope.reposts && !scope.single && !scope.deny;
  const listening=audio ? musicEvidence({names,subjects,shortVideo,reports,text}) : undefined;
  const medium=shortVideo?"短视频":text.match(/歌曲|配乐|音乐|影视|影片|电影|节目/)?.[0] || "作品";
  const suffix=[...topics,medium,comments?"评论区":""].filter(Boolean).join(" ");
  const style=terms.find(t=>music.test(t) && t.length>=4);
  const broad=publicOnly && audio && subject ? {kind:"scene",target:"interaction",
    query:[style || "歌曲",subject,"评论区"].join(" "),
    hypothesis:"不限定具体曲名，查找同一话题下其他歌曲的互动。"} :
    !anchors.length && open ? open.task : {kind:"scene",target:comments?"interaction":"work",query:suffix,
    hypothesis:"不带已知作品名查找其他作品，核对实际内容及使用场景。"};
  const batches=[];
  const sitePrefix=host=>!host ? "" : "site:"+host+
    (publicOnly && audio && ["douyin.com","bilibili.com"].includes(host)?"/video":"")+" ";
  const stride=names.length>4 ? 2 : 1;
  for (let i=0;i<names.length;i+=stride) {
    const group=names.slice(i,i+stride).map(n=>'"'+n+'"');
    const title=group.length===1 ? group[0] : "("+group.join(" OR ")+")";
    const pair=audio && subject;
    const host=pair && batches.length>0 && sites.length ? sites[(batches.length-1)%sites.length] : "";
    batches.push({kind:"scene",target:"work",query:sitePrefix(host)+title+" "+(pair?subject:suffix),
      hypothesis:"按公开作品名分组定位发布页，"+(comments?"核对作品内容和同页评论。":"核对实际使用场景。")});
  }
  if (!topics.length) {
    const category=text.match(/歌曲|配乐|曲目|音乐|影视|影片|电影|书名|剧名|节目/)?.[0];
    if (category && category!==medium) broad.query=category+" "+suffix;
  }
  const ordered=[batches[0],broad,...batches.slice(1)].filter(t=>t && allowed(t));
  // A remix or edit may be labelled by genre alone. Keep an independent
  // route for that terminology without predicting a new song or user name.
  const genre=style?.match(/^([\u3400-\u9fff]{2,5})(?:音乐|歌曲|曲目)$/u)?.[1];
  const remix=publicOnly && audio && subject && shortVideo && genre && !scope.single && !scope.deny &&
    !/别|其他|相关|样本|以往|以前|什么|相关|已有|哪些|这种|类型|查找|不要|禁止|配乐/.test(genre) &&
    !/(?:不要|不含|别查|排除|禁止|不查).{0,8}(?:混音|变速|DJ|改编|剪辑)/iu.test(text) &&
    {kind:"scene",target:"work",query:genre+"DJ 剪辑 BGM "+subject,
     hypothesis:"按曲风及剪辑常用的配乐标签找作品，仍须核对同一作品的曲名和评论原文。"};
  if (remix && allowed(remix)) ordered.splice(2,0,remix);
  const limit=publicOnly?7:5;
  if (audio && subject && ordered.length<limit) {
    const independent=sites.map(host=>({kind:"scene",target:"work",query:sitePrefix(host)+subject+
      (host==="youtube.com" || host==="bilibili.com" ? " BGM" : " 配乐"),
      hypothesis:"按主题定位公开作品，查找不同于已知曲目的配乐。"}));
    if (reports && !remix) independent.splice(1,0,{kind:"scene",target:"report",route:"report",query:subject+" 配乐 网友",
      hypothesis:"核读公开报道中与作品直接关联的评论引文，再查原页。"});
    for (const t of independent) if (ordered.length<limit && allowed(t)) ordered.push(t);
  }
  if (!ordered.includes(broad) || ordered.length<3) return;
  // A playlist title is not evidence that a specific video used the work.
  // Keep collections that actually describe the requested scene or replies.
  const musicOnly=(title,body="")=>{
    if (audio && (multiple(title || "") || multiple(body))) return true;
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
  function skip(link) {
    const {hostname,pathname}=new URL(link);
    if (audio && /(^|\.)douyin\.com$/i.test(hostname) &&
        (hostname==="music.douyin.com" || /^\/(?:qishui|music)(?:\/|$)/i.test(pathname))) return true;
    return shortVideo && /(?:\/(?:lyrics?|download|ringtone)\/|\.lrc$)/i.test(pathname);
  }
  return {names,ordered,shortVideo,listening,rank:c=>rank(c)+(listening?.signal(c.url)?.score || 0),musicOnly,skip};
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
  const bare=q=>q.replace(/^site:[\w.-]+(?:\/video)?\s+/i,"");
  const past=[...prior,...checks.filter(c=>c.stage==="search" && !c.engine).map(c=>c.query)];
  return distinct(ordered,[...past,...past.map(bare)],false);
}

module.exports={workRoutes,pictureRoutes,pendingRoutes,musicDiscussion,primaryTrack,safeComment};
