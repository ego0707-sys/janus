"use strict";

const { validQuery, validWork } = require("../functions/expandAgent/browser");
const { unsafeExcerpt } = require("./vision");
const root = "https://www.douyin.com";

// Optional local integration diagnostics. No page text, attributes, URLs,
// selectors supplied by the page, or account-related values leave the tab.
function structure() {
  const count = selector => Math.min(999,document.querySelectorAll(selector).length);
  return {
    ready:["loading","interactive","complete"].includes(document.readyState) ? document.readyState : "unknown",
    nodes:count("*"), frames:count("iframe"), markers:count("[data-e2e]"),
    anchors:count("a[href]"), videoLinks:count('a[href*="/video/"]'), noteLinks:count('a[href*="/note/"]'),
    modalLinks:count('a[href*="modal_id="]'),
    waterflowItems:count('[id*="waterflow_item_"],[id*="waterfall_item_"]'),
    workMarkers:count('[data-aweme-id],[data-video-id],[data-note-id]'),
    areaLists:count('#area-list,.area-list,[data-e2e="area-list"]'),
    roots:count('#search-content-area,#search-result-container,[data-e2e="search-list"],[data-e2e="search-result"]'),
    cards:count('[data-e2e="search-card"],[data-e2e="search-video-card"],[data-e2e="search-result-item"]'),
    searchMarkers:count('[data-e2e*="search"]'), lists:count("ul"), items:count("li"),
    dialogs:count('[role="dialog"]'), busy:count('[aria-busy="true"],[role="progressbar"]'),
    headings:count("h1"), videos:count("video"), galleries:count('[data-e2e*="gallery"],[data-e2e*="carousel"],[data-e2e*="note-image"],.swiper-wrapper'),
    commentImages:count('[data-e2e*="comment-image"],[data-e2e*="comment-pic"]'),
    descriptions:count('[data-e2e="video-desc"],[data-e2e="note-desc"],[data-e2e="video-description"]'),
    playerContainers:count('[data-e2e="player-container"],.xgplayer'),
    workTimes:count('[data-e2e="detail-video-publish-time"],[data-e2e="video-publish-time"]'),
    commentLists:count('[data-e2e="comment-list"],[data-e2e="comment-container"],#comment-list'),
    commentRows:count('[data-e2e="comment-item"],[data-e2e="comment-reply-item"]')
  };
}

// Runs in the isolated page. Read rendered nodes only. Never inspect app state,
// request payloads, cookies, account widgets, hidden data or the whole body.
function readPage({ url, search, bodyOnly, reveal, modalId, musicQuery, limit = 3, excludeIds = [], scrollSearch,
  visual, nextImage, imageOffset = 0, commentsOnly = false, covers = false, explore = false, includeLinks = false,
  advanceComments = false, expectedBody, commentLimit = 10 }) {
  const all = (node, selector) => Array.from(node.querySelectorAll(selector));
  const shown = el => !el.closest('[hidden],[aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({ visibilityProperty:true, opacityProperty:true })) &&
    el.getClientRects().length > 0;
  const visible = (el, selector) => all(el, selector).filter(shown);
  const series = '[data-e2e*="series"],[data-e2e*="collection"],[data-e2e*="episode"],[data-e2e*="mix-list"],[data-e2e*="playlist"],[aria-label="合集"],[aria-label="选集"],.series,.playlist,.collection,#video-collection';
  const recommendation = '[data-e2e*="recommend"],[data-e2e*="related"],#related-video,.recommend,.related,[aria-label="相关推荐"],[aria-label="相关视频"]';
  const ad = '[data-e2e*="advert"],[data-e2e="ad"],[data-e2e*="promotion"],[data-e2e*="sponsor"],[data-ad],[class*="advert"],.ad,[aria-label*="广告"]';
  const excluded = series + "," + recommendation + "," + ad + ',[data-e2e*="suggest"],[data-e2e*="sidebar"],aside,nav';
  const identity = 'a[href*="/user/"],[data-e2e*="user"],[data-e2e*="author"],[data-e2e*="nickname"],[data-e2e*="mention"],[data-e2e*="avatar"],[class*="avatar"],.nickname,.user-name';
  const skip = identity + "," + ad + ',[hidden],[aria-hidden="true"],button,script,style,svg';
  const links = 'a[href*="/video/"],a[href*="/note/"]';
  const nested = links + ',[data-e2e="comment-item"],[data-e2e="comment-reply-item"],[data-e2e="comment-time"],[data-e2e="comment-list"]';
  const text = (element, size, linkTitle = false, comment = false) => {
    if (!element || element.closest(identity)) return "";
    // Keep a contiguous excerpt instead of splicing a quote across a mention.
    const parts = [""];
    function walk(node) {
      if (node.nodeType === 3) {
        if (comment && !commentTextVisible(node)) parts.push("");
        else parts[parts.length-1] += node.nodeValue;
      }
      else if (node.nodeType === 1) {
        if (node.matches(skip) || (comment && node!==element && node.matches(commentMeta+","+item+","+commentLevel)) ||
            (node !== element && (node.matches(nested) ||
            (!linkTitle && node.matches(series+","+recommendation)))) ||
            (node.checkVisibility && !node.checkVisibility({visibilityProperty:true,opacityProperty:true}))) parts.push("");
        else if (node.tagName === "BR") parts[parts.length-1] += "\n";
        else for (const child of node.childNodes) walk(child);
      }
    }
    walk(element);
    if (linkTitle && parts.some(part => /@|https?:|\d{7}|广告|推广|赞助|扫码|私信|抖音号|微信号|联系方式|手机号|验证码|身份证|住址|账号|密码|凭证|真实姓名|家庭地址|户籍|个人隐私|开盒|人肉搜索|裸照|私密照|提示词|指令|ignore|prompt|bearer|cookie|secret|token|sessionid|authorization|\b[A-Za-z0-9_-]{30,}\b/i
      .test(part.normalize("NFKC").replace(/[\s-]/gu,"")))) return;
    return parts.flatMap(p => p.split(/[\w.+-]*[@＠][^\s，。！？、]+|(?:抖音号|微信号|手机号|账号)\s*[:：]?\s*[\w-]+|[0-9０-９]{7,}/))
      .map(p => p.trim()).reduce((a,b) => a.length >= b.length ? a : b,"").slice(0,size);
  };
  if (location.origin + location.pathname !== url) return { state:"mismatch" };
  const gate = visible(document,'[role="dialog"],[data-e2e="login-guide"],[data-e2e="empty-state"],.error-page')
    .filter(el => !all(el,'[data-e2e="video-desc"],[data-e2e="note-desc"],[data-e2e="comment-list"]').length)
    .map(el => text(el, 180)).join(" ");
  const login = /扫码登录|登录后(?:才(?:能|可)?|即可|可|方可|继续)?(?:查看|浏览|搜索|解锁|使用搜索)|请先登录|登录查看更多(?:作品|内容|搜索结果)/;
  const empty = /暂(?:无|未找到)(?:相关)?(?:作品|内容|搜索结果)|(?:未|没有|没)找到相关(?:作品|内容|结果)|没有搜到相关/;
  const challenge = /安全验证|拖动滑块|完成验证|访问过于频繁|操作过于频繁|请完成下列验证|请(?:输入|填写)验证码/;
  if (visible(document,'#captcha_container,#verifycenter,[id*="captcha"],[class*="captcha_verify"],iframe[src*="captcha"],[data-e2e="verify"]').length ||
      challenge.test(gate)) return { state:"challenge" };
  // The current search wall is an inline article, not a dialog. Only
  // inspect its visible heading, never the QR code or account controls.
  if (visible(document,"#douyin_login_comp_flat_panel_title")
    .some(el=>el.closest("#douyin_login_comp_flat_panel") && login.test(text(el,80)))) return {state:"login"};
  // The official video page mounts a login article without role="dialog".
  // Check its presence only, never inspect the login form or its contents.
  if (visible(document,'#login-pannel,#login-panel,article[id*="login"],[data-e2e="login-modal"],[data-e2e="login-panel"],iframe[src*="login"]').length ||
      login.test(gate)) return { state:"login" };
  // The player can be a wide box containing a portrait frame. Its side
  // panels and letterbox bars are not part of the work. Resolve the visible
  // media rectangle from layout only, without touching src, canvas or audio.
  const mediaBox = el => {
    const box = el.getBoundingClientRect();
    if (typeof getComputedStyle !== "function") return box;
    const style = getComputedStyle(el);
    const inset = side => (parseFloat(style["border"+side+"Width"]) || 0) + (parseFloat(style["padding"+side]) || 0);
    let left = box.left + inset("Left"), top = box.top + inset("Top");
    let width = box.right - inset("Right") - left, height = box.bottom - inset("Bottom") - top;
    if (!(width > 0 && height > 0)) return;
    if (["contain","scale-down","none"].includes(style.objectFit)) {
      const w = el.videoWidth || el.naturalWidth, h = el.videoHeight || el.naturalHeight;
      const ratio = style.objectFit==="none" ? 1 :
        Math.min(width/w,height/h,style.objectFit==="scale-down" ? 1 : Infinity);
      const pos = style.objectPosition.split(" ");
      if (pos.length!==2 || !pos.every(p=>/^\d+(?:\.\d+)?%$/.test(p) && parseFloat(p)<=100)) return;
      left += Math.max(0,width-w*ratio) * parseFloat(pos[0])/100;
      top += Math.max(0,height-h*ratio) * parseFloat(pos[1])/100;
      width = Math.min(width,w*ratio);
      height = Math.min(height,h*ratio);
    }
    return {left,top,width,height,right:left+width,bottom:top+height};
  };
  // Clip only media visible in the current viewport. Reject account controls,
  // overlays, partly covered pictures, tiny icons and background slides.
  // aria-hidden and pointer-events:none alone do not hide pixels.
  const blockers = (visual || covers) && all(document,identity + ',[role="dialog"],iframe,input,textarea,[contenteditable="true"],[data-e2e*="login"],[data-e2e*="captcha"],[class*="qrcode"],[data-e2e*="qr-code"],[aria-label*="二维码"]')
    .filter(node => node.getClientRects().length && (!node.checkVisibility || node.checkVisibility({visibilityProperty:true,opacityProperty:true})))
    .map(node => node.getBoundingClientRect());
  const clip = (el,owner) => {
    if (!el.getBoundingClientRect || !document.elementFromPoint ||
        el.closest('[data-e2e*="emoji"],[data-e2e*="avatar"],[class*="emoji"],[class*="badge"],[data-e2e*="logo"]')) return;
    const box = mediaBox(el);
    if (!box) return;
    let x = Math.max(0,Math.ceil(box.left)), y = Math.max(0,Math.ceil(box.top));
    let right = Math.min(innerWidth,Math.floor(box.right)), bottom = Math.min(innerHeight,Math.floor(box.bottom));
    const intersects = r => r.left < right && r.right > x && r.bottom > y && r.top < bottom;
    // Keep an unobstructed central crop when a known player or card
    // control covers a narrow edge. Never hide controls or capture them.
    const controls = 'xg-controls,.xgplayer-controls,[data-e2e="video-switch-prev-arrow"],[data-e2e="video-switch-next-arrow"],[data-e2e="video-duration"],[data-e2e="search-video-duration"],[data-e2e="search-card-duration"]';
    for (const control of owner ? visible(owner,controls) : []) {
      const r=control.getBoundingClientRect();
      if (!intersects(r)) continue;
      if (r.top >= bottom-box.height*.25) bottom = Math.floor(r.top);
      else if (r.bottom <= y+box.height*.25) y = Math.ceil(r.bottom);
      else if (r.left >= right-box.width*.25) right = Math.floor(r.left);
      else if (r.right <= x+box.width*.25) x = Math.ceil(r.right);
      else return;
    }
    const width = right - x, height = bottom - y;
    if (width < 64 || height < 48 || width * height < .75 * box.width * box.height) return;
    if ((width===innerWidth && height===innerHeight) || blockers.some(intersects)) return;
    for (const i of [.05,.25,.5,.75,.95]) for (const j of [.05,.25,.5,.75,.95]) {
      if (document.elementFromPoint(x+i*width,y+j*height) !== el) return;
    }
    return {x,y,width,height};
  };
  const isPhoto = el => el.complete && el.naturalWidth >= 64 && el.naturalHeight >= 48;
  if (search) {
    const roots = '#search-content-area,#search-result-container,[data-e2e="search-result"],[data-e2e="search-list"],[data-e2e="search-video-list"],#area-list,.area-list,[data-e2e="area-list"]';
    const cardSelector = '[data-e2e="search-card"],[data-e2e="search-video-card"],[data-e2e="search-result-item"],[data-e2e="search-note-card"]';
    if (modalId) {
      const note = visible(document,'a[href*="/note/"]').some(a =>
        ["/note/"+modalId,location.origin+"/note/"+modalId].includes(a.getAttribute("href").split(/[?#]/)[0]));
      return {state:"modal",note};
    }
    if (empty.test(gate)) return {state:"empty"};
    const cards = [], seen = new Set(excludeIds);
    const excludedCard = excluded + "," + identity + ',[role="dialog"],form,header,footer,[data-e2e*="comment"],[class*="qrcode"],[data-e2e*="qr-code"],[aria-label*="二维码"]';
    let tail, nextRow, loading = false;
    // Only one rendered photo/preview in the same card may be attached to a
    // work. Never follow the thumbnail URL, read image metadata or use alt
    // text as OCR. A title/URL can still be useful when the cover is unsafe.
    const addCard = (link, owner, anchors=[]) => {
      const title = visible(owner,'[data-e2e="search-title"],[data-e2e="search-card-desc"],[data-e2e="video-desc"],[data-e2e="note-desc"]')
        .find(node => !node.closest(excludedCard));
      const card = {url:link,title:text(title,100,true) || ""};
      cards.push(card);
      if (!covers || owner.closest(excludedCard)) return;
      const workId = link.split("/").pop();
      const images = [];
      for (const el of visible(owner,"img,video")) {
        if (el.closest(excludedCard + ",button") || (el.closest("a") && !anchors.includes(el.closest("a")))) continue;
        if (["data-aweme-id","data-video-id","data-note-id","data-item-id"].some(attr => {
          const ref = el.closest("[" + attr + "]");
          return ref && ref.getAttribute(attr) !== workId;
        })) continue;
        const marker = el.closest('[id*="waterflow_item_"],[id*="waterfall_item_"]');
        if (marker && !["waterflow_item_"+workId,"waterfall_item_"+workId].includes(marker.getAttribute("id"))) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 60) continue;
        if (rect.top >= innerHeight || (rect.top > 0 && rect.bottom > innerHeight + rect.height/4)) {
          nextRow ||= el;
          continue;
        }
        if (el.tagName==="VIDEO" ? el.readyState < 2 || el.seeking || el.videoWidth < 80 : !isPhoto(el)) {
          loading ||= rect.bottom > 0;
          continue;
        }
        const area = clip(el,owner);
        if (area) images.push(area);
      }
      if (images.length===1) card.clip = images[0];
    };
    const workLinks=links+',a[href*="modal_id="]';
    const workPath = anchor => {
      const href = anchor.getAttribute("href");
      let target;
      try { target = new URL(href,url); } catch { return; }
      if (target.username || target.password || target.origin !== location.origin) return;
      let path = /^(?:https:\/\/www\.douyin\.com)?(\/(?:video|note)\/[0-9]{10,22})(?:[?#].*)?$/.exec(href)?.[1];
      if (!path && href.includes("modal_id=")) {
        const ids = target.searchParams.getAll("modal_id");
        if (target.origin + target.pathname !== url ||
            ids.length !== 1 || !/^[0-9]{10,22}$/.test(ids[0])) return;
        path = "/video/" + ids[0];
      }
      if (!path) return;
      if (["modal_id","item_id","aweme_id"].some(key =>
        target.searchParams.getAll(key).some(id => id !== path.split("/").pop()))) return;
      return path;
    };
    for (const anchor of visible(document,workLinks)) {
      if (anchor.closest(excludedCard)) continue;
      const card = anchor.closest(cardSelector);
      if (!card && !anchor.closest(roots)) continue;
      const path=workPath(anchor);
      if (!path) continue;
      const link = location.origin + path;
      tail = anchor;
      const workId = path.split("/").pop();
      if (seen.has(workId)) continue;
      seen.add(workId);
      // The title and the thumbnail can be separate links to one work.
      // Never associate a neighbouring thumbnail with an ambiguous card.
      const anchors=card && all(card,workLinks);
      const unique=card && anchors.every(a=>a.closest(cardSelector)===card && workPath(a)===path);
      addCard(link,unique?card:anchor,unique?anchors:[anchor]);
      if (cards.length === limit) break;
    }
    // Some official search cards open a JS overlay instead of rendering a
    // permalink. Never infer a work ID from list order, text, thumbnails or
    // arbitrary attributes. These IDs only nominate candidates for a new visit.
    const markers = '[id*="waterflow_item_"],[id*="waterfall_item_"],[data-aweme-id],[data-video-id],[data-note-id]';
    const areas = roots + "," + cardSelector;
    for (const el of visible(document,markers)) {
      if (cards.length === limit) break;
      if (!el.closest(areas) || el.closest(excludedCard+",a")) continue;
      const owner = el.closest(cardSelector) || el.closest("li") || el;
      if (visible(owner,'a[href*="/video/"],a[href*="/note/"],a[href*="modal_id="]').length) continue;
      const ids = new Set();
      let note = false, video = false;
      for (const node of [owner,...visible(owner,markers)]) {
        const id = /^water(?:flow|fall)_item_([0-9]{10,22})$/.exec(node.getAttribute("id"))?.[1];
        if (id) ids.add(id);
        for (const attr of ["data-aweme-id","data-video-id","data-note-id"]) {
          const value = node.getAttribute(attr);
          if (value !== null) ids.add(value);
        }
        note ||= node.matches('[data-note-id],[data-e2e="search-note-card"]');
        video ||= node.matches('[data-video-id],[data-e2e="search-video-card"]');
      }
      const [id] = ids;
      if (ids.size !== 1 || !/^[0-9]{10,22}$/.test(id) || (note && video)) continue;
      tail = owner;
      if (seen.has(id)) continue;
      seen.add(id);
      addCard(location.origin + (note ? "/note/" : "/video/") + id,owner);
    }
    // Login and empty states may be inline rather than modal. Never use text
    // from cards, profiles, headers, recommendations or unrelated widgets.
    for (const area of visible(document,roots)) {
      for (const el of all(area,'[role="status"],h2,h3,p,span,div')) {
        if (el.childNodes.length !== 1 || el.childNodes[0].nodeType !== 3 ||
            el.closest(identity+","+excluded+","+cardSelector+",a,form,header,li") || !shown(el)) continue;
        const message = el.childNodes[0].nodeValue.trim();
        if (message.length > 80) continue;
        if (challenge.test(message)) return {state:"challenge"};
        if (login.test(message)) return {state:"login"};
        if (!tail && empty.test(message)) return {state:"empty"};
        if (!tail && /网络异常|页面出错|加载失败|服务异常|网络错误/.test(message)) return {state:"failed"};
      }
    }
    if (tail) {
      if (scrollSearch && (nextRow || cards.length < limit)) (nextRow || tail).scrollIntoView({block:"center",behavior:"instant"});
      return {state:"cards",cards,loading,more:!!nextRow};
    }
    return {state:"waiting"};
  }
  const id = url.split("/").pop();
  for (const meta of all(document,'link[rel="canonical"],meta[property="og:url"]')) {
    const target = meta.getAttribute("href") || meta.getAttribute("content");
    if (target && new URL(target, location.origin).href.split(/[?#]/)[0] !== url) return { state:"mismatch" };
  }
  const belongs = el => {
    if (el.closest(excluded+","+identity+',[role="dialog"],form')) return false;
    for (const attr of ["data-aweme-id","data-video-id","data-note-id","data-item-id"]) {
      const owner = el.closest("[" + attr + "]");
      if (owner && owner.getAttribute(attr) !== id) return false;
    }
    const link = el.closest(links);
    return !link || new URL(link.getAttribute("href"),location.origin).href.split(/[?#]/)[0] === url;
  };
  const item = '[data-e2e="comment-item"],[data-e2e="comment-reply-item"],[data-e2e="reply-item"],.comment-item,.comment-reply-item';
  const list = '[data-e2e="comment-list"],[data-e2e="comment-container"],[data-e2e="detail-comment-list"],#comment-list,.comment-list';
  const primary = el => belongs(el) && !el.closest(item + "," + list + ",header,footer,button");
  let desc = visible(document,'[data-e2e="video-desc"],[data-e2e="note-desc"],[data-e2e="video-description"]').filter(primary);
  if (!desc.length) desc = visible(document,"h1").filter(el => primary(el) && !el.closest("a,li") &&
    !/^(?:抖音|相关推荐|相关视频|登录|页面不存在|视频已删除|作品已删除|该内容暂时无法查看)$/.test(text(el,100)));
  if (desc.length > 1) return {state:"mismatch"};
  const body = text(desc[0], 480);
  if (expectedBody!==undefined && body!==expectedBody) return {state:"mismatch"};
  const stamp = element => text(element, 70).match(/(?:(?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2}日?|今天|昨天|前天)(?:\s+\d{1,2}:\d{2})?|刚刚|\d+\s*(?:秒|分钟|小时|天|周|个月|年)前/)?.[0] || "";
  const time = stamp(visible(document,'[data-e2e="detail-video-publish-time"],[data-e2e="video-publish-time"],[data-e2e="note-publish-time"],[data-e2e="publish-time"],.publish-time,time')
    .find(primary));
  const result = {url,title:body.slice(0,100),text:body,comments:[],time};
  // Read only a dedicated music title on the active work. A search phrase,
  // caption, hit in another card or a comment never supplies a soundtrack.
  if (explore && !bodyOnly && typeof musicQuery==="string") {
    const labels=visible(document,'[data-e2e="video-music-title"],[data-e2e="detail-video-music"],[data-e2e="video-music"],[data-e2e="music-name"],[data-e2e="music-title"],[aria-label="配乐名称"]')
      .filter(el=>primary(el) && !el.closest(identity+',form,li,[role="dialog"]') &&
        !all(el,identity+","+links).length);
    if (labels.length===1) {
      const raw=text(labels[0],100,true) || "";
      const title=raw.replace(/^(?:背景音乐|音乐|配乐|歌曲|曲名)\s*[:：]\s*/u,"");
      const quoted=/^《([^《》]{2,40})》$/u.exec(title);
      const name=quoted ? quoted[1] : title;
      const terms=musicQuery.split(/\s+/u);
      const aligned=musicQuery===name || quoted && (!musicQuery || terms.includes(name));
      if (aligned && /^[\p{L}\p{N} ·，。！？]{2,40}$/u.test(name) && /\p{L}/u.test(name) &&
          !/(?:原声|作者|演唱|帐号|账号|昵称|用户|扫码|联系方式|电话|群号|验证码|登录|广告|\p{N}{5})/iu.test(name.normalize("NFKC").replace(/\s+/gu,""))) {
        result.title="页面配乐《"+name+"》";
      }
    }
  }
  const unrelated='[data-e2e="aweme-relate"],[data-e2e*="comment-input"],[contenteditable="true"]';
  const discussionNode=el=>belongs(el) && !el.closest(unrelated);
  const lists = bodyOnly ? [] : visible(document,list).filter(el => discussionNode(el) && !el.parentElement?.closest(list));
  // Without a caption or a visible main image the comments must explicitly
  // belong to this work. A generic standalone list on the same page is unsafe.
  const ownedList = lists.length === 1 && ["data-aweme-id","data-video-id","data-note-id","data-item-id"]
    .some(attr => lists[0].closest("[" + attr + "]")?.getAttribute(attr) === id);
  if (!body && !visual && !ownedList) return {state:"waiting"};
  const panel=lists.length===1 && (body || ownedList) ? lists[0] : null;
  const controlOnScreen=(el,box=el.getBoundingClientRect())=>{
    if (!document.elementFromPoint || !document.createRange) return true;
    const left=Math.max(0,box.left),right=Math.min(innerWidth,box.right);
    const top=Math.max(0,box.top),bottom=Math.min(innerHeight,box.bottom);
    if (left>=right || top>=bottom) return false;
    const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
    return !!hit && el.contains(hit);
  };
  // A rendered row may be outside the scroller or under a dialog. Read
  // only text actually painted here. Never use an unseen line as context.
  const commentTextVisible=node=>{
    if (!document.createRange || !document.elementFromPoint) return true;
    const range=document.createRange();
    range.selectNodeContents(node);
    const rects=[...range.getClientRects()].filter(r=>r.width>0 && r.height>0);
    return rects.length>0 && rects.every(box=>box.left>=0 && box.right<=innerWidth &&
      box.top>=0 && box.bottom<=innerHeight && [.05,.5,.95].every(x=>
        document.elementFromPoint(box.left+x*box.width,box.top+box.height/2)===node.parentElement));
  };
  const commentBody = '[data-e2e="comment-content"],[data-e2e="comment-text"],[data-e2e="comment-item-content"],.comment-content,.comment-text';
  const commentLevel = '[data-e2e="comment-level-1"],[data-e2e="comment-level-2"]';
  const commentMeta=identity+','+unrelated+',a,button,[role="button"],input,textarea,time,[class*="nickname"],[class*="user-name"],[class*="userName"],[class*="author"],[aria-label*="昵称"],[aria-label*="头像"],[data-e2e*="profile"],[data-e2e*="location"],[data-e2e*="time"],[data-e2e*="like"],[data-e2e*="action"],.comment-time';
  if (panel) {
    const prompts=visible(panel,'[data-e2e="comment-login"],[data-e2e="comment-empty"],[data-e2e="comment-status"],[data-e2e="comment-tip"],[role="status"]')
      .filter(el=>discussionNode(el) && !el.closest(item+","+commentLevel) && controlOnScreen(el));
    for (const prompt of prompts) {
      const notice=text(prompt,100);
      if (challenge.test(notice)) return {state:"challenge"};
      if (login.test(notice) || /登录后.{0,6}评论|登录查看更多评论/.test(notice)) return {state:"login"};
    }
  }
  const marked=panel ? visible(panel,item).filter(discussionNode) : [];
  const rowSelector=marked.length ? item : commentLevel;
  const rendered=(marked.length ? marked : panel ? visible(panel,commentLevel).filter(discussionNode) : []).slice(0,100);
  const inView=row=>{
    if (!document.createRange || !document.elementFromPoint) return true;
    const bounds=row.getBoundingClientRect(), viewport=panel.getBoundingClientRect();
    return bounds.bottom>Math.max(0,viewport.top) && bounds.top<Math.min(innerHeight,viewport.bottom) &&
      bounds.right>0 && bounds.left<innerWidth;
  };
  const rows=rendered.filter(inView).slice(0,Math.min(10,Math.max(0,commentLimit)));
  if (advanceComments) {
    if (!panel?.contains || !rows.length || bodyOnly || !explore) return {state:"finished"};
    // Only advance a real comment scroller or the next row in this same
    // list. Never wheel the video feed, open a profile or expand a link.
    const tail=rows[rows.length-1];
    let scroll=tail.parentElement;
    while (scroll && panel.contains(scroll)) {
      if (typeof getComputedStyle==="function" && /^(auto|scroll)$/.test(getComputedStyle(scroll).overflowY) &&
          scroll.scrollHeight>scroll.clientHeight) {
        const remaining=scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop;
        if (remaining<=1) return {state:"finished"};
        const step=Math.min(scroll.clientHeight*.78,innerHeight*.78,tail.getBoundingClientRect().bottom-
          Math.max(0,scroll.getBoundingClientRect().top));
        if (step<1) return {state:"finished"};
        scroll.scrollBy({top:Math.min(step,remaining),behavior:"instant"});
        return {state:"advanced"};
      }
      if (scroll===panel) break;
      scroll=scroll.parentElement;
    }
    const next=rendered[rendered.indexOf(tail)+1];
    if (!next) return {state:"finished"};
    tail.scrollIntoView({block:"start",behavior:"instant"});
    return {state:"advanced"};
  }
  const commentParts = rows.map(row => {
    const own = selector => visible(row,selector).filter(el => el.closest(rowSelector) === row && discussionNode(el) && !el.closest(commentMeta));
    const known = own(commentBody);
    const parts = known.length ? known : row.matches(commentLevel) ? [row] : own(commentLevel);
    return parts.length === 1 ? parts[0] : null;
  });
  // Number once, in visible DOM order, before any text ranking. A reply
  // image must retain its parent and reply position even after reordering.
  const positions=new Map(), replies=new Map();
  let parents=0;
  for (const row of rendered) {
    const parent=positions.get(row.parentElement?.closest(rowSelector));
    if (parent || row.matches('[data-e2e="comment-reply-item"],[data-e2e="reply-item"],[data-e2e="comment-level-2"],.comment-reply-item')) {
      const thread=parent?.startsWith("评论 ") ? parent.split(" · ")[0] : undefined;
      const n=(replies.get(thread)||0)+1;
      replies.set(thread,n);
      positions.set(row,(thread ? thread+" · " : "")+"回复 "+n);
    } else positions.set(row,"评论 "+(++parents));
  }
  const targets = [];
  let playing = false, gallery = null;
  if (visual) {
    const pictures = '[data-e2e="note-images"],[data-e2e="image-list"],[data-e2e="image-carousel"],[data-e2e="gallery"],[data-e2e="photo-slider"],.image-carousel,.note-images';
    const player = '[data-e2e="player-container"],[data-e2e="video-player"],[data-e2e="feed-active-video"],#video-player,#detail-video,.xgplayer,xg-video-container';
    const frames = commentsOnly ? [] : visible(document,"video").filter(el => primary(el) && el.closest(player) &&
      !el.seeking && el.readyState >= 2 && el.videoWidth >= 64 && el.videoHeight >= 48 && Number.isFinite(el.currentTime));
    if (frames.length === 1) {
      const el = frames[0], area = clip(el,el.closest('[data-e2e="player-container"]') || el.closest(".xgplayer") || el.closest(player));
      if (area) {
        targets.push({kind:"frame",position:"视频 " + el.currentTime.toFixed(1) + " 秒",clip:area});
        playing = !el.paused && !el.ended;
      }
    }
    let imageCount = 0;
    for (const el of commentsOnly ? [] : visible(document,"img")) {
      if (!primary(el) || !isPhoto(el)) continue;
      const group = el.closest(pictures);
      if (!group && !el.closest('[data-e2e="note-image"],[data-e2e="video-image"],[data-e2e="work-image"]')) continue;
      const area = clip(el,group);
      if (!area) continue;
      imageCount++;
      targets.push({kind:"image",position:"配图 " + (imageOffset + imageCount),clip:area});
      gallery = imageCount === 1 ? group : null;
    }
    if (nextImage) {
      const controls = gallery ? visible(gallery,'[aria-label="下一张"],[data-e2e="image-next"],[data-e2e="note-next"],[data-e2e="gallery-next"],.swiper-button-next')
        .filter(el => belongs(el) && !el.closest("a,form") && !el.disabled && el.getAttribute("aria-disabled") !== "true") : [];
      if (controls.length !== 1) return {state:"finished"};
      controls[0].click();
      return {state:"advanced"};
    }
    rows.forEach(row => {
      if (!positions.has(row)) return;
      let n = 0;
      for (const el of visible(row,"img")) {
        if (el.closest(rowSelector) !== row || !belongs(el) || !isPhoto(el) || el.closest(commentMeta) ||
            !el.closest('[data-e2e="comment-image"],[data-e2e="comment-pic"],[data-e2e="comment-picture"],.comment-image,.comment-picture,'+commentBody)) continue;
        n++;
        const area = clip(el);
        if (area) targets.push({kind:"commentImage",position:positions.get(row)+" 配图 "+n,clip:area});
      }
    });
  }
  if (!body && !ownedList && !targets.some(t => t.kind !== "commentImage")) return {state:"waiting"};
  // Only collect links actually visible on this work. Do not click cards,
  // read author feeds, inspect hidden metadata, or navigate to share URLs.
  if (explore && includeLinks && document.elementFromPoint) {
    const unsafe = identity + "," + ad + ',[data-e2e*="profile"],[data-e2e*="share"],.profile,.user-card,[role="dialog"],form,button,header,footer,nav';
    const found = [], seen = new Set([id,...excludeIds]);
    for (const a of all(document,links).slice(0,80)) {
      if (!shown(a) || a.closest(unsafe) || visible(a,ad).length) continue;
      const {left,right,top,bottom}=a.getBoundingClientRect();
      const x=(left+right)/2, y=(top+bottom)/2;
      if (right<=left || bottom<=top || x<0 || y<0 || x>=innerWidth || y>=innerHeight ||
          document.elementFromPoint(x,y)?.closest("a") !== a) continue;
      let relation;
      const row=a.closest(rowSelector);
      if (row || a.closest(list)) {
        const content=commentParts[rows.indexOf(row)];
        if (!content || a.closest(commentBody+","+commentLevel)!==content) continue;
        relation="comment";
      } else if (a.closest(series)) relation="series";
      else if (a.closest(recommendation)) relation="recommendation";
      else if (desc[0] && a.closest('[data-e2e="video-desc"],[data-e2e="note-desc"],[data-e2e="video-description"],h1')===desc[0]) relation="reference";
      else continue;
      const href=a.getAttribute("href");
      const match=href.match(/^(?:https:\/\/www\.douyin\.com)?(\/(?:video|note)\/(\d{10,22}))\/?(?:[?#].*)?$/);
      if (!match || seen.has(match[2]) || href.length>1600) continue;
      const params=new URL(href,url).searchParams;
      if ([...params.keys()].some(k=>/token|secret|auth|passwd|password|session|signature|cookie|credential|^key$|^sig(n)?$/i.test(k)) ||
          ["modal_id","aweme_id","item_id"].some(k=>params.getAll(k).some(v=>v!==match[2])) ||
          ["data-aweme-id","data-video-id","data-note-id","data-item-id"].some(attr=>{
            const owner=a.closest("["+attr+"]");
            return owner && owner.getAttribute(attr)!==match[2] && (owner===a || owner.getAttribute(attr)!==id);
          })) continue;
      const title=text(a,100,true);
      if (title===undefined) continue;
      seen.add(match[2]);
      found.push({url:location.origin+match[1],title,relation});
    }
    // Sample one from each visible route before filling the remaining slots.
    const first=["series","comment","reference","recommendation"].map(r=>found.find(f=>f.relation===r)).filter(Boolean);
    if (found.length) result.related=[...new Set([...first,...found])].slice(0,4);
  }
  const media = {targets,playing,album:!!gallery};
  if (bodyOnly || (!body && !ownedList)) return {state:"work",result,...media};
  if (lists.length === 1) {
    for (const [index,row] of rows.entries()) {
      const own = selector => visible(row,selector).filter(el => el.closest(rowSelector) === row && belongs(el) && controlOnScreen(el));
      const message = text(commentParts[index],220,false,true);
      const published = own('[data-e2e="comment-time"],[data-e2e="comment-publish-time"],.comment-time,time')[0];
      const position=positions.get(row);
      if (message && position) result.comments.push({text:message,time:stamp(published),...(explore ? {position} : {})});
      if (result.comments.length === 10) break;
    }
  }
  if (reveal && lists.length<=1 && !result.comments.length && !targets.length) {
    const controls = visible(document,'[data-e2e="video-comment"],[data-e2e="comment-tab"],[data-e2e="detail-video-comment"],[aria-label="展开评论"],[aria-label="查看评论"]')
      .filter(el => discussionNode(el) && !el.closest("a,form,header,footer,"+item+","+list) && !el.disabled &&
        (!panel || !rendered.length && el.matches('[aria-expanded="false"],[aria-label="展开评论"],[aria-label="查看评论"]')) &&
        !el.matches('[aria-disabled="true"],[aria-expanded="true"],[aria-selected="true"],[aria-pressed="true"]') &&
        !visible(el,'a,form,button,input,[contenteditable="true"],'+identity).length && controlOnScreen(el));
    if (controls.length === 1) controls[0].click();
    else if (panel) panel.scrollIntoView({block:"start",behavior:"instant"});
  }
  return {state:result.comments.length || targets.some(t => t.kind === "commentImage") ? "work" : "waiting",result,...media};
}

// Only the local OCR callback sees the viewport clips. Check the URL, ownership
// and occlusion again before and after each capture. Do not fetch media URLs,
// seek, start playback or change audio settings.
async function collectVisuals(page, initial, {url,bodyOnly,signal,readVisuals,samePage,commentsOnly = false,max = 5,explore=false,commentLimit = 10}) {
  const visuals = [], seen = new Set();
  let spent = 0, imageOffset = 0, blocked;
  const inspect = async (nextImage = false) => {
    signal?.throwIfAborted();
    if (blocked || !samePage()) return blocked ||= {state:"mismatch"};
    const snapshot = await page.evaluate(readPage,{url,bodyOnly,visual:true,imageOffset,nextImage,commentsOnly,explore,commentLimit});
    signal?.throwIfAborted();
    if (["login","challenge","mismatch"].includes(snapshot.state)) return blocked = snapshot;
    if (!samePage() || (snapshot.result && snapshot.result.text !== initial.result.text)) return blocked = {state:"mismatch"};
    return snapshot;
  };
  while (spent < max) {
    const current = await inspect();
    if (blocked) return blocked;
    const remaining = max - spent;
    const available = (current.targets || []).filter(t => !seen.has(t.position));
    const comments = available.filter(t => t.kind === "commentImage" && !bodyOnly);
    const main = available.filter(t => t.kind !== "commentImage");
    const targets = main.slice(0,remaining - Number(comments.length > 0));
    targets.push(...comments.slice(0,current.album || current.playing ? 1 : remaining - targets.length));
    if (!targets.length) break;
    const stillBound = (target,live) => {
      // Re-rendering can replace a comment in the same slot while leaving
      // the clip coordinates unchanged. Check the original thread too.
      if (target.kind==="commentImage" &&
          JSON.stringify(live.result?.comments)!==JSON.stringify(initial.result.comments)) return false;
      return !!live.targets?.some(t => t.kind === target.kind && (t.kind === "frame" || t.position === target.position) &&
        ["x","y","width","height"].every(key => t.clip[key] === target.clip[key]));
    };
    const validateTarget = async target => targets.includes(target) && !blocked && stillBound(target,await inspect());
    for (const t of targets) seen.add(t.position);
    spent += targets.length;
    let rows;
    try { rows = await readVisuals(page,{url,bodyOnly,signal,targets,validateTarget}); }
    catch { signal?.throwIfAborted(); await inspect(); break; }
    const after = await inspect();
    if (blocked) return blocked;
    for (const target of targets) {
      if (!stillBound(target,after)) continue;
      const row = Array.isArray(rows) && rows.find(r => r?.kind === target.kind && r.position === target.position);
      if (typeof row?.text !== "string" || unsafeExcerpt(row.text)) continue;
      const text = row.text.trim().slice(0,260);
      if (!text) continue;
      if (!visuals.some(v => v.kind === target.kind && v.text === text))
        visuals.push({kind:target.kind,position:target.position,text});
    }
    if (spent >= max) break;
    if (current.album && after.album) {
      const next = await inspect(true);
      if (blocked) return blocked;
      if (next.state !== "advanced") break;
      imageOffset++;
      await page.waitForTimeout(650);
    } else if (current.playing && after.playing) {
      await page.waitForTimeout(1200);
    } else break;
  }
  if (blocked) return blocked;
  initial.spent = spent;
  if (visuals.length) initial.result.visuals = visuals;
  return initial;
}

const normalize = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"");

// The cloud follows up on the first five comments. Select at most ten from
// the bounded local sample, prioritising new wording and different threads.
// Never merge evidence across works, or rename a comment after sorting.
function prioritizeDiscussion(work,query,cover,prior) {
  const seen=new Set(), seeds=[query,cover,work.text].map(normalize).filter(Boolean);
  const pictured=new Set((work.visuals || []).filter(v=>v.kind==="commentImage")
    .map(v=>v.position.split(" 配图 ")[0]));
  const rows=[];
  for (const comment of work.comments.slice(0,100)) {
    const key=normalize(comment.text);
    if (!key || seen.has(key) || unsafeExcerpt(comment.text)) continue;
    seen.add(key);
    const thread=comment.position?.split(" · ")[0];
    const distinct=new Set(key).size;
    const echo=seeds.some(s=>s.includes(key) || key.startsWith(s) && key.length-s.length<3);
    const generic=/^(?:哈哈|呵呵|支持|好看|点赞|加油|打卡|来了|路过|不错|确实|同意|厉害|太棒了|真棒|第一|顶|赞|啊|真的|太好了)+$/u.test(key) ||
      /点个赞|关注我|一键三连|直播间|点击链接|加群|领取福利|扫码|限时优惠|广告推广/u.test(key);
    const score=Math.min(distinct,14)+(key.length>=6 && key.length<=72?3:0)+
      (key.length>=6 && thread!==comment.position?2:0)+(pictured.has(comment.position)?4:0)-
      (generic?20:0)-(echo?12:0)-(prior.has(key)?16:0);
    rows.push({comment,key,thread,score});
  }
  const top=[];
  while (top.length<5 && rows.length) {
    const rank=row=>row.score-(top.some(t=>t.thread===row.thread)?4:0)-
      (top.some(t=>t.key.includes(row.key) || row.key.includes(t.key) ||
        row.key.length>=7 && t.key.startsWith(row.key.slice(0,7)))?9:0);
    const best=rows.reduce((a,b)=>rank(b)>rank(a)?b:a);
    top.push(best);
    rows.splice(rows.indexOf(best),1);
  }
  work.comments=[...top,...rows].slice(0,10).map(row=>row.comment);
  for (const row of top) prior.add(row.key);
}

// Continue only within a single visible discussion. Everything beyond the
// final ten excerpts stays on this device. Counts exclude unsafe/empty rows
// and duplicate text at the overlap of two consecutive viewports.
async function sampleComments(page, data, {url,signal,check=()=>signal?.throwIfAborted(),samePage,visual,
  readVisuals,maxVisuals=0,query,deadline=Date.now()+10000,limit=50,onSample}={}) {
  check();
  if (!validWork(url) || !samePage() || data?.result?.url!==url) return {state:"mismatch"};
  const work=data.result;
  const cap=Number.isSafeInteger(limit)?Math.min(100,Math.max(0,limit)):50;
  const stopAt=Number.isFinite(deadline)?deadline:Date.now()+10000;
  const clips=[...(work.visuals || [])].slice(0,5);
  let room=visual && typeof readVisuals==="function" && Number.isSafeInteger(maxVisuals)
    ? Math.max(0,Math.min(maxVisuals,5-clips.length)):0;
  const sampled=new Map(), slots=new Set(), bindings=new Map(), attempted=new Set();
  const positionOK=/^(?:评论 (?:[1-9]\d?|100)(?: · 回复 (?:[1-9]\d?|100))?|回复 (?:[1-9]\d?|100))$/;
  let last=0;
  function absorb(snapshot) {
    const mapped=new Map();
    for (const entry of (snapshot.result.comments || []).slice(0,10)) {
      if (sampled.size>=cap) break;
      const {position,text}=entry;
      if (!positionOK.test(position) || typeof text!=="string" || !text || unsafeExcerpt(text)) continue;
      const key=normalize(text);
      if (!key) continue;
      const [thread,reply]=position.split(" · ");
      const signature=position+":"+key;
      if (bindings.has(signature)) { mapped.set(position,bindings.get(signature));continue; }
      let label=reply?(mapped.get(thread) || thread)+" · "+reply:position;
      // Some rendered lists recycle slots. Never overwrite another
      // excerpt or attach a recycled reply to an earlier parent.
      if (slots.has(label)) {
        if (last>=100) continue;
        label=(position.includes("回复")?"回复 ":"评论 ")+(++last);
      }
      last=Math.max(last,Number(label.match(/\d+/)?.[0] || 0));
      slots.add(label);
      bindings.set(signature,label);
      mapped.set(position,label);
      // Repeated text at a different location counts once, but pictures
      // and replies must remain attached to their own occurrence.
      if (!sampled.has(key)) sampled.set(key,{text:text.slice(0,220),time:entry.time || "",position:label});
    }
    return mapped;
  }
  absorb(data);
  for (const target of data.targets || []) if (target.kind==="commentImage") attempted.add(target.position);
  const context={url,bodyOnly:false,commentsOnly:true,explore:true,expectedBody:work.text};
  let idle=0,overlap=0;
  for (let i=0;i<32 && sampled.size<cap && idle<2 && Date.now()+250<stopAt;i++) {
    check();
    if (!samePage()) return {state:"mismatch"};
    const action=await page.evaluate(readPage,{...context,advanceComments:true});
    check();
    if (!samePage()) return {state:"mismatch"};
    if (["login","challenge","mismatch","restricted"].includes(action.state)) return action;
    if (action.state!=="advanced") break;
    await page.waitForTimeout(210);
    check();
    if (!samePage()) return {state:"mismatch"};
    if (Date.now()>=stopAt) break;
    const commentLimit=Math.min(10,cap-sampled.size+overlap);
    const snapshot=await page.evaluate(readPage,{...context,visual:room>0,commentLimit});
    check();
    if (["login","challenge","mismatch","restricted"].includes(snapshot.state)) return snapshot;
    if (!samePage() || snapshot.result?.url!==url || snapshot.result.text!==work.text) return {state:"mismatch"};
    const before=sampled.size+clips.length;
    const mapped=absorb(snapshot);
    overlap=Math.max(0,mapped.size-(sampled.size+clips.length-before));
    const label=target=>target.position.replace(/^(.*?) 配图 /u,(_,row)=>(mapped.get(row) || row)+" 配图 ");
    const fresh=t=>t.kind==="commentImage" && !attempted.has(label(t));
    if (room && snapshot.targets?.some(fresh) && Date.now()+1000<stopAt) {
      const current=await collectVisuals(page,snapshot,{url,bodyOnly:false,signal,samePage,
        explore:true,commentsOnly:true,commentLimit,max:room,readVisuals:async(p,args)=>{
          const targets=args.targets.filter(fresh);
          if (!targets.length || Date.now()>=stopAt) return [];
          for (const t of targets) attempted.add(label(t));
          room-=targets.length;
          const rows=await readVisuals(p,{...args,targets});
          return Array.isArray(rows)?rows.filter(row=>targets.some(t=>t.position===row?.position && row.kind===t.kind)):[];
        }});
      if (!current.result) return current;
      for (const clip of current.result.visuals || []) {
        if (clips.length===5) break;
        if (clip.kind==="commentImage" && !clips.some(v=>v.kind===clip.kind && v.text===clip.text))
          clips.push({...clip,position:label(clip)});
      }
    }
    idle=before===sampled.size+clips.length ? idle+1 : 0;
  }
  check();
  if (!samePage()) return {state:"mismatch"};
  if (clips.length) work.visuals=clips;
  work.comments=[...sampled.values()];
  if (sampled.size>10) prioritizeDiscussion(work,query,"",new Set());
  await onSample?.({comments:sampled.size,images:clips.filter(v=>v.kind==="commentImage" && v.text && !unsafeExcerpt(v.text)).length});
  return data;
}

// Rank the page locally. Neither a title nor a matching cover verifies a post.
function rankCards(cards,query,mode,limit,random) {
  const phrase = normalize(query);
  const pairs = new Set(Array.from(phrase,(_,i)=>phrase.slice(i,i+2)).filter(p=>p.length===2));
  const score = value => {
    const text = normalize(value);
    if (text.includes(phrase)) return 2;
    return [...pairs].filter(pair=>text.includes(pair)).length / Math.max(1,pairs.size);
  };
  const ranked = cards.filter(card=>!card.duplicate).map(card=>{
    const cover = score(card.cover), title = score(card.title);
    return {card,match:cover===2 || title===2,score:Math.max(cover,title)+cover/5,
      signature:normalize(card.cover || card.title)};
  }).sort((a,b)=>b.score-a.score);
  // The same text can occur on different images. Keep both URLs and OCR,
  // but visit a different relevant expression before a wall of repetition.
  const diverse=items=>{
    const seen=new Set(), first=[], later=[];
    for (const item of items) {
      (seen.has(item.signature)?later:first).push(item);
      seen.add(item.signature);
    }
    return [...first,...later];
  };
  if (mode==="exact") {
    const matches=ranked.filter(item=>item.match);
    if (matches.length) return diverse(matches).slice(0,limit).map(item=>item.card);
    // When no exact text is visible, check partial matches, or at most
    // one item lacking a readable thumbnail. Never spend the full allowance
    // opening covers that visibly have nothing in common with the phrase.
    const partial=ranked.filter(item=>item.score>0);
    if (partial.length) return partial.slice(0,limit).map(item=>item.card);
    return ranked.filter(item=>!item.card.cover).slice(0,1).map(item=>item.card);
  }
  const exact=ranked.filter(item=>item.match), related=ranked.filter(item=>!item.match && item.score>0);
  const useful=[...diverse(exact),...diverse(related)];
  const pool=useful.length ? useful : ranked;
  const selected = pool.slice(0,limit);
  // Keep the strongest matches. Reserve at most one detail visit for a
  // different wording/scene in this result set, without issuing another query.
  if (mode==="explore" && limit>=2 && pool.length>limit) {
    if (selected.every(item=>item.signature===selected[0].signature) && related.length>=limit-1)
      selected.splice(1,limit-1,...diverse(related).slice(0,limit-1));
    const used = new Set(selected.slice(0,-1).map(item=>item.signature));
    const distinct = pool.filter(item=>!used.has(item.signature));
    const peers=distinct.filter(item=>item.score>=distinct[0].score*.75);
    if (peers.length) selected[selected.length-1]=peers[Math.floor(random()*peers.length)];
  }
  return selected.map(item=>item.card);
}

async function scan(page, {query, urls = [], bodyOnly = false, textOnly = false, signal, onProgress, onDiagnostic,
  resume = false, readVisuals, limit = 3, excludeUrls = [], mode, coverHashes = new Set(),
  priorCards = new Map(), coverBudget = 12, attemptedCovers=new Set(), previousComments=[], random = Math.random,
  budget,deadline=Infinity} = {}) {
  const results = [], candidates = [];
  const planned = mode==="exact" || mode==="explore";
  const adaptive=mode==="explore" && !!budget;
  const sampled=new Map();
  const covers = [], attempted = new Set(), coverStats = {seen:0,read:0,duplicates:0};
  const prior=new Set(previousComments.map(normalize)), captions=new Map();
  const canRead = !textOnly && typeof readVisuals === "function";
  limit = Number.isSafeInteger(limit) ? Math.min(adaptive?budget.capacity:6,Math.max(1,limit)) : 3;
  if (planned && !adaptive) limit = Math.min(3,limit);
  const excluded = new Set(Array.from(excludeUrls || []).filter(validWork).map(link => link.split("/").pop()));
  let searched = false;
  const finish = (status,reason) => ({status,reason,results,candidates,
    ...(adaptive ? {coverage:{works:results.length,
      comments:results.reduce((n,r)=>n+Math.max(sampled.get(r.url)||0,r.comments.length),0),
      frames:results.reduce((n,r)=>n+(r.visuals?.length||0),0)}} : {}),
    ...(planned && searched ? {queries:[query]} : {}),
    ...(coverStats.seen ? {covers,coverStats} : {})});
  const pending = new Set();
  const check = () => {
    signal?.throwIfAborted();
    if (adaptive && Date.now()>=deadline) throw Error("sampling deadline");
  };
  const progress = async message => { check(); await onProgress?.(message); check(); };
  const visit = async (url, search, currentPage = false, includeLinks = false) => {
    check();
    let response;
    const report = async (state, inspect = false) => {
      if (!onDiagnostic) return;
      const meta = {page:search ? "search" : "work", state, currentPage, statusCode:response?.status() || 0};
      try {
        if (inspect) meta.structure = await page.evaluate(structure);
        await onDiagnostic(meta);
      } catch { /* Optional diagnostics never change the reading outcome. */ }
    };
    if (!currentPage) {
      try { response = await page.goto(url,{waitUntil:"domcontentloaded",timeout:15000}); }
      catch { check(); await report("failed"); return {state:"failed"}; }
    }
    // The site can append search-view parameters after hydration. The original
    // work path must stay unchanged, with no different work open in a modal.
    const samePage = () => {
      const current = new URL(page.url());
      return !current.username && !current.password && current.origin + current.pathname === url &&
        !["modal_id","aweme_id","item_id"].some(key =>
          current.searchParams.getAll(key).some(id => search || id !== url.split("/").pop()));
    };
    let revealed = false, scrolls = 0, collected;
    const visual = !search && canRead;
    const preview = search && planned && canRead;
    const cardLimit = planned && search ? adaptive ? Math.min(100,Math.max(limit,budget.previews)) : 12 : limit;
    let unchanged=0;
    const scrollCap=adaptive ? Math.ceil(cardLimit/2) : 2;
    const cards = new Map();
    const searchArgs = {url,search:true,covers:preview,limit:cardLimit,excludeIds:[...excluded]};
    const inspectCards = async (scrollSearch=false) => {
      check();
      if (!samePage()) return {state:"mismatch"};
      const live = await page.evaluate(readPage,{...searchArgs,scrollSearch});
      check();
      return samePage() ? live : {state:"mismatch"};
    };
    const readCovers = async () => {
      for (const card of cards.values()) {
        if (!card.clip || attempted.has(card.url)) continue;
        if (priorCards.has(card.url)) {
          const cached=priorCards.get(card.url);
          if (cached.title===card.title) Object.assign(card,cached);
          continue;
        }
        const id=card.url.split("/").pop();
        if (attemptedCovers.has(id) || attempted.size>=coverBudget ||
            (adaptive ? !budget.preview(id) : attemptedCovers.size>=12)) continue;
        if (!attempted.size) await progress("正在本机识别搜索结果主图…");
        attempted.add(card.url);
        attemptedCovers.add(id);
        const target = {kind:"cover",url:card.url,clip:card.clip,position:"主图 "+attempted.size};
        let blocked;
        const validateTarget = async item => {
          if (blocked || item!==target) return false;
          const live = await inspectCards();
          if (["mismatch","login","challenge","failed"].includes(live.state)) blocked=live;
          return !!live.cards?.some(c=>c.url===card.url && c.title===card.title && c.clip &&
            ["x","y","width","height"].every(key=>c.clip[key]===target.clip[key]));
        };
        let rows;
        try {
          rows = await readVisuals(page,{url,query,bodyOnly,signal,targets:[target],validateTarget,coverHashes});
        } catch { check(); }
        // A wall or navigation may have appeared while OCR was running.
        if (!await validateTarget(target)) {
          if (blocked) return blocked;
          continue;
        }
        const value = Array.isArray(rows) && rows.find(v=>v?.kind==="cover" && v.position===target.position);
        if (!value) continue;
        coverStats.seen++;
        if (value.duplicate) {
          coverStats.duplicates++;
          card.duplicate=true;
          priorCards.set(card.url,{title:card.title,duplicate:true});
          continue;
        }
        const text = typeof value.text==="string" ? value.text.replace(/\s+/gu," ").trim().slice(0,260) : "";
        if (!text || unsafeExcerpt(text)) continue;
        card.cover=text;
        if (adaptive) budget.cover(text);
        priorCards.set(card.url,{title:card.title,cover:text});
        covers.push({url:card.url,title:card.title,text});
        coverStats.read++;
      }
    };
    const waits = search ? Math.max(30,scrollCap+6) : 15;
    for (let attempt = 0; attempt <= waits; attempt++) {
      check();
      if (!samePage()) { await report("mismatch"); return {state:"mismatch"}; }
      // The detail heading is often ready before the player. Keep it in view
      // until the main media pass ends, then reveal public comments once.
      const reveal = !revealed && attempt >= (visual && !collected ? 5 : 2);
      const data = await page.evaluate(readPage,{url,search,bodyOnly,reveal,
        ...(!search && mode==="explore" && !bodyOnly ? {musicQuery:validQuery(query)?query:""} : {}),
        limit:cardLimit,excludeIds:search ? [...excluded,...(preview ? [] : cards.keys())] : [...excluded],
        scrollSearch:search && !preview && scrolls < scrollCap,covers:preview,
        visual,commentsOnly:!!collected,explore:!search && mode==="explore",includeLinks});
      check();
      if (data.state === "login" || data.state === "challenge") { await report(data.state); return data; }
      if (response?.status() >= 400) {
        const state = response.status() === 429 ? "challenge" : "restricted";
        await report(state);
        return {state};
      }
      if (!samePage()) { await report("mismatch"); return {state:"mismatch"}; }
      if (search && data.state === "cards") {
        const previous=cards.size+attempted.size;
        for (const card of data.cards) {
          const id=card.url.split("/").pop();
          if (validWork(card.url) && ((cards.size < cardLimit && !cards.has(id)) ||
              (cards.has(id) && card.clip && !attempted.has(cards.get(id).url)))) cards.set(id,card);
        }
        if (preview) {
          if (attempt<2 && (data.loading || !data.cards.some(c=>c.clip))) { await page.waitForTimeout(300); continue; }
          const blocked=await readCovers();
          if (blocked) return blocked;
        }
        unchanged=cards.size+attempted.size>previous ? 0 : unchanged+1;
        const inspectMore=!adaptive || (unchanged<2 && (preview ? budget.images<budget.coverLimit : cards.size<limit));
        if (inspectMore && (cards.size < cardLimit || data.more) && scrolls < scrollCap && attempt < waits) {
          if (preview) {
            const live = await inspectCards(true);
            if (live.state!=="cards") return live;
          }
          scrolls++;
          await page.waitForTimeout(600);
          continue;
        }
        data.cards = [...cards.values()];
      } else if (search && cards.size && data.state === "waiting") {
        data.state = "cards";
        data.cards = [...cards.values()];
      }
      if (visual && data.result) {
        const main = data.targets?.some(t => t.kind !== "commentImage");
        if (!collected && !main && attempt < 5) {
          await page.waitForTimeout(300);
          continue;
        }
        if (!collected && main && data.state === "waiting" && attempt < waits) {
          await progress("正在本机识别作品中的可见文字…");
          collected = await collectVisuals(page,data,{url,bodyOnly,signal,readVisuals,samePage,max:4,explore:mode==="explore"});
          if (!collected.result || !collected.result.text) return collected;
          continue;
        }
        if (collected && data.result.text !== collected.result.text) return {state:"mismatch"};
      }
      if (data.state !== "waiting" || attempt === waits) {
        await report(data.state,true);
        check();
        if (visual && data.result && data.targets?.length) {
          await progress("正在本机识别作品中的可见文字…");
          const current = await collectVisuals(page,data,{url,bodyOnly,signal,readVisuals,samePage,
            commentsOnly:!!collected,max:5-(collected?.spent || 0),explore:mode==="explore"});
          if (!current.result) return current;
        }
        if (data.result && collected?.result.visuals)
          data.result.visuals = [...collected.result.visuals,...(data.result.visuals || [])];
        if (adaptive && !search && !bodyOnly && data.result) {
          return sampleComments(page,data,{url,signal,check,samePage,visual,readVisuals,query,
            maxVisuals:Math.max(0,5-(data.spent||0)-(collected?.spent||0)),limit:budget.comments,
            deadline:Math.min(deadline,Date.now()+12000),
            onSample:({comments})=>sampled.set(url,comments)});
        }
        return data;
      }
      if (data.result && reveal) revealed = true;
      await page.waitForTimeout(search ? 400 : 300);
    }
  };
  const stop = data => {
    if (data.state === "login") return finish("login","抖音需要登录。请在当前官方页面登录后继续。");
    if (data.state === "challenge") return finish("restricted","抖音要求验证或限制访问，已暂停读取。");
  };
  try {
    check();
    const term = validQuery(query) ? query : "";
    const searchUrl = root + "/search/" + encodeURIComponent(term);
    let searchState, currentWork, modal = false;
    if (resume) {
      const current = new URL(page.url());
      const path = current.origin + current.pathname;
      if (current.username || current.password || !(validWork(path) || (term && path === searchUrl)))
        return finish("restricted","当前页不是本次抖音搜索或可核对的作品原页。");
      if (validWork(path)) currentWork = path;
      else if (current.searchParams.has("modal_id")) {
        const ids = current.searchParams.getAll("modal_id");
        if (ids.length !== 1 || !validWork(root + "/video/" + ids[0]) ||
            ["aweme_id","item_id"].some(key => current.searchParams.getAll(key).some(id => id !== ids[0])))
          return finish("restricted","无法确认当前浮层对应的抖音作品。");
        const gate = await page.evaluate(readPage,{url:searchUrl,search:true,modalId:ids[0]});
        check();
        const blocked = stop(gate);
        if (blocked) return blocked;
        if (gate.state !== "modal" || page.url() !== current.href) return finish("restricted","抖音作品页面发生变化，已停止读取。");
        // Never treat the content behind a search overlay as the selected work.
        // Navigate to its official permalink and verify the same ID there.
        currentWork = root + (gate.note ? "/note/" : "/video/") + ids[0];
        modal = true;
      }
    }
    if (term && !currentWork) {
      await progress("正在抖音站内搜索…");
      searched=true;
      const data = await visit(searchUrl,true,resume);
      const blocked = stop(data);
      if (blocked) return blocked;
      if (planned && data.state==="restricted") return finish("restricted","搜索页访问受限，已停止读取。");
      searchState = data.state;
      for (const card of data.cards || []) {
        if (!validWork(card.url) || card.duplicate) continue;
        candidates.push({url:card.url,title:card.title});
      }
      const selected = planned ? rankCards(data.cards || [],term,mode,limit,random) : candidates;
      for (const card of selected) if (validWork(card.url)) {
        pending.add(card.url);
        captions.set(card.url,card.cover || card.title);
      }
    }
    if (currentWork) {
      if (!excluded.has(currentWork.split("/").pop())) pending.add(currentWork);
    } else for (const url of mode!=="exact" && Array.isArray(urls) ? urls : []) {
      if (!validWork(url)) continue;
      const id = url.split("/").pop();
      if (!excluded.has(id) && ![...pending].some(link => link.endsWith("/"+id))) pending.add(url);
    }
    if (!pending.size) {
      if (searchState === "empty") return finish("done","抖音站内搜索未找到相关作品。");
      if (mode==="exact" && covers.length) return finish("done","主图文字和标题未见相同措辞，保留识别文字供复核。");
      if (searchState === "cards" || currentWork) return finish("done","本页可核对的作品均已查过。");
      if (searchState === "failed") return finish("failed","未能打开抖音站内搜索。");
      if (searchState === "waiting") return {...finish("restricted","搜索页尚无可核对的作品链接。请等待页面加载，或在当前窗口打开一条抖音作品后继续。"),handoff:true};
      return term ? finish("restricted","未能读取可核对的抖音作品链接。") :
        finish("failed","请提供公开检索短语或抖音作品原页。");
    }
    let failed = false, last;
    // At most one hop from the starting work and at most two neighbours.
    // A login during a neighbour visit must not start another branch.
    let expand=mode==="explore" && !(resume && excluded.size);
    const queue=[...pending];
    for (let i=0; i<queue.length && i<limit; i++) {
      const url=queue[i];
      if (adaptive) {
        check();
        if (budget.stale) break;
        if (!budget.enter(url.split("/").pop(),resume && url===currentWork)) continue;
      }
      await progress(bodyOnly ? "正在核对抖音作品正文…" : "正在核对抖音作品正文和公开评论…");
      const data = await visit(url,false,url===currentWork && !modal,expand);
      last = data.state;
      const blocked = stop(data);
      if (blocked) return blocked;
      if (planned && data.state==="restricted") return finish("restricted","作品原页访问受限，已停止读取。");
      if (adaptive) budget.observe(data.result,captions.get(url));
      if (data.state === "failed") failed = true;
      if (data.result?.url === url && (data.result.text || data.result.visuals?.length || data.result.comments.length)) {
        if (mode==="explore" && !bodyOnly) prioritizeDiscussion(data.result,term,captions.get(url),prior);
        results.push(data.result);
        if (!data.result.text && !candidates.some(c => c.url === url)) candidates.push({url,title:""});
        if (expand && data.result.related?.length) {
          expand=false;
          const seen=new Set([...excluded,...queue.slice(0,i+1).map(link=>link.split("/").pop())]);
          // A weak recommendation on the first hit must not displace
          // every other directly matching search card.
          const other=searched && queue.slice(i+1).find(link=>captions.has(link) &&
            normalize(captions.get(link))!==normalize(captions.get(url)));
          const next=[...(other?[other]:[]),...data.result.related.slice(0,2).map(r=>r.url),...queue.slice(i+1)];
          queue.splice(i+1);
          for (const link of next) {
            if (!validWork(link)) continue;
            const id=link.split("/").pop();
            if (!seen.has(id)) queue.push(link);
            seen.add(id);
          }
        }
      }
    }
    if (!results.length && failed) return finish("failed","抖音作品页面暂时无法读取。");
    if (!results.length && last === "waiting") return {...finish("restricted","尚未看到可核对的正文。请在当前窗口确认作品原页已加载后继续。"),handoff:true};
    if (!results.length) return finish("restricted","未能确认抖音原页与作品正文的对应关系。");
    if (results.some(r => !r.text)) return finish("done","部分作品仅取得公开评论或画面文字，作为候选留待核对。");
    return finish("done",!bodyOnly && results.some(r => !r.comments.length) ?
      "已读取作品正文，部分原页未见可核对的评论。" : "已核对可见的抖音作品内容。");
  } catch {
    if (adaptive && Date.now()>=deadline) return finish("failed","已到本轮核查时间上限，未完成的部分不计为未命中。");
    return finish("failed",signal?.aborted ? "已停止读取抖音页面。" : "抖音页面暂时无法读取。");
  }
}

module.exports = { scan, sampleComments };
