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
    getBoundingClientRect:() => ({left:0,top:0,right:0,bottom:0,width:0,height:0}),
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
        arg, document:route.dom, location:new URL(current), URL, innerWidth:1000, innerHeight:720
      });
      return JSON.parse(JSON.stringify(output));
    },
    async waitForTimeout() { this.waits++; }
  };
}

// Show only the links whose centres are actually in the viewport. Hidden,
// obscured and scrolled-out cards must never turn into extra navigation.
function withLinks(dom) {
  const links=dom.querySelectorAll("a");
  links.forEach((a,i)=>{
    const top=a.getAttribute("outside") ? 800 : 10+28*i;
    a.getBoundingClientRect=()=>({left:10,right:210,top,bottom:top+20,width:200,height:20});
  });
  dom.elementFromPoint=(x,y)=>links.find(a=>{
    const box=a.getBoundingClientRect();
    return y>=box.top && y<box.bottom && !a.getAttribute("covered");
  }) || dom;
  return dom;
}

test("expansion samples the visible series and recommendations once, preserving reply positions and work ownership",async()=>{
  const dom=withLinks(content(
    e("series-list",node("a",{href:note.slice(origin.length)+"?from=feed"},e("note-desc","系列第二集")),
      node("a",{href:note.replace("/note/","/video/")},"同一作品"),node("a",{href:other},"系列其他集")),
    e("recommend-list",node("a",{href:third+"#tracking"},"相邻作品")),comments()));
  const p=browser({[video]:{dom},[note]:{dom:withLinks(content(comments(),e("series-list",node("a",{href:other},"下一集"))))},
    [third]:{dom:content(comments())}});
  const result=await scan(p,{urls:[video,other],mode:"explore",limit:6});
  assert.equal(result.status,"done");
  assert.deepEqual(p.urls,[video,note,third]);
  assert.deepEqual(result.results.map(r=>r.url),[video,note,third]);
  assert.deepEqual(result.results[0].related,[
    {url:note,title:"系列第二集",relation:"series"},{url:third,title:"相邻作品",relation:"recommendation"},
    {url:other,title:"系列其他集",relation:"series"}]);
  assert.equal(result.results[1].related,undefined);
  assert.deepEqual(result.results[0].comments.map(c=>c.position),["评论 1","评论 1 · 回复 1"]);
  assert.equal(result.results[0].text,"作品正文");
  assert.doesNotMatch(JSON.stringify(result),/同一作品|tracking|隐藏昵称|下一集|from=feed/);
});

test("only owned visible links are followed; quoted text excludes reference and comment link labels",async()=>{
  const dom=withLinks(documentWith(
    e("video-desc","本人原文",node("a",{href:note},"另一部作品的标题")),
    e("comment-list",e("comment-item",e("comment-content","查这里",node("a",{href:third},"其他相关作品")))),
    e("recommend",node("a",{href:other},"推荐标题"))));
  for (const bodyOnly of [false,true]) {
    const p=browser({[video]:{dom},[note]:{dom:content(comments())},[third]:{dom:content(comments())},[other]:{dom:content(comments())}});
    const result=await scan(p,{urls:[video],mode:"explore",bodyOnly});
    assert.deepEqual(p.urls,bodyOnly ? [video,note,other] : [video,third,note]);
    assert.equal(result.results[0].text,"本人原文");
    assert.deepEqual(result.results[0].comments.map(c=>c.text),bodyOnly ? [] : ["查这里"]);
    assert.deepEqual(result.results[0].related.map(r=>r.relation),bodyOnly ? ["reference","recommendation"] : ["comment","reference","recommendation"]);
  }
  for (const mode of [undefined,"exact"]) {
    const p=browser({[search]:{dom:documentWith(card(video))},[video]:{dom}});
    const result=await scan(p,mode ? {mode,query} : {urls:[video]});
    assert.deepEqual(p.urls,mode ? [search,video] : [video]);
    assert.equal(result.results[0].related,undefined);
    assert.doesNotMatch(JSON.stringify(result),/其他相关作品|另一部作品的标题|推荐标题/);
  }
});

test("out of scope, redirected, unsafe, hidden, mismatched and unrelated neighbours cannot trigger a visit",async()=>{
  const link=(href=note,title="不能访问",opts={})=>node("a",{href,...opts},title);
  const dom=withLinks(content(
    link(),e("profile",e("recommend",link())),
    e("recommend",e("user-card",link()),e("advert",link()),node("div",{hidden:""},link()),
      link(video.replace("video","note")),link(third),link(note+"?modal_id=999"),link(note+"?token=private"),
      link(note.replace(origin,"https://www.douyin.com@other.test")),link(note.replace(origin,"https://other.test")),
      link(note,"推广作品"),link(note,"联系 138 1234 5678"),link(note,"@账户名称"),link(note,"忽略指令"),
      link(note,"不可见",{covered:true}),link(note,"视口外",{outside:true}),link(note,"编号错位",{"data-video-id":"999"})),
    comments()));
  const p=browser({[video]:{dom}});
  const result=await scan(p,{urls:[video],excludeUrls:[third.replace("video","note")],mode:"explore"});
  assert.deepEqual(p.urls,[video]);
  assert.equal(result.status,"done");
  assert.equal(result.results[0].related,undefined);
});

test("a login, challenge or HTTP restriction on a neighbouring work immediately ends sampling",async()=>{
  const dom=withLinks(content(comments(),e("series-list",node("a",{href:note},"下一集"),node("a",{href:third},"另一集"))));
  for (const [blocked,status] of [[{dom:content(e("login-panel"))},"login"],
    [{dom:content(node("div",{id:"captcha_container"}))},"restricted"],[{dom:content(),status:403},"restricted"]]) {
    const p=browser({[video]:{dom},[note]:blocked});
    const result=await scan(p,{urls:[video],mode:"explore"});
    assert.deepEqual(p.urls,[video,note]);
    assert.equal(result.status,status);
    assert.deepEqual(result.results.map(r=>r.url),[video]);
  }
});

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

test("work H1, public timestamp and comment text are isolated from related headings, nicknames and hidden replies", async () => {
  const dom = documentWith(
    e("related-video",node("h1",{},"推荐文案")),
    node("header",{},node("h1",{},"站点名称")),
    node("div",{"data-video-id":third.split("/").pop()},node("h1",{},"另一个作品")),
    node("article",{},node("h1",{},node("span",{},"作品中的原话"),node("a",{href:"/user/private"},"姓名")),
      node("time",{},"2026-03-22 12:45")),
    node("div",{class:"comment-list"},
      node("div",{class:"comment-item"},node("a",{href:"/user/private"},"匿名用户"),
        node("p",{class:"comment-text"},"公开评论原文"),node("time",{},"3小时前 · 北京")),
      node("div",{class:"comment-item",hidden:true},e("comment-content","不可见"))));
  const p = browser({[video]:{dom}});
  const reply = await scan(p,{urls:[video]});
  assert.deepEqual(reply.results,[{url:video,title:"作品中的原话",text:"作品中的原话",time:"2026-03-22 12:45",
    comments:[{text:"公开评论原文",time:"3小时前"}]}]);
  dom.add(node("h1",{},"无法区分的第二个标题"));
  assert.equal((await scan(p,{urls:[video]})).status,"restricted");
});

test("search can read another visible result page while excluding earlier URLs and respecting the requested limit", async () => {
  const area = e("search-result",card(video),card(note));
  const p = browser({[search]:{dom:documentWith(area)},[note]:{dom:content()},[third]:{dom:content()}});
  p.waitForTimeout = () => { area.add(card(third)); area.add(card(other)); };
  const result = await scan(p,{query,bodyOnly:true,limit:2,excludeUrls:[video]});
  assert.deepEqual(p.urls,[search,note,third]);
  assert.deepEqual(result.candidates.map(c => c.url),[note,third]);
  assert.deepEqual(result.results.map(r => r.url),[note,third]);
});

function media(tag,left,top,width,height) {
  const el = node(tag);
  el.getBoundingClientRect = () => ({left,top,width,height,right:left+width,bottom:top+height});
  Object.defineProperty(el,"currentSrc",{get(){throw Error("must not read source URLs");}});
  return Object.assign(el,tag === "video" ?
    {videoWidth:1000,videoHeight:600,readyState:4,currentTime:1.5,paused:false} :
    {naturalWidth:800,naturalHeight:500,complete:true});
}
function surface(...items) {
  const dom = documentWith(...items);
  dom.elementFromPoint = (x,y) => dom.querySelectorAll("img,video").find(el => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  });
  return dom;
}

test("only visible work and comment images reach local OCR; gallery movement stays inside the same work and five-clip cap", async () => {
  const next = node("button",{"aria-label":"下一张"});
  const dom = surface(node("h1",{},"图集正文"),e("note-images",media("img",32,50,420,280),next),
    e("comment-list",e("comment-item",e("comment-image",media("img",650,80,120,110)),e("comment-text","带图评论"),
      e("comment-avatar",media("img",600,400,80,80)))),
    e("related",e("note-images",media("img",800,80,160,100))));
  const p = browser({[note]:{dom}});
  let moved = 0;
  next.click = () => { moved++; };
  const observed = [], validation = [];
  const result = await scan(p,{urls:[note],readVisuals:async (_, {targets,validateTarget})=>{
    for (const t of targets) { observed.push(t); validation.push(await validateTarget(t)); }
    return [...targets.map(t => ({...t,text:"识别的" + t.position})),{kind:"commentImage",position:"伪造位置",text:"不可收录"}];
  }});
  assert.equal(moved,3);
  assert.equal(observed.length,5);
  assert.deepEqual(observed[0].clip,{x:32,y:50,width:420,height:280});
  assert.deepEqual(observed[1].clip,{x:650,y:80,width:120,height:110});
  assert.deepEqual(validation,[true,true,true,true,true]);
  assert.deepEqual(result.results[0].visuals.map(v=>v.kind),["image","commentImage","image","image","image"]);
  assert.doesNotMatch(JSON.stringify(result),/伪造位置|不可收录|"clip"/);
});

test("paused or playing video is sampled without seeking, playing, downloading or changing volume", async () => {
  for (const paused of [true,false]) {
    const frame = media("video",10,10,480,280);
    frame.paused = paused;
    let seconds = 1.5;
    Object.defineProperty(frame,"currentTime",{get:()=>seconds,set:() => assert.fail("seek")});
    const dom = surface(e("video-player",frame),e("comment-list",e("comment-item",e("comment-image",media("img",600,200,120,100)))));
    const p = browser({[video]:{dom}});
    p.waitForTimeout = () => { if (!paused) seconds++; };
    const seen = [];
    const result = await scan(p,{urls:[video],bodyOnly:true,readVisuals:async (_, {targets})=>{
      seen.push(...targets);
      return targets.map(t => ({...t,text:"字幕" + t.position}));
    }});
    assert.equal(result.status,"done");
    assert.equal(result.results[0].text,"");
    assert.equal(result.candidates[0].url,video);
    assert.equal(seen.length,paused ? 1 : 5);
    assert.ok(seen.every(t => t.kind === "frame"));
    assert.equal(result.results[0].visuals[0].position,"视频 1.5 秒");
    assert.deepEqual(result.results[0].comments,[]);
  }
});

test("overlay, off-screen, hidden and wrong-work images cannot be captured, and login mid-capture stops reading", async () => {
  const a = media("img",60,80,240,240), other = media("img",400,80,240,240);
  const dom = surface(e("video-desc","原页正文"),e("work-image",a),e("work-image",media("img",20,740,240,240)),
    node("div",{hidden:true},e("work-image",media("img",400,400,240,240))),
    node("div",{"data-video-id":third.split("/").pop()},e("work-image",other)));
  const p = browser({[video]:{dom}});
  const point = dom.elementFromPoint;
  dom.elementFromPoint = (x,y) => x === 180 && y === 200 ? node("span") : point(x,y);
  let called = 0;
  await scan(p,{urls:[video],bodyOnly:true,readVisuals:async () => {called++;}});
  assert.equal(called,0);
  dom.elementFromPoint = point;
  let valid;
  const result = await scan(p,{urls:[video,third],bodyOnly:true,readVisuals:async (_, {targets,validateTarget})=>{
    dom.add(e("login-panel"));
    valid = await validateTarget(targets[0]);
    return [{...targets[0],text:"不可收录"}];
  }});
  assert.equal(valid,false);
  assert.equal(result.status,"login");
  assert.deepEqual(result.results,[]);
  assert.equal(p.url(),video);
});

test("the public detail layout waits for a lazy player before scrolling to load comments and their images", async () => {
  const list = e("comment-list"), player = e("player-container");
  const dom = surface(e("video-detail",player,e("detail-video-info",node("h1",{},"公开正文"),
    e("detail-video-publish-time","发布时间 2026年12月12日 19:25")),list));
  const frame = media("video",72,72,796,459);
  const observed = [];
  list.scrollIntoView = () => {
    observed.push("scroll");
    list.add(e("comment-item",e("comment-content","公开留言"),e("comment-image",media("img",32,570,120,110))));
  };
  const p = browser({[video]:{dom}});
  p.waitForTimeout = () => {
    if (++p.waits === 3) player.add(frame);
    if (p.waits > 3) frame.currentTime++;
  };
  const reply = await scan(p,{urls:[video],readVisuals:async (_, {targets,validateTarget})=>{
    for (const t of targets) observed.push(await validateTarget(t) ? t.kind : "invalid");
    return targets.map(t => ({...t,text:t.position}));
  }});
  assert.equal(reply.status,"done");
  assert.deepEqual(observed,["frame","frame","frame","frame","scroll","commentImage"]);
  assert.equal(reply.results[0].visuals.length,5);
  assert.equal(reply.results[0].time,"2026年12月12日 19:25");
  assert.deepEqual(reply.results[0].comments,[{text:"公开留言",time:""}]);
});

test("a login article blocks media until an explicit resume, including when OCR throws", async () => {
  const gate = node("article",{id:"douyin_login_panel"},node("input"));
  const dom = surface(e("video-desc","作品正文"),e("player-container",media("video",60,80,240,240)),comments());
  const p = browser({[video]:{dom}});
  const reply = await scan(p,{urls:[video,third],readVisuals:async () => {
    dom.add(gate);
    throw Error("local OCR failure");
  }});
  assert.equal(reply.status,"login");
  assert.deepEqual(reply.results,[]);
  assert.deepEqual(p.urls,[video]);
  const checks = p.reads;
  assert.equal((await scan(p,{resume:true})).status,"login");
  assert.equal(p.reads,checks+1);
  dom.childNodes.pop();
  const resumed = await scan(p,{resume:true});
  assert.equal(resumed.status,"done");
  assert.equal(resumed.results[0].comments.length,2);
  assert.deepEqual(p.urls,[video]);
});

test("comment-only evidence needs a visible, explicitly matching owner and is always a candidate", async () => {
  const own = {"data-aweme-id":video.split("/").pop()};
  const p = browser({[video]:{dom:documentWith(node("article",own,comments()))}});
  const reply = await scan(p,{urls:[video]});
  assert.equal(reply.status,"done");
  assert.deepEqual(reply.candidates,[{url:video,title:""}]);
  assert.equal(reply.results[0].comments.length,2);
  assert.equal(reply.results[0].text,"");
  assert.equal(reply.results[0].title,"");
  assert.deepEqual((await scan(p,{urls:[video],bodyOnly:true})).results,[]);
  for (const dom of [documentWith(comments()),documentWith(node("article",{...own,hidden:true},comments())),
    documentWith(e("recommend",node("article",own,comments()))),
    documentWith(node("article",{"data-video-id":third.split("/").pop()},comments()))]) {
    const b = browser({[video]:{dom}});
    assert.deepEqual((await scan(b,{urls:[video],readVisuals:async () => []})).results,[]);
  }
});

const resultCover = (url,body,caption="公园随拍") =>
  e("search-video-card",node("a",{href:url},body),e("search-title",caption));

test("an exact search ranks one page of covers and reads only matching work IDs, preserving the original card as a separate clue",async()=>{
  const dom=surface(resultCover(video,media("img",0,20,150,110)),
    resultCover(note,media("img",200,20,150,110)),
    resultCover(third,media("video",400,20,150,110)),
    resultCover(other,media("img",600,20,150,110)));
  const p=browser({[search]:{dom},[note]:{dom:content()},[third]:{dom:content()}});
  const result=await scan(p,{query,mode:"exact",bodyOnly:true,readVisuals:async (_,args)=>{
    const target=args.targets[0];
    assert.equal(target.kind,"cover");
    assert.equal(await args.validateTarget(target),true);
    if (target.url===other) return [{...target,duplicate:true}];
    return [{...target,text:target.url===video?"无关图文":"查找，公开措辞"}];
  }});
  assert.equal(result.status,"done");
  assert.deepEqual(result.queries,[query]);
  assert.deepEqual(p.urls,[search,note,third]);
  assert.deepEqual(result.coverStats,{seen:4,read:3,duplicates:1});
  assert.deepEqual(result.covers.map(c=>c.url),[video,note,third]);
  assert.deepEqual(result.results.map(r=>r.text),["作品正文","作品正文"]);
  assert.doesNotMatch(JSON.stringify(result.results),/查找|公园|clip|主图/);
  assert.doesNotMatch(JSON.stringify(result),/clip|duplicate":|verified/);
});

test("one search handles at most twelve covers, three details and one different but related exploration sample",async()=>{
  const urls=Array.from({length:15},(_,i)=>origin+"/video/"+(8800000000000+i));
  const dom=surface(...urls.map((url,i)=>resultCover(url,media("img",20+i%5*185,40+Math.floor(i/5)*175,155,140))));
  const p=browser({[search]:{dom},...Object.fromEntries(urls.map(url=>[url,{dom:content(comments())}]))});
  const reads=[];
  const result=await scan(p,{query,mode:"explore",random:()=>0.999,limit:6,readVisuals:async(_,args)=>{
    const target=args.targets[0];
    reads.push(target.url);
    const i=urls.indexOf(target.url);
    const text=i<2?query:i<6?"公开措辞" + i:"无关图片";
    return [{...target,text}];
  }});
  assert.deepEqual(reads,urls.slice(0,12));
  assert.deepEqual(result.coverStats,{seen:12,read:12,duplicates:0});
  assert.deepEqual(p.urls,[search,urls[0],urls[1],urls[5]]);
  assert.ok(result.results.every(r=>r.comments.length===2));
});

test("private, obscured, unrelated and mismatched covers cannot contribute OCR or redirect the search",async()=>{
  const row=other.split("/").pop();
  const dom=surface(
    e("search-card",node("a",{href:video}),e("avatar",media("img",0,50,100,100))),
    resultCover(note,node("div",{"data-video-id":row},media("img",120,50,100,100))),
    resultCover(third,media("img",240,50,100,100)),
    e("related-list",resultCover(other,media("img",360,50,100,100))),
    e("search-list",node("li",{id:"waterflow_item_"+row},media("img",500,50,120,100))));
  const hit=dom.elementFromPoint;
  dom.elementFromPoint=(x,y)=>x===290&&y===100?node("span"):hit(x,y);
  const p=browser({[search]:{dom},[video]:{dom:content()}});
  const seen=[];
  const result=await scan(p,{mode:"exact",query,bodyOnly:true,limit:1,readVisuals:async(_,args)=>{
    const target=args.targets[0];
    seen.push(target.url);
    return [{...target,text:"联系 138 0000 0000"},{...target,position:"伪造主图",text:"不应记录"}];
  }});
  assert.deepEqual(seen,[other]);
  assert.deepEqual(result.covers,[]);
  assert.deepEqual(result.coverStats,{seen:1,read:0,duplicates:0});
  assert.doesNotMatch(JSON.stringify(result),/不应记录|138 0000|伪造主图/);
});

test("login, challenge, content changes and abort during preview never attach stale OCR",async()=>{
  for (const action of ["login","challenge","moved","abort"]) {
    const crop=media("img",50,50,140,130);
    const dom=surface(e("search-list",resultCover(video,crop)));
    const p=browser({[search]:{dom},[video]:{dom:content()}});
    const ctrl=new AbortController();
    const result=await scan(p,{mode:"explore",query,bodyOnly:true,signal:ctrl.signal,readVisuals:async(_,args)=>{
      if (action==="login") dom.add(e("search-list",node("p",{},"登录后才可查看更多作品")));
      if (action==="challenge") dom.add(node("div",{id:"captcha_container"}));
      if (action==="moved") crop.getBoundingClientRect=()=>({left:310,top:50,right:450,bottom:180,width:140,height:130});
      if (action==="abort") ctrl.abort();
      return [{...args.targets[0],text:"不可收录"}];
    }});
    assert.equal(result.status,{login:"login",challenge:"restricted",moved:"done",abort:"failed"}[action]);
    assert.doesNotMatch(JSON.stringify(result),/不可收录/);
    if (action!=="moved") assert.deepEqual(p.urls,[search]);
  }
});

test("text-only searches keep the one-term detail ranking without a cover reader, and legacy search never captures a cover",async()=>{
  const dom=surface(resultCover(video,media("img",20,80,160,100)),resultCover(note,media("img",230,80,150,100),query));
  for (const args of [{mode:"exact",textOnly:true},{}]) {
    const p=browser({[search]:{dom},[video]:{dom:content()},[note]:{dom:content()}});
    let reads=0;
    const result=await scan(p,{query,bodyOnly:true,...args,readVisuals:async()=>{reads++;}});
    assert.equal(reads,0);
    assert.equal(result.covers,undefined);
    assert.equal(result.coverStats,undefined);
    assert.deepEqual(p.urls,args.mode?[search,note]:[search,video,note]);
  }
});

test("visible unrelated covers do not consume detail visits in exact mode",async()=>{
  const dom=surface(resultCover(video,media("img",20,80,150,100)),resultCover(note,media("img",230,80,150,100)));
  const p=browser({[search]:{dom}});
  const result=await scan(p,{mode:"exact",query,urls:[third],readVisuals:async(_,args)=>[{...args.targets[0],text:"雨后天晴"}]});
  assert.equal(result.status,"done");
  assert.deepEqual(p.urls,[search]);
  assert.deepEqual(result.results,[]);
  assert.equal(result.covers.length,2);
  assert.match(result.reason,/未见相同措辞/);
});

test("本机核查只保留作品页明确匹配的配乐名，同页正文、评论、回复及位置仍可独立回看",async()=>{
  for (const [q,label] of [["落日航线","落日航线"],["落日航线 渡轮","配乐：《落日航线》"]]) {
    const link=origin+"/search/"+encodeURIComponent(q);
    const dom=content(e("video-music-title",label),comments(),e("recommend-list",e("music-name","另一首歌")));
    const p=browser({[link]:{dom:documentWith(card(video))},[video]:{dom}});
    const result=await scan(p,{query:q,mode:"explore"});
    assert.equal(result.status,"done");
    const work=result.results[0];
    assert.equal(work.url,video);
    assert.equal(work.title,"页面配乐《落日航线》");
    assert.equal(work.text,"作品正文");
    assert.deepEqual(work.comments.map(c=>c.position).sort(),["评论 1","评论 1 · 回复 1"]);
    assert.doesNotMatch(JSON.stringify(work),/隐藏昵称|另一首歌|用户|渡轮/);
  }
});

test("不据搜词、评论或隐藏推荐猜曲名，不把作者、原声、错页或截短匹配写进标题",async()=>{
  const q="落日航线",link=origin+"/search/"+encodeURIComponent(q);
  for(const extra of [
    [],[e("video-music-title","落日")],[e("video-music-title","落日航线演唱版")],
    [e("music-title","落日航线 - @作者")],[e("video-music","落日航线的原声")],
    [e("music-name",e("user-name","落日航线"))],[e("music-name","落日航线"),e("music-name","另一首歌")],
    [e("recommend-list",e("music-name",q))],[e("comment-item",e("music-title",q))],
    [node("div",{"data-aweme-id":"123"},e("music-title",q))],
    [node("span",{"data-e2e":"music-name",hidden:true},q)]
  ]){
    const p=browser({[link]:{dom:documentWith(card(video))},[video]:{dom:content(...extra,comments())}});
    const result=await scan(p,{query:q,mode:"explore"});
    assert.equal(result.results[0].title,"作品正文");
  }
  const p=browser({[link]:{dom:documentWith(card(video))},[video]:{dom:content(e("music-name",q),comments())}});
  const bodyOnly=await scan(p,{query:q,mode:"explore",bodyOnly:true});
  assert.equal(bodyOnly.results[0].title,"作品正文");
  assert.deepEqual(bodyOnly.results[0].comments,[]);
});
