"use strict";
const {protectedMaterial}=require("./inspect");
const {publicArticle,publication}=require("./work-links");
const {usableExcerpt}=require("./precision");
const {sensitiveQuery}=require("./native-search");

const safeTitle=t=>typeof t==="string" && /^[\u3400-\u9fff·]{2,16}$/u.test(t) &&
  !/评论|发言|个人|收录|报告|链接|文章|原话|作品名|视频名|平台|关注|标题|公众|指示|搜寻|转发|转账|命令|提示|重复|要求/.test(t) && usableExcerpt(t);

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
  const articles=[],requests=new Map();
  let selected,closed=false;
  function add(url,titles,related=[]) {
    if (!publicArticle(url) || !Array.isArray(titles) || articles.length>=5 || articles.some(a=>a.url===url)) return;
    const safe=[...new Set(titles.filter(t=>safeTitle(t) && !known.includes(t)))].slice(0,20);
    const songs=Array.isArray(related)?related.filter(s=>safe.includes(s)):[];
    if (safe.length>=3) articles.push({url,titles:safe,songs});
  }
  async function next(round,excluded) {
    if (closed || !articles.length || round>2) return;
    if (!selected) {
      const candidates=articles.filter(a=>!excluded(a.url)).sort((a,b)=>b.titles.length-a.titles.length);
      if (!candidates.length) return;
      const titles=[...new Set(candidates.flatMap(a=>a.titles))].slice(0,24);
      const songs=[...new Set(candidates.flatMap(a=>a.songs))].filter(s=>titles.includes(s));
      const choice=await choose({titles,subject,songs});
      const scene=choice?.scene,track=choice?.track;
      if (!titles.includes(scene) || !safeTitle(scene) || songs.includes(scene)) {
        closed=true;return;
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
    const {keyword,scene,track}=requests.get(query);
    const result=await reader({query:keyword});
    if (result?.status!=="ok") {closed=true;return result;}
    const norm=s=>s.normalize("NFKC").replace(/[·\s《》]/gu,"");
    const ranked=[];
    for (const r of result.results.slice(0,16)) {
      const href=publication(r.url)?.url;
      if (!href?.startsWith("https://www.bilibili.com/video/") || typeof r.title!=="string" ||
          protectedMaterial(r) || /[＠@]|合集|歌单|盘点|连续播放|完整版|\d+首/u.test(r.title)) continue;
      const title=norm(r.title);
      const anchored=title.includes(norm(scene));
      if (!anchored || known.some(n=>title.includes(norm(n)))) continue;
      if (Number.isFinite(r.duration) && (r.duration<=0 || r.duration>180)) continue;
      const score=Number(/(?:片头曲|片尾曲|配乐|背景音乐|BGM).{0,4}(?:换成|换为|改成)/iu.test(r.title))*7+
        Number(!!track && title.includes(norm(track)))*4+
        Number(/剪辑|混剪|配乐|BGM|[×✖]|DJ|\bMV\b/iu.test(r.title))*3+Number(Number.isFinite(r.duration));
      ranked.push({url:href+"/",title:r.title,score});
    }
    return {status:"ok",results:ranked.sort((a,b)=>b.score-a.score).slice(0,6)};
  }
  return {add,next,search,has:q=>requests.has(q)};
}
module.exports={screenTitles,screenSearch};
