"use strict";

const { validQuery, validWork } = require("../functions/expandAgent/browser");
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
    descriptions:count('[data-e2e="video-desc"],[data-e2e="note-desc"],[data-e2e="video-description"]'),
    commentLists:count('[data-e2e="comment-list"],[data-e2e="comment-container"],#comment-list'),
    commentRows:count('[data-e2e="comment-item"],[data-e2e="comment-reply-item"]')
  };
}

// Runs in the isolated page. Read rendered nodes only. Never inspect app state,
// request payloads, cookies, account widgets, hidden data or the whole body.
function readPage({ url, search, bodyOnly, reveal, modalId }) {
  const all = (node, selector) => Array.from(node.querySelectorAll(selector));
  const shown = el => !el.closest('[hidden],[aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({ visibilityProperty:true, opacityProperty:true })) &&
    el.getClientRects().length > 0;
  const visible = (el, selector) => all(el, selector).filter(shown);
  const excluded = '[data-e2e*="recommend"],[data-e2e*="related"],[data-e2e*="suggest"],[data-e2e*="sidebar"],aside,nav';
  const identity = 'a[href*="/user/"],[data-e2e*="user"],[data-e2e*="author"],[data-e2e*="nickname"],[data-e2e*="mention"],.nickname,.user-name';
  const skip = identity + ',[hidden],[aria-hidden="true"],button,script,style,svg';
  const nested = '[data-e2e="comment-item"],[data-e2e="comment-reply-item"],[data-e2e="comment-time"],[data-e2e="comment-list"]';
  const text = (element, size) => {
    if (!element || element.closest(identity)) return "";
    // Keep a contiguous excerpt instead of splicing a quote across a mention.
    const parts = [""];
    function walk(node) {
      if (node.nodeType === 3) parts[parts.length-1] += node.nodeValue;
      else if (node.nodeType === 1) {
        if (node.matches(skip) || (node !== element && node.matches(nested)) ||
            (node.checkVisibility && !node.checkVisibility({visibilityProperty:true}))) parts.push("");
        else if (node.tagName === "BR") parts[parts.length-1] += "\n";
        else for (const child of node.childNodes) walk(child);
      }
    }
    walk(element);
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
  if (search && visible(document,"#douyin_login_comp_flat_panel_title")
    .some(el=>el.closest("#douyin_login_comp_flat_panel") && login.test(text(el,80)))) return {state:"login"};
  if (visible(document,'#login-pannel,#login-panel,[data-e2e="login-modal"],[data-e2e="login-panel"],iframe[src*="login"]').length ||
      login.test(gate)) return { state:"login" };
  if (search) {
    const roots = '#search-content-area,#search-result-container,[data-e2e="search-result"],[data-e2e="search-list"],[data-e2e="search-video-list"]';
    const cardSelector = '[data-e2e="search-card"],[data-e2e="search-video-card"],[data-e2e="search-result-item"],[data-e2e="search-note-card"]';
    if (modalId) {
      const note = visible(document,'a[href*="/note/"]').some(a =>
        ["/note/"+modalId,location.origin+"/note/"+modalId].includes(a.getAttribute("href").split(/[?#]/)[0]));
      return {state:"modal",note};
    }
    if (empty.test(gate)) return {state:"empty"};
    const cards = [];
    for (const anchor of visible(document,'a[href*="/video/"],a[href*="/note/"],a[href*="modal_id="]')) {
      if (anchor.closest(excluded)) continue;
      const card = anchor.closest(cardSelector);
      if (!card && !anchor.closest(roots)) continue;
      const href = anchor.getAttribute("href");
      let target;
      try { target = new URL(href,url); } catch { continue; }
      if (target.username || target.password || target.origin !== location.origin) continue;
      let path = /^(?:https:\/\/www\.douyin\.com)?(\/(?:video|note)\/[0-9]{10,22})(?:[?#].*)?$/.exec(href)?.[1];
      if (!path && href.includes("modal_id=")) {
        const ids = target.searchParams.getAll("modal_id");
        if (target.origin + target.pathname !== url ||
            ids.length !== 1 || !/^[0-9]{10,22}$/.test(ids[0])) continue;
        path = "/video/" + ids[0];
      }
      if (!path) continue;
      if (["modal_id","item_id","aweme_id"].some(key =>
        target.searchParams.getAll(key).some(id => id !== path.split("/").pop()))) continue;
      const link = location.origin + path;
      if (cards.some(c => c.url === link)) continue;
      const owner = card && all(card,'a[href*="/video/"],a[href*="/note/"],a[href*="modal_id="]').length === 1 ? card : anchor;
      const title = visible(owner,'[data-e2e="search-title"],[data-e2e="search-card-desc"],[data-e2e="video-desc"],[data-e2e="note-desc"]')
        .find(el => !el.closest(excluded));
      cards.push({ url:link, title:text(title, 100) });
      if (cards.length === 3) break;
    }
    // Some official search cards open a JS overlay instead of rendering a
    // permalink. Never infer a work ID from list order, text, thumbnails or
    // arbitrary attributes. These IDs only nominate candidates for a new visit.
    const markers = '[id*="waterflow_item_"],[id*="waterfall_item_"],[data-aweme-id],[data-video-id],[data-note-id]';
    const areas = roots + "," + cardSelector + ',#area-list,.area-list,[data-e2e="area-list"]';
    for (const el of visible(document,markers)) {
      if (cards.length === 3) break;
      if (!el.closest(areas) || el.closest(excluded+","+identity+",a")) continue;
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
      if (cards.some(c => c.url.endsWith("/"+id))) continue;
      const title = visible(owner,'[data-e2e="search-title"],[data-e2e="search-card-desc"],[data-e2e="video-desc"],[data-e2e="note-desc"]')
        .find(node => !node.closest(excluded));
      cards.push({url:location.origin + (note ? "/note/" : "/video/") + id, title:text(title,100)});
    }
    if (cards.length) return {state:"cards",cards};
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
        if (empty.test(message)) return {state:"empty"};
        if (/网络异常|页面出错|加载失败|服务异常|网络错误/.test(message)) return {state:"failed"};
      }
    }
    return {state:"waiting"};
  }
  const id = url.split("/").pop();
  for (const meta of all(document,'link[rel="canonical"],meta[property="og:url"]')) {
    const target = meta.getAttribute("href") || meta.getAttribute("content");
    if (target && new URL(target, location.origin).href.split(/[?#]/)[0] !== url) return { state:"mismatch" };
  }
  const belongs = el => {
    if (el.closest(excluded)) return false;
    for (const attr of ["data-aweme-id","data-video-id","data-note-id","data-item-id"]) {
      const owner = el.closest("[" + attr + "]");
      if (owner && owner.getAttribute(attr) !== id) return false;
    }
    const link = el.closest('a[href*="/video/"],a[href*="/note/"]');
    return !link || new URL(link.getAttribute("href"),location.origin).href.split(/[?#]/)[0] === url;
  };
  const item = '[data-e2e="comment-item"],[data-e2e="comment-reply-item"]';
  const list = '[data-e2e="comment-list"],[data-e2e="comment-container"],#comment-list';
  const desc = visible(document,'[data-e2e="video-desc"],[data-e2e="note-desc"],[data-e2e="video-description"]')
    .filter(el => belongs(el) && !el.closest(item + "," + list));
  if (desc.length !== 1) return { state:desc.length ? "mismatch" : "waiting" };
  const body = text(desc[0], 480);
  if (!body) return { state:"waiting" };
  const stamp = element => text(element, 70).match(/(?:(?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2}日?|今天|昨天|前天)(?:\s+\d{1,2}:\d{2})?|刚刚|\d+\s*(?:秒|分钟|小时|天|周|个月|年)前/)?.[0] || "";
  const time = stamp(visible(document,'[data-e2e="video-publish-time"],[data-e2e="note-publish-time"],[data-e2e="publish-time"]')
    .find(el => belongs(el) && !el.closest(item + "," + list)));
  const result = {url,title:body.slice(0,100),text:body,comments:[],time};
  if (bodyOnly) return {state:"work",result};
  const lists = visible(document,list).filter(el => belongs(el) && !el.parentElement?.closest(list));
  if (lists.length === 1) {
    for (const row of visible(lists[0],item).filter(belongs)) {
      const own = selector => visible(row,selector).find(el => el.closest(item) === row);
      const message = text(own('[data-e2e="comment-content"],[data-e2e="comment-text"],[data-e2e="comment-level-1"],[data-e2e="comment-level-2"]'),220);
      if (message) result.comments.push({text:message,time:stamp(own('[data-e2e="comment-time"],time'))});
      if (result.comments.length === 10) break;
    }
    if (!result.comments.length && reveal) lists[0].scrollIntoView({block:"start"});
  } else if (!lists.length && reveal) {
    const controls = visible(document,'[data-e2e="video-comment"],[data-e2e="comment-tab"]')
      .filter(el => belongs(el) && !el.closest("a,form") && el.getAttribute("aria-expanded") !== "true");
    if (controls.length === 1) controls[0].click();
  }
  return {state:result.comments.length ? "work" : "waiting",result};
}

async function scan(page, {query, urls = [], bodyOnly = false, signal, onProgress, onDiagnostic, resume = false} = {}) {
  const results = [], candidates = [];
  const finish = (status,reason) => ({status,reason,results,candidates});
  const pending = new Set();
  const check = () => signal?.throwIfAborted();
  const progress = async message => { check(); await onProgress?.(message); check(); };
  const visit = async (url, search, currentPage = false) => {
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
    let revealed = false;
    const waits = search ? 30 : 15;
    for (let attempt = 0; attempt <= waits; attempt++) {
      check();
      if (!samePage()) { await report("mismatch"); return {state:"mismatch"}; }
      const data = await page.evaluate(readPage,{url,search,bodyOnly,reveal:!revealed && attempt >= 2});
      check();
      if (data.state === "login" || data.state === "challenge") { await report(data.state); return data; }
      if (response?.status() >= 400) {
        const state = response.status() === 429 ? "challenge" : "restricted";
        await report(state);
        return {state};
      }
      if (!samePage()) { await report("mismatch"); return {state:"mismatch"}; }
      if (data.state !== "waiting" || attempt === waits) {
        await report(data.state,true);
        check();
        return data;
      }
      if (data.result && attempt >= 2) revealed = true;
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
      const data = await visit(searchUrl,true,resume);
      const blocked = stop(data);
      if (blocked) return blocked;
      searchState = data.state;
      for (const card of data.cards || []) {
        if (!validWork(card.url) || pending.has(card.url)) continue;
        pending.add(card.url);
        candidates.push({url:card.url,title:card.title});
      }
    }
    if (currentWork) pending.add(currentWork);
    else for (const url of Array.isArray(urls) ? urls : []) if (validWork(url)) pending.add(url);
    if (!pending.size) {
      if (searchState === "empty") return finish("done","抖音站内搜索未找到相关作品。");
      if (searchState === "failed") return finish("failed","未能打开抖音站内搜索。");
      if (searchState === "waiting") return {...finish("restricted","搜索页尚无可核对的作品链接。请等待页面加载，或在当前窗口打开一条抖音作品后继续。"),handoff:true};
      return term ? finish("restricted","未能读取可核对的抖音作品链接。") :
        finish("failed","请提供公开检索短语或抖音作品原页。");
    }
    let failed = false, last;
    for (const url of [...pending].slice(0,3)) {
      await progress(bodyOnly ? "正在核对抖音作品正文…" : "正在核对抖音作品正文和公开评论…");
      const data = await visit(url,false,!!currentWork && !modal);
      last = data.state;
      const blocked = stop(data);
      if (blocked) return blocked;
      if (data.state === "failed") failed = true;
      if (data.result?.url === url && data.result.text) results.push(data.result);
    }
    if (!results.length && failed) return finish("failed","抖音作品页面暂时无法读取。");
    if (!results.length && last === "waiting") return {...finish("restricted","尚未看到可核对的正文。请在当前窗口确认作品原页已加载后继续。"),handoff:true};
    if (!results.length) return finish("restricted","未能确认抖音原页与作品正文的对应关系。");
    return finish("done",!bodyOnly && results.some(r => !r.comments.length) ?
      "已读取作品正文，部分原页未见可核对的评论。" : "已核对可见的抖音作品内容。");
  } catch {
    return finish("failed",signal?.aborted ? "已停止读取抖音页面。" : "抖音页面暂时无法读取。");
  }
}

module.exports = { scan };
