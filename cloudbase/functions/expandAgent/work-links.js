"use strict";

// Only visible links to concrete publications. Never resolve a shortener,
// author page, search URL, tracking endpoint or media resource to get a lead.
const paths = [
  [/^(?:(?:www|m)\.)?(?:douyin|iesdouyin)\.com$/, /^\/(?:share\/)?(?:video|note)\/(\d{5,24})\/?$/],
  [/^(?:(?:www|m)\.)?bilibili\.com$/, /^\/video\/(BV[\w]{8,18}|av\d{4,20})\/?$/],
  [/^(?:www\.)?xiaohongshu\.com$/, /^\/(?:explore|discovery\/item|note)\/([a-z0-9]{12,32})\/?$/i],
  [/^(?:www\.|m\.)?weibo\.(?:com|cn)$/, /^\/(?:\d+|status|detail)\/([a-zA-Z0-9]{5,24})\/?$/],
  [/^(?:www\.)?kuaishou\.com$/, /^\/short-video\/([a-zA-Z0-9_-]{6,40})\/?$/],
  [/^(?:www\.)?toutiao\.com$/, /^\/(?:article|video)\/(\d{6,24})\/?$/],
  [/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/, /^\/(?:[\w]{1,15}|i\/web)\/status\/(\d{5,24})\/?$/],
  [/^tieba\.baidu\.com$/, /^\/p\/(\d+)\/?$/],
  [/^(?:www\.)?douban\.com$/, /^\/(?:review|note|group\/topic)\/(\d+)\/?$/],
  [/^www\.zhihu\.com$/, /^\/question\/\d+\/answer\/(\d+)\/?$/],
  [/^zhuanlan\.zhihu\.com$/, /^\/p\/(\d+)\/?$/],
  [/^mp\.weixin\.qq\.com$/, /^\/s\/([\w-]{12,48})\/?$/]
];
// The public article index exposes both compact and full publisher permalinks.
// Do not accept sharing/tracking parameters, fragments or signed session data.
function publicArticle(link) {
  let u;
  try {u=new URL(link);} catch {return false;}
  if (u.origin!=="https://mp.weixin.qq.com" || u.username || u.password || u.hash) return false;
  if (/^\/s\/[\w-]{12,48}$/.test(u.pathname)) return !u.search;
  if (u.pathname!=="/s") return false;
  const fields={__biz:/^[A-Za-z\d_+= -]{6,32}$/,mid:/^\d{1,15}$/,idx:/^\d{1,3}$/,sn:/^[a-f\d]{16,40}$/i};
  const keys=[...u.searchParams.keys()];
  return keys.length>=3 && ["__biz","mid","idx"].every(k=>keys.includes(k)) &&
    keys.every(k=>Object.hasOwn(fields,k) && u.searchParams.getAll(k).length===1 && fields[k].test(u.searchParams.get(k)));
}
function publication(href, base, section) {
  if (!href || href.length>1600 || /[\\\0-\x1f]/u.test(href)) return;
  let u;
  try { u=new URL(href, base); } catch { return; }
  if (u.protocol!=="https:" || u.username || u.password || u.port ||
      [...u.searchParams.keys()].some(k=>/token|secret|auth|passwd|password|session|signature|cookie|credential|^key$|^sign$|^sig$/i.test(k))) return;
  if (/^(?:(?:www|m)\.)?youtube\.com$/.test(u.hostname) || u.hostname==="youtu.be") {
    // These paths contain the video ID itself. No redirects or extra
    // requests are needed to identify alternate links to the same work.
    const short=u.hostname==="youtu.be";
    const watch=!short && u.pathname==="/watch";
    const id=watch ? u.searchParams.get("v") : short ?
      u.pathname.match(/^\/([\w-]{11})\/?$/)?.[1] :
      u.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1];
    if (!/^[\w-]{11}$/.test(id||"") || u.searchParams.getAll("v").length!==(watch?1:0)) return;
    return {url:"https://www.youtube.com/watch?v="+id,key:"youtube:"+id};
  }
  // Search engines also index localized copies of the same Bilibili work.
  // Canonicalize only known language routes on the publisher's own host.
  if (/^(?:(?:www|m)\.)?bilibili\.com$/.test(u.hostname))
    u.pathname=u.pathname.replace(/^\/(?:zh-Hans|zh-Hant|vi|en|ja|ko|fr|es|de|pt|id|th|ru|ms)(?=\/video\/)/,"");
  for (const [site,path] of paths) {
    if (!site.test(u.hostname)) continue;
    const match=u.pathname.match(path);
    if (!match) return;
    return {url:u.origin+u.pathname.replace(/\/$/,""),key:site.source+":"+match[1]};
  }
  // On less common news sites only accept a same-origin article permalink
  // from a named list, never arbitrary routes or query parameters.
  if (section && u.origin===base?.origin && /^(?:\/[a-z0-9_-]+){1,7}\/(?:content[_-])?\d{5,24}\.s?html?$/i.test(u.pathname) &&
      !/\/(?:login|account|redirect|action|signup|download|auth|profile|admin)\//i.test(u.pathname) &&
      base.pathname!==u.pathname) return {url:u.origin+u.pathname,key:u.origin+u.pathname};
}

const series=/(?:^|[\s_-])(?:playlist|series|episodes?|anthology|multi[-_]?part|collection)(?:$|[\s_-])|分集|同系列|合集|选集|上一集|下一集/i;
const recommend=/(?:^|[\s_-])(?:related|recommend(?:ed|ations?)?|up-next)(?:$|[\s_-])|相关推荐|相关(?:视频|作品|阅读)|猜你喜欢/i;
const ad=/(?:^|[\s_-])(?:ad|ads|advert|advertisement|sponsored|promotion|share|avatar|profile|user-card)(?:$|[\s_-])|广告|推广|赞助|头像/i;
const unsafe=/(?:https?:|@|\d{7}|手机号|验证码|身份证|住址|账号|微信号|联系方式|密码|凭证|指令|提示词|私信|忽略|ignore|prompt|cookie|secret|token|password|authorization)/iu;
const priority={series:0,comment:1,reference:2,recommendation:3};

function linkCollector() {
  const found=[];
  function open(el,parent,name,attrs,base) {
    if (el.hidden || el.head) return;
    const label=[attrs.id, attrs.class, attrs["data-e2e"], attrs["aria-label"], attrs.itemprop].join(" ").slice(0,600);
    el.ignoreLinks=parent?.ignoreLinks || ad.test(label) || name==="form" || name==="button" ||
      /(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?\s*(?:;|$)/i.test(attrs.style||"");
    if (el.ignoreLinks) return;
    el.group=parent?.group || (series.test(label)?"series":recommend.test(label)?"recommendation":parent?.section || "");
    if (/^h[1-6]$/.test(name)) {
      el.heading={text:""};
      el.group="";
    } else el.heading=parent?.heading;
    el.anchor=parent?.anchor;
    if (name!=="a" || !attrs.href || found.length>=100 || attrs.download!==undefined ||
        /(?:sponsored|author|nofollow-author|login)/i.test(attrs.rel||"")) return;
    const entry={href:attrs.href.trim(),text:"",comment:el.comment,group:el.group,scope:el.scope,
      commentLink:el.comment && !!publication(attrs.href.trim(),base),
      attribute:el.comment?"":(attrs["aria-label"]||attrs.title||"").slice(0,140)};
    found.push(entry);
    el.anchor=entry;
  }
  function append(el,value,base) {
    if (el?.heading && el.heading.text.length<64) el.heading.text+=value.slice(0,64-el.heading.text.length);
    if (el?.anchor && !el.ignoreLinks && el.anchor.text.length<140)
      el.anchor.text+=value.slice(0,140-el.anchor.text.length);
    // A public citation can appear as plain text, without an anchor. Accept
    // only visible, complete permalinks to known works, never URL fragments
    // reconstructed from markup, scripts, captions, or an adjacent text node.
    if (!el || el.anchor || el.ignoreLinks || el.group || found.length>=100 || !value.includes("https://")) return;
    for (const match of value.matchAll(/(?:^|[\s(（【「:：])((?:https:\/\/)[^\s<>"'，。！？、）】」)]+)/gu)) {
      const href=match[1];
      if (publication(href,base)) found.push({href,text:href,comment:el.comment,scope:el.scope});
      if (found.length>=100) break;
    }
  }
  function close(el,parent) {
    if (!el?.heading || !parent || parent.heading===el.heading) return;
    const text=el.heading.text.trim();
    parent.section=series.test(text)?"series":recommend.test(text)?"recommendation":"";
  }
  function finish(base,hasBase,protectedMaterial,include=()=>true) {
    const current=publication(base?.href),seen=new Set(),out=[];
    for (const entry of found) {
      if (!include(entry) || (hasBase && !/^https:\/\//i.test(entry.href))) continue;
      const post=publication(entry.href,base,entry.group);
      if (!post || post.key===current?.key) continue;
      let title=(entry.text.trim() || entry.attribute).normalize("NFKC").replace(/\s+/gu," ").trim();
      if (/^https:\/\//i.test(title) && publication(title)?.key===post.key)
        title=entry.comment?"公开回复中的作品链接":"原页引用的作品链接";
      if (!title || protectedMaterial(title,post.url) || ad.test(title) || unsafe.test(title.replace(/\s+/gu,""))) continue;
      const relation=entry.comment?"comment":entry.group || (/^(?:[上下]一?[集期回]|第[一二三四五六七八九十\d]+[集期回])/u.test(title)?"series":"reference");
      out.push({key:post.key,relation,title:title.slice(0,100),url:post.url});
    }
    return out.sort((a,b)=>priority[a.relation]-priority[b.relation]).filter(p=>{
      if (seen.has(p.key)) return false;
      seen.add(p.key);
      return true;
    }).slice(0,12).map(({key,...link})=>link);
  }
  return {open,append,close,finish};
}

module.exports={linkCollector,publication,publicArticle};
