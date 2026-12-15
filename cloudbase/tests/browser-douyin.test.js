"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { scan } = require("../browser/douyin");
const origin = "https://www.douyin.com";
const video = origin + "/video/7100000000000000123", note = origin + "/note/7200000000000000456";
const third = origin + "/video/7300000000000000789", other = origin + "/video/7400000000000000888";
const query = "查找 公开措辞", search = origin + "/search/" + encodeURIComponent(query);

// Small, offline DOM fixtures run the actual page.evaluate callback. No browser
// process, network requests, user data or Playwright installation are required.
function node(tag, attrs = {}, ...items) {
  const element = {
    nodeType:1, tagName:tag.toUpperCase(), parentElement:null, childNodes:[],
    getAttribute:name => attrs[name] ?? null,
    getClientRects:() => [1],
    checkVisibility:() => !attrs.invisible,
    scrollIntoView() {},
    matches(selectors) {
      return selectors.split(",").some(s => {
        if (s.startsWith("#")) return attrs.id === s.slice(1);
        if (s.startsWith(".")) return attrs.class === s.slice(1);
        const m = /^([\w-]*)(?:\[([\w-]+)(?:(\*?=)"([^"]+)")?\])?$/.exec(s);
        if (!m || (m[1] && tag !== m[1])) return false;
        if (!m[2]) return true;
        if (!m[3]) return Object.hasOwn(attrs,m[2]);
        return m[3] === "=" ? attrs[m[2]] === m[4] : attrs[m[2]]?.includes(m[4]);
      });
    },
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); },
    querySelectorAll(selector) {
      return this.childNodes.filter(n => n.nodeType === 1).flatMap(el =>
        [...(el.matches(selector) ? [el] : []),...el.querySelectorAll(selector)]);
    },
    add(item) {
      const child = typeof item === "string" ? {nodeType:3,nodeValue:item} : item;
      child.parentElement = this;
      this.childNodes.push(child);
    }
  };
  items.forEach(item => element.add(item));
  return element;
}
const e = (name,...children) => node("div",{"data-e2e":name},...children);
const card = href => e("search-card",node("a",{href}),e("search-card-desc","搜索摘要"));
const documentWith = (...children) => node("main",{},...children);
const content = (...children) => documentWith(e("video-desc","作品正文"),...children);
const comments = () => e("comment-list",
  e("comment-item",e("comment-user-name","隐藏昵称"),e("comment-level-1","评论原话"),
    e("comment-time","昨天 10:20 · 地区"), e("comment-reply-item",
      e("comment-level-2",node("a",{href:"/user/private"},"@隐藏昵称"),"跟帖原话"),node("time",{},"2小时前"))));
function browser(routes) {
  let route, current;
  return {
    urls:[], waits:0, reads:0,
    async goto(url) {
      this.urls.push(url);
      route = routes[url];
      if (!route) throw Error("offline fixture missed " + url);
      current = route.redirect || url;
      return { status:() => route.status || 200 };
    },
    url:() => current,
    async evaluate(fn,arg) {
      this.reads++;
      const output = vm.runInNewContext("(" + fn.toString() + ")(arg)",{
        arg, document:route.dom, location:new URL(current), URL
      });
      return JSON.parse(JSON.stringify(output));
    },
    async waitForTimeout() { this.waits++; }
  };
}

test("search cards supply clean links only; verified work pages and owned comment rows supply the quotes", async () => {
  const p = browser({
    [search]:{redirect:search+"?type=general",dom:documentWith(card(video.slice(origin.length)+"?tracking=private"),
      card(video),card(note),card(other.replace(origin,"https://bad.example")),e("recommend-list",card(other)))},
    [video]:{dom:content(node("link",{rel:"canonical",href:video}),e("video-publish-time","发布时间 2026-07-08 13:15"),
      e("recommend-list",e("video-desc","相关作品正文"),comments()), comments())},
    [note]:{dom:documentWith(e("note-desc","图文原页"),comments())},
    [third]:{dom:content(comments())}
  });
  const progress = [];
  const result = await scan(p,{query,urls:[video,third,other],onProgress:s => progress.push(s)});
  assert.equal(result.status,"done");
  assert.deepEqual(p.urls,[search,video,note,third]);
  assert.deepEqual(result.candidates,[{url:video,title:"搜索摘要"},{url:note,title:"搜索摘要"}]);
  assert.deepEqual(result.results[0],{url:video,title:"作品正文",text:"作品正文",time:"2026-07-08 13:15",
    comments:[{text:"评论原话",time:"昨天 10:20"},{text:"跟帖原话",time:"2小时前"}]});
  assert.equal(result.results[1].text,"图文原页");
  assert.doesNotMatch(JSON.stringify(result.results),/相关作品|搜索摘要|隐藏昵称|private|地区/);
  assert.ok(progress.every(value => typeof value === "string" && !value.includes(query)));
});

test("login and verification stop immediately on the official page, without polling or opening fallbacks", async () => {
  for (const [gate,status] of [[e("login-modal"),"login"],[node("div",{role:"dialog"},"请先登录"),"login"],
    [node("div",{id:"captcha_container"}),"restricted"],[node("div",{role:"dialog"},"请完成安全验证"),"restricted"]]) {
    const p = browser({[search]:{dom:documentWith(gate,card(video))}});
    const result = await scan(p,{query,urls:[note]});
    assert.equal(result.status,status);
    assert.deepEqual(p.urls,[search]);
    assert.equal(p.waits,0);
    assert.equal(p.reads,1);
    assert.equal(p.url(),search);
    assert.deepEqual(result.results,[]);
  }
});

test("an ordinary search restriction permits explicit known works; invalid hosts and ambiguous URLs never open", async () => {
  const p = browser({[search]:{dom:documentWith(),status:403},[note]:{dom:content(comments())}});
  const result = await scan(p,{query,urls:[
    "https://www.douyin.com@bad.example/video/111","https://www.douyin.com/user/222",
    "https://v.douyin.com/a","http://www.douyin.com/video/111",video+"?x=1",video+"#comment",video+"/more",note
  ]});
  assert.equal(result.status,"done");
  assert.deepEqual(p.urls,[search,note]);
  assert.deepEqual(result.results.map(r => r.url),[note]);
});

test("redirects, conflicting canonical links, mismatched IDs and ambiguous descriptions provide no work evidence", async () => {
  for (const route of [
    {redirect:note,dom:content()},
    {redirect:video+"?modal_id=7200000000000000456",dom:content()},
    {dom:content(node("meta",{property:"og:url",content:note}))},
    {dom:documentWith(node("div",{"data-aweme-id":"789"},e("video-desc","其他作品")))},
    {dom:content(e("video-desc","其他作品"))},
    {dom:documentWith(e("recommend-list",e("video-desc","相关推荐")))}
  ]) {
    const p = browser({[video]:route});
    const result = await scan(p,{urls:[video],bodyOnly:true});
    assert.equal(result.status,"restricted");
    assert.deepEqual(result.results,[]);
  }
});

test("body-only never expands or collects comments; ordinary reading opens the work's own public comments once", async () => {
  for (const bodyOnly of [true,false]) {
    let clicks = 0;
    const button = e("video-comment"), dom = content(button);
    button.click = () => { clicks++; dom.add(comments()); };
    const p = browser({[video]:{dom}});
    const result = await scan(p,{urls:[video],bodyOnly});
    assert.equal(result.status,"done");
    assert.equal(clicks,bodyOnly ? 0 : 1);
    assert.equal(result.results[0].comments.length,bodyOnly ? 0 : 2);
  }
  const p = browser({[video]:{dom:content(comments())}});
  assert.deepEqual((await scan(p,{urls:[video],bodyOnly:true})).results[0].comments,[]);
});

test("a login gate after opening comments does not continue to a second work", async () => {
  const button = e("video-comment"), dom = content(button);
  button.click = () => dom.add(e("login-panel"));
  const p = browser({[video]:{dom}});
  const result = await scan(p,{urls:[video,note]});
  assert.equal(result.status,"login");
  assert.deepEqual(p.urls,[video]);
  assert.equal(p.url(),video);
});

test("cancellation preserves the current page and errors do not expose browser details", async () => {
  const p = browser({}), ctrl = new AbortController();
  const result = await scan(p,{query,signal:ctrl.signal,onProgress:() => ctrl.abort()});
  assert.equal(result.status,"failed");
  assert.deepEqual(p.urls,[]);
  const failed = await scan(p,{urls:[video]});
  assert.equal(failed.status,"failed");
  assert.doesNotMatch(failed.reason,/fixture|video/);
});

test("empty search results, transport errors and privacy exclusions have distinct outcomes", async () => {
  const empty = browser({[search]:{dom:documentWith(e("empty-state","暂无相关作品"))}});
  assert.equal((await scan(empty,{query})).status,"done");
  assert.equal(empty.waits,0);
  const p = browser({[note]:{dom:content(e("comment-list",
    e("comment-item",e("comment-content","@不采集昵称 公开话术")),
    e("comment-item",e("comment-content","手机号 13800138000")),
    e("comment-item",e("comment-content","微信号：private"))) )}});
  const result = await scan(p,{query,urls:[note]});
  assert.deepEqual(p.urls,[search,note]);
  assert.deepEqual(result.results[0].comments,[{text:"公开话术",time:""}]);
  const blocked = browser({});
  for (const phrase of ["@不采集昵称","手机号 13800138000","https://bad.example"]) {
    assert.equal((await scan(blocked,{query:phrase})).status,"failed");
  }
  assert.deepEqual(blocked.urls,[]);
});

test("blank result page offers manual review; diagnostics contain only fixed structural counters and states", async () => {
  const p = browser({[search]:{dom:documentWith(node("div",{id:"sensitive-name"},"private text"))}});
  const diagnostics = [];
  const reply = await scan(p,{query,onDiagnostic:record => diagnostics.push(record)});
  assert.equal(reply.status,"restricted");
  assert.equal(reply.handoff,true);
  assert.equal(diagnostics.length,1);
  assert.equal(diagnostics[0].page,"search");
  assert.equal(diagnostics[0].state,"waiting");
  assert.equal(diagnostics[0].structure.cards,0);
  assert.doesNotMatch(JSON.stringify(diagnostics),/sensitive|private|查找|douyin|https:|%[A-F0-9]{2}/);
  for (const route of [{status:403,dom:documentWith()},{status:429,dom:documentWith()},
    {dom:documentWith(node("div",{id:"captcha_container"}))}]) {
    const restricted = await scan(browser({[search]:route}),{query});
    assert.equal(restricted.status,"restricted");
    assert.equal(restricted.handoff,undefined);
  }
});

test("resume rechecks the existing search page, or reads only the manually opened work without navigating", async () => {
  const p = browser({
    [search]:{redirect:search+"?type=general",dom:documentWith(card(video))},
    [video]:{dom:content(comments())},[note]:{dom:content(comments())}
  });
  await p.goto(search);
  p.urls.length = 0;
  const fromSearch = await scan(p,{query,resume:true});
  assert.equal(fromSearch.status,"done");
  assert.deepEqual(p.urls,[video]);
  await p.goto(note);
  p.urls.length = 0;
  const fromNote = await scan(p,{query,urls:[video],resume:true});
  assert.equal(fromNote.status,"done");
  assert.deepEqual(fromNote.results.map(r => r.url),[note]);
  assert.deepEqual(p.urls,[]);
  p.url = () => "https://not.douyin.com/video/7100000000000000123";
  const rejected = await scan(p,{query,resume:true});
  assert.equal(rejected.status,"restricted");
  assert.equal(rejected.handoff,undefined);
  assert.deepEqual(p.urls,[]);
});

test("a slow search can render later; inline result messages disambiguate login, empty, gate and error states", async () => {
  const area = e("search-result");
  const p = browser({[search]:{dom:documentWith(area)},[video]:{dom:content()}});
  p.waitForTimeout = async () => { if (++p.waits === 22) area.add(card(video)); };
  const later = await scan(p,{query,bodyOnly:true});
  assert.equal(later.status,"done");
  assert.equal(later.results[0].url,video);
  for (const [message,status] of [["登录后才可查看更多作品","login"],["暂无相关内容","done"],
    ["请完成安全验证","restricted"],["网络异常","failed"]]) {
    const b = browser({[search]:{dom:documentWith(e("search-list",node("p",{},message)))}});
    const result = await scan(b,{query});
    assert.equal(result.status,status,message);
    assert.equal(result.handoff,undefined);
    assert.equal(b.waits,0);
  }
});

test("manual search overlays reopen only the same work ID and never use the underlying search text", async () => {
  const id = video.split("/").pop(), link = search+"?type=general&modal_id="+id;
  const p = browser({[link]:{dom:content(comments())},[video]:{dom:documentWith(e("video-desc","被选作品的正文"))}});
  await p.goto(link); p.urls.length = 0;
  const result = await scan(p,{query,resume:true,bodyOnly:true,urls:[note]});
  assert.equal(result.status,"done");
  assert.deepEqual(p.urls,[video]);
  assert.equal(result.results[0].text,"被选作品的正文");
  assert.deepEqual(result.results[0].comments,[]);
  for (const invalid of [link+"&modal_id="+id,link+"&item_id=123",link+"%2fother"]) {
    const b = browser({[invalid]:{dom:content()}});
    await b.goto(invalid); b.urls.length = 0;
    assert.equal((await scan(b,{query,resume:true})).status,"restricted");
    assert.deepEqual(b.urls,[]);
  }
  const locked = browser({[link]:{dom:documentWith(e("login-panel"))}});
  await locked.goto(link); locked.urls.length = 0;
  assert.equal((await scan(locked,{query,resume:true})).status,"login");
  assert.deepEqual(locked.urls,[]);
});

test("anchorless search cards nominate only unambiguous work IDs and never substitute the card for a work page", async () => {
  const [v,n,t,extra] = [video,note,third,other].map(url => url.split("/").pop());
  const list = node("ul",{id:"area-list"},
    node("li",{id:"waterflow_item_12"}),node("li",{id:"waterflow_item_"+extra+"_extra"}),
    node("li",{"data-id":extra}),node("li",{id:extra}),
    node("li",{id:"waterfall_item_"+t,"data-video-id":extra}),
    node("li",{id:"waterflow_item_"+v},e("search-card-desc","搜索卡片文案")),
    node("li",{id:"waterfall_item_"+n,"data-e2e":"search-note-card"}),
    node("li",{"data-e2e":"search-video-card","data-aweme-id":t}));
  const p = browser({
    [search]:{dom:documentWith(node("div",{"data-video-id":extra}),e("search-list",e("related",node("li",{id:"waterflow_item_"+extra})),list))},
    [video]:{dom:content()},[note]:{dom:documentWith(e("note-desc","图文原页"))},
    [third]:{dom:documentWith(node("div",{"data-aweme-id":v},e("video-desc","别的作品")))}
  });
  const result = await scan(p,{query,bodyOnly:true});
  assert.deepEqual(p.urls,[search,video,note,third]);
  assert.deepEqual(result.candidates.map(c => c.url),[video,note,third]);
  assert.deepEqual(result.results.map(r => r.text),["作品正文","图文原页"]);
  assert.doesNotMatch(JSON.stringify(result.results),/卡片文案|别的作品/);
});

test("the Douyin inline search login heading pauses before reading any fallback work", async()=>{
  const header=node("div",{id:"douyin_login_comp_flat_panel_title"},"登录后即可搜索更多精彩视频");
  const p=browser({[search]:{dom:documentWith(node("article",{id:"douyin_login_comp_flat_panel"},header))}});
  const r=await scan(p,{query,urls:[video]});
  assert.equal(r.status,"login");
  assert.deepEqual(p.urls,[search]);
  assert.equal(p.waits,0);
});
