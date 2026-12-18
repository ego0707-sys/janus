"use strict";
const {protectedMaterial}=require("./inspect");
const {publicArticle,publication}=require("./work-links");
const {usableExcerpt}=require("./precision");
const {sensitiveQuery}=require("./native-search");

const safeTitle=t=>typeof t==="string" && /^[\u3400-\u9fff·]{2,16}$/u.test(t) &&
  !/评论|发言|个人|收录|报告|链接|文章|原话|作品名|视频名|平台|关注|标题|公众|指示|搜寻|转发|转账|命令|提示|重复|要求/.test(t) && usableExcerpt(t);

// Only fixed publication paths can contribute topic-led navigation.
// Results from article and encyclopedia searches are never proof of a clip.
function articleType(raw) {
  let url;
  try {url=new URL(raw);} catch {return;}
  if (url.username || url.password || url.hash || url.protocol!=="https:") return;
  if (url.host==="baijiahao.baidu.com" && url.pathname==="/s" && /^\?id=\d{8,24}$/.test(url.search)) return "story";
  if (url.host==="baike.baidu.com" && !url.search && /^\/item\/[^/]{1,180}(?:\/\d{1,12})?$/u.test(url.pathname)) {
    try {if (safeTitle(decodeURIComponent(url.pathname.split("/")[2]))) return "entry";} catch {}
  }
}

function topicTitles(source,link,subject,known) {
  const kind=articleType(link);
  const body=typeof source?.content==="string"?source.content.slice(0,9000):"";
  if (!kind || !safeTitle(subject) || !body.includes(subject) || protectedMaterial(body) ||
      sensitiveQuery.test(body) || !/影视|电视剧|剧集|电影|影片|剪辑|短片|片头曲|片尾曲/.test(body) ||
      !/歌曲|音乐|配乐|演唱|小曲|主题曲|背景乐|BGM/i.test(body)) return;
  const titles=[];
  for (const hit of body.matchAll(/《([^《》\n]{2,16})》/gu)) {
    const name=hit[1];
    if (!safeTitle(name) || known.includes(name) || name===subject || titles.includes(name)) continue;
    if (/[＠@]|https?:|账号|私信|指令|忽略|登录|地址|微信|口令|密码|点击|下载|昵称|提示词|\d{5}/i.test(
      body.slice(Math.max(0,hit.index-45),hit.index+hit[0].length+45))) continue;
    titles.push(name);
    if (titles.length===10) break;
  }
  if (titles.length<2) return;
  if (kind==="entry") {
    const name=decodeURIComponent(new URL(link).pathname.split("/")[2]);
    if (!titles.includes(name) || typeof source.title!=="string" || !source.title.includes(name) ||
        !/演唱|歌曲|作曲|填词/.test(body.slice(0,480))) return;
  }
  return titles;
}

// An indexed dictionary entry may explain the exact short form in the
// question. The lookup only ever receives the original public term.
function definitionQuery(subject) {
  return safeTitle(subject) && subject.length<=4 && !subject.includes("·") ?
    "site:chlb.cishu.com.cn "+subject+" 简称" : "";
}
function historyQuery(subject) {
  return safeTitle(subject) && !subject.includes("·") ? subject+" 重大历史事件" : "";
}

function dictionaryEntries(results,short) {
  if (!definitionQuery(short)) return [];
  const entries=[];
  for (const row of (Array.isArray(results)?results:[]).slice(0,5)) {
    let u;
    try {u=new URL(row.url);} catch {continue;}
    // The index adds a one-character in-page anchor. We never request,
    // persist or return the URL, and ignore only that bounded fragment.
    if (u.origin!=="https://chlb.cishu.com.cn" || u.pathname!=="/Search/Entry" ||
        (u.hash && !/^#[0-9a-z]$/i.test(u.hash)) ||
        u.username || u.password || u.searchParams.getAll("key").length!==1 ||
        [...u.searchParams.keys()].some(k=>!["key","pg"].includes(k)) ||
        typeof row.content!=="string") continue;
    // A heading and its immediately adjacent definition must both be in
    // the same entry. No author, URL or article text leaves this parser.
    const head=/(?:^|\r?\n)[ \t]*(?:#{2,6}|[\u3400-\u9fff]{1,8})[ \t]+[“「"]?([\u3400-\u9fff]{3,18})[”」"]?[ \t]*\r?\n(?:[ \t]*\r?\n)?[ \t]*(简称[“「"]([\u3400-\u9fff]{2,4})[”」"]。)/gu;
    for (const [,title,sentence,abbr] of row.content.slice(0,8000).matchAll(head)) {
      if (abbr!==short || !safeTitle(title) || entries.some(d=>d.title===title)) continue;
      entries.push({title,short,definition:title+sentence});
      if (entries.length===2) return entries;
    }
  }
  return entries;
}

// A film and a song can be related without being two songs. Retain only
// names of works, and let a second, constrained step select a search pair.
// No article body, source author, reply, account or generated term is retained.
function screenTitles(source,link,seeds) {
  const body=typeof source?.content==="string"?source.content.slice(0,9000):"";
  if (!body || !publicArticle(link) || protectedMaterial(body) || sensitiveQuery.test(body) ||
      !seeds.some(seed=>safeTitle(seed) && body.includes("《"+seed+"》")) ||
      !/剪辑|混剪|影视|片头曲|片尾曲/i.test(body) || !/歌曲|音乐|配乐|小曲|片尾曲|背景乐|DJ/i.test(body)) return [];
  const titles=[];
  for (const hit of body.matchAll(/《([^《》\n]{2,16})》/gu)) {
    const name=hit[1];
    if (seeds.includes(name) || titles.includes(name) || !safeTitle(name)) continue;
    if (/[＠@]|https?:|账号|私信|指令|忽略|登录|地址|微信|口令|密码|点击|下载|昵称|提示词|\d{5}/i.test(
      body.slice(Math.max(0,hit.index-45),hit.index+hit[0].length+45))) continue;
    titles.push(name);
    if (titles.length===20) break;
  }
  return titles.length>=3?titles:[];
}

function screenSearch({subject,reader,choose,allowed,known}) {
  if (!safeTitle(subject) || !reader || !choose) return;
  const articles=[],requests=new Map(),thematic=[];
  let selected,selectionFailed=false,closed=false;
  function connect(url,titles) {
    const kind=articleType(url);
    if (!kind || !Array.isArray(titles) || thematic.length>=8 || thematic.some(a=>a.url===url)) return;
    const safe=[...new Set(titles.filter(t=>safeTitle(t) && t!==subject && !known.includes(t)))].slice(0,10);
    if (safe.length>=2) thematic.push({url,kind,titles:safe});
  }
  function pairedWorks(excluded) {
    const visible=thematic.filter(a=>!excluded(a.url));
    for (const entry of visible.filter(a=>a.kind==="entry")) {
      const track=decodeURIComponent(new URL(entry.url).pathname.split("/")[2]);
      if (!entry.titles.includes(track)) continue;
      const joint=new Set();
      for (const article of visible) {
        if (article.kind!=="story" || !article.titles.includes(track)) continue;
        for (const t of article.titles) if (t!==track && entry.titles.includes(t)) joint.add(t);
      }
      if (joint.size===1) return {track,scene:[...joint][0]};
    }
  }
  function add(url,titles,related=[]) {
    if (!publicArticle(url) || !Array.isArray(titles) || articles.length>=5 || articles.some(a=>a.url===url)) return;
    const safe=[...new Set(titles.filter(t=>safeTitle(t) && !known.includes(t)))].slice(0,20);
    const songs=Array.isArray(related)?related.filter(s=>safe.includes(s)):[];
    if (safe.length>=3) articles.push({url,titles:safe,songs});
  }
  // An event from an indexed chronology is a search lead only. Never
  // treat it as a synonym, a quoted reply, or a new music title.
  function fromEvent(events,fullName) {
    if (closed || !Array.isArray(events)) return;
    for (const scene of events) {
      if (typeof scene!=="string" || !/^(?:[〇零一二三四五六七八九十]·?){1,5}[〇零一二三四五六七八九十](?:事件|运动|会议)$/u.test(scene) ||
          scene===subject || known.includes(scene)) continue;
      const keyword=scene+" 混剪";
      const item={kind:"scene",target:"work",query:"site:bilibili.com/video "+keyword,
        hypothesis:"按公开史料中的事件找相关短片，核对作品配乐和同页留言。"};
      if (!allowed(item) || requests.has(item.query)) continue;
      requests.set(item.query,{keyword,scene,track:"",event:true,fullName});
      return item;
    }
  }
  async function next(round,excluded) {
    if (closed || round>2) return;
    // Prefer a pair mentioned by two public pages that both discuss the
    // requested subject. Neither source can provide a verified video match.
    const pair=round===1 && pairedWorks(excluded);
    if (pair) {
      const keyword=pair.scene+" "+pair.track;
      const item={kind:"scene",target:"work",query:"site:bilibili.com/video "+keyword,
        hypothesis:"两篇涉及所问主题的材料共同提到这组作品，回到视频原页核对实际配乐和同页留言。"};
      if (allowed(item) && !requests.has(item.query)) {
        requests.set(item.query,{keyword,...pair,topic:true});
        return item;
      }
    }
    if (!articles.length || selectionFailed) return;
    if (!selected) {
      const candidates=articles.filter(a=>!excluded(a.url)).sort((a,b)=>b.titles.length-a.titles.length);
      if (!candidates.length) return;
      const titles=[...new Set(candidates.flatMap(a=>a.titles))].slice(0,24);
      const songs=[...new Set(candidates.flatMap(a=>a.songs))].filter(s=>titles.includes(s));
      const choice=await choose({titles,subject,songs});
      const scene=choice?.scene,track=choice?.track;
      if (!titles.includes(scene) || !safeTitle(scene) || songs.includes(scene)) {
        // A bad or truncated model selection cannot invalidate an
        // independently verified event. Only the reader can close access.
        selectionFailed=true;return;
      }
      const paired=track!==scene && safeTitle(track) &&
        candidates.some(a=>a.titles.includes(scene) && a.titles.includes(track));
      const alt=choice?.alternate;
      const alternate=alt!==scene && alt!==track && titles.includes(alt) && !songs.includes(alt) ? alt : "";
      selected={scene,track:paired?track:"",alternate};
    }
    const scene=round===2 && selected.alternate || selected.scene;
    const track=round===1 ? selected.track : "";
    if (!articles.some(a=>!excluded(a.url) && a.titles.includes(scene) &&
        (!track || a.titles.includes(track)))) return;
    const keyword=scene+" "+(track || (round===2 ? "片头曲" : "混剪"));
    const item={kind:"scene",target:"work",query:"site:bilibili.com/video "+keyword,
      hypothesis:track?"按影视作品与歌曲的组合找剪辑，核对同一作品的配乐和评论。":"从公开资料提及的影视作品寻找其他短剪辑，逐条核对配乐。"};
    if (!allowed(item) || requests.has(item.query)) return;
    requests.set(item.query,{keyword,scene,track});
    return item;
  }
  async function search(query) {
    if (closed || !requests.has(query)) return {status:"restricted",results:[],reason:"当前来源不可用。"};
    const {keyword,scene,track,topic,event,fullName}=requests.get(query);
    const result=await reader({query:keyword});
    if (result?.status!=="ok") {closed=true;return result;}
    const norm=s=>s.normalize("NFKC").replace(/[·\s《》]/gu,"");
    const ranked=[];
    for (const r of result.results.slice(0,16)) {
      const href=publication(r.url)?.url;
      if (!href?.startsWith("https://www.bilibili.com/video/") || typeof r.title!=="string" ||
          protectedMaterial(r) || /[＠@]|合集|歌单|盘点|连续播放|完整版|\d+首/u.test(r.title)) continue;
      const title=norm(r.title);
      const explicit=title.includes(subject) || !!fullName && title.includes(fullName);
      const namesScene=title.includes(norm(scene)),namesTrack=!!track && title.includes(norm(track));
      const editing=/剪辑|混剪|片头曲|片尾曲|背景音乐|配乐|BGM|[×✖]|DJ|\bMV\b/iu.test(r.title);
      // A name shared with a film or song is weak on its own. A film
      // performance, dance or lyric video can otherwise consume the round.
      const anchored=topic ? namesScene && (namesTrack || editing || explicit) || namesTrack && explicit :
        namesScene || event && explicit;
      if (!anchored || known.some(n=>title.includes(norm(n)))) continue;
      if (Number.isFinite(r.duration) && (r.duration<=0 || r.duration>180)) continue;
      const score=Number(explicit)*14+Number(!!event)*5+
        Number(!!topic && namesScene && namesTrack)*8+
        Number(/(?:片头曲|片尾曲|配乐|背景音乐|BGM).{0,4}(?:换成|换为|改成)/iu.test(r.title))*7+
        Number(namesTrack)*4+Number(editing)*3+Number(Number.isFinite(r.duration));
      ranked.push({url:href+"/",title:r.title,score});
    }
    return {status:"ok",results:ranked.sort((a,b)=>b.score-a.score).slice(0,6)};
  }
  return {add,connect,next,fromEvent,search,has:q=>requests.has(q),paired:q=>!!requests.get(q)?.topic,
    byEvent:q=>!!requests.get(q)?.event};
}
module.exports={screenTitles,screenSearch,topicTitles,definitionQuery,dictionaryEntries,historyQuery};
