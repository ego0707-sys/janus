"use strict";

// v2.1.2 全站顶栏与容器尺寸一致性回归：主站模板与历史存档页（含存档模板）必须使用同一套双层顶栏与同一容器宽度。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const main = read("src/template.html");
const archives = { "archive.html": read("archive.html"), "src/archive-template.html": read("src/archive-template.html") };

function cssRules(css, selector) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const sels = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (sels.includes(selector)) out.push(m[2]);
  }
  return out;
}
function lastValue(html, selector, prop) {
  // Only top-level (desktop) rules: drop @media blocks, whose overrides apply to narrow screens only.
  let top = "";
  let depth = 0;
  let i = 0;
  while (i < html.length) {
    const ch = html[i];
    if (ch === "@" && depth === 0) {
      const open = html.indexOf("{", i);
      let d = 1;
      let j = open + 1;
      while (j < html.length && d > 0) { if (html[j] === "{") d++; else if (html[j] === "}") d--; j++; }
      i = j;
      continue;
    }
    top += ch;
    i++;
  }
  const rules = cssRules(top, selector);
  // .wrap: the effective desktop value is the last declared one (archive keeps its legacy rule first, overridden later).
  if (selector === ".wrap") rules.reverse();
  for (const body of rules) {
    const m = body.match(new RegExp("(?:^|;)\\s*" + prop.replace(/[-]/g, "\\-") + "\\s*:\\s*([^;!]+)"));
    if (m) return m[1].trim(); // first (desktop) declaration; later ones are narrow-screen overrides
  }
  return null;
}

const CHECKS = [
  [".site-top-a .util-inner", "height", "36px"],
  [".site-top-a .main-inner", "height", "86px"],
  [".site-top-a .main-inner > .brand .seal", "height", "58px"],
  [".site-top-a .main-inner > .brand .wordmark", "font-size", "26px"],
  [".site-top-a .main-inner > .brand .brand-sub", "font-size", "21px"],
  [".site-top-a .main-inner > .site-nav a", "font-size", "15.5px"],
  [".site-top .hdr-inner", "max-width", "1360px"],
  [".site-top .hdr-inner", "padding", "0 48px"],
  [".wrap", "max-width", "1360px"],
  [".site-footer", "max-width", "1360px"],
];

test("v2.1.2 main template carries the confirmed taller masthead", () => {
  for (const [sel, prop, want] of CHECKS) {
    assert.equal(lastValue(main, sel, prop), want, sel + " " + prop);
  }
});

for (const [name, html] of Object.entries(archives)) {
  test("v2.1.2 " + name + " masthead and container match the main site", () => {
    for (const [sel, prop, want] of CHECKS) {
      assert.equal(lastValue(html, sel, prop), want, name + ": " + sel + " " + prop);
    }
    assert.equal(lastValue(html, ".wrap", "padding"), "48px 48px 128px", name + ": .wrap padding");
    assert.match(html, /class="site-top site-top-a"/, name + ": dual-layer masthead markup");
    assert.match(html, /class="archive-link is-current"/, name + ": archive entry marked current");
    assert.doesNotMatch(html, /<header class="mast">' \+/, name + ": legacy single masthead removed");
    // 历史存档页冻结，页脚版本号保持存档发布时的 v2.2.1，不随主站版本号改写。
    assert.ok(html.includes('<span class="site-version">v2.2.1</span>'), name + ": frozen archive footer version v2.2.1");
  });

  test("v2.1.2 " + name + " keeps the frozen 814 archive entries", () => {
    const m = name === "archive.html" ? html.match(/const ARCHIVE_CLUES = (\[[\s\S]*?\]);\n/) : [1];
    assert.ok(m, name + ": ARCHIVE_CLUES present");
    if (name === "archive.html") assert.equal(JSON.parse(m[1]).length, 814);
    else assert.match(html, /const ARCHIVE_CLUES = __ARCHIVE_CLUES__;/);
  });
}


function embeddedMashan(html) {
  const m = html.match(/@font-face\s*\{\s*font-family:\s*"Ma Shan Zheng";\s*src:\s*url\("data:font\/woff2;base64,([A-Za-z0-9+/=]+)"\)/);
  return m ? m[1] : null;
}

test("B2 plaque lockup, embedded Ma Shan Zheng subset, and version stay aligned", () => {
  const version = read("VERSION").trim();
  assert.equal(version, "2.11.3");
  const pages = { "src/template.html": main, "index.html": read("index.html"), ...archives };
  const faces = [];
  for (const [name, html] of Object.entries(pages)) {
    assert.match(html, /border-left:\s*1px solid #b4bdc8/, name + ": plaque vertical rule");
    assert.match(html, /border-top:\s*1px solid #c8d0d9/, name + ": plaque horizontal rule");
    assert.match(html, /\.site-top-a \.main-inner > \.brand \.brand-sub \{[^}]*font-family:\s*"Ma Shan Zheng"/, name + ": brush subtitle family");
    assert.match(html, /\.site-top-a \.main-inner > \.brand \.wordmark \{[^}]*color:\s*#1b2430/, name + ": JANUS color");
    assert.match(html, /\.site-top-a \.main-inner > \.brand \.brand-sub \{[^}]*color:\s*#9E1B1B/, name + ": subtitle color");
    assert.match(html, /\.site-top-a \.main-inner > \.brand \.brand-sub \{[^}]*letter-spacing:\s*0\.18em/, name + ": subtitle tracking");
    const face = embeddedMashan(html);
    assert.ok(face, name + ": embedded Ma Shan Zheng woff2");
    assert.ok(face.length < 8000, name + ": subset stays small");
    faces.push(face);
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/, name + ": no external font request");
    const frozenArchive = name === "archive.html" || name === "src/archive-template.html";
    const footer = name === "src/template.html"
      ? '<span class="site-version">v__SITE_VERSION__</span>'
      : frozenArchive
        ? '<span class="site-version">v2.2.1</span>'
        : '<span class="site-version">v' + version + '</span>';
    assert.ok(html.includes(footer), name + ": footer version");
    assert.match(html, /<span class="wordmark">JANUS<\/span>\s*<span class="brand-sub">红孩子<\/span>/, name + ": lockup keeps JANUS above 红孩子");
  }
  assert.ok(faces.every((f) => f === faces[0]), "embedded subset is identical across main site and archive");
});

// v2.2.0 仿冒专区：导航入口、独立数据完整性与禁词
test("v2.2.0 impersonation nav is present after 专题监测 on main site and archive", () => {
  const pages = { "src/template.html": main, "index.html": read("index.html"), ...archives };
  for (const [name, html] of Object.entries(pages)) {
    const navs = html.match(/<nav class="site-nav"[\s\S]*?<\/nav>/g) || [];
    const joined = navs.join("\n") + html;
    const topics = joined.indexOf("专题监测</a>");
    const imp = joined.indexOf("仿冒专区</a>");
    assert.ok(topics >= 0 && imp > topics, name + ": 仿冒专区 follows 专题监测");
  }
  assert.match(read("index.html"), /href="#impersonation" data-nav-impersonation/);
  assert.match(read("archive.html"), /href="index\.html#impersonation">仿冒专区/);
});

test("v2.2.0 impersonation data: structural checks for accounts, images exist", () => {
  const rows = JSON.parse(read("src/impersonation.json"));
  assert.ok(rows.length >= 11, "at least 11 accounts");
  const ids = rows.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "impersonation ids unique");
  let prevNum = 0;
  for (const id of ids) {
    assert.match(id, /^IMP-\d{3}$/, id + " id format");
    const n = Number(id.slice(4));
    assert.ok(n > prevNum, id + " ids strictly increasing");
    prevNum = n;
  }
  const pairs = new Set();
  const homes = new Set();
  const platforms = new Set(["抖音", "快手", "小红书", "微博", "哔哩哔哩", "微信视频号", "百度贴吧", "知乎"]);
  const categories = new Set(["ai_celebrity_kin", "fake_celebrity_expert", "fake_official_media"]);
  const statuses = new Set(["active"]);
  const httpsUrl = /^https:\/\/[^\s/]+\/.+/;
  for (const r of rows) {
    assert.ok(platforms.has(r.platform), r.id + " platform");
    for (const k of ["accountName", "accountId", "homepageUrl", "category", "impersonatedTarget", "impersonatedRelation", "purpose", "status", "firstSeenDate"]) {
      assert.ok(typeof r[k] === "string" && r[k].trim(), r.id + " missing " + k);
    }
    assert.match(r.homepageUrl, httpsUrl, r.id + " homepage");
    const pair = r.platform + "|" + r.accountId;
    assert.ok(!pairs.has(pair), r.id + " duplicate platform+accountId");
    pairs.add(pair);
    assert.ok(!homes.has(r.homepageUrl), r.id + " duplicate homepage");
    homes.add(r.homepageUrl);
    assert.ok(categories.has(r.category), r.id + " category");
    assert.ok(Array.isArray(r.tactics) && r.tactics.length, r.id + " tactics");
    assert.ok(Array.isArray(r.evidences) && r.evidences.length, r.id + " evidences");
    for (const e of r.evidences) {
      assert.match(e.videoUrl || "", httpsUrl, r.id + " video");
      assert.ok(e.image && fs.existsSync(path.join(ROOT, e.image)), r.id + " image missing " + e.image);
      assert.ok(e.subtitle && e.aiLabel && e.publishedText, r.id + " evidence fields");
    }
    assert.ok(statuses.has(r.status), r.id + " status");
    assert.ok(Array.isArray(r.logs) && r.logs.length, r.id + " logs");
    for (const log of r.logs) {
      if (typeof log === "string") assert.ok(log.trim(), r.id + " empty log");
      else assert.ok(log && typeof log === "object" && Object.keys(log).length, r.id + " empty log");
    }
  }
  const built = read("index.html");
  assert.ok(!built.includes("__IMPERSONATION__"), "impersonation data injected");
  for (const r of rows) assert.ok(built.includes(r.homepageUrl), r.id + " homepage in index");
});

test("v2.2.0 impersonation additions contain no forbidden wording", () => {
  const banned = ["\u6e05\u6717\u77ed\u89c6\u9891\u4e13\u9879", "\u8d26\u53f7\u53f0\u8d26", "\u72b6\u6001\u590d\u6838", "\u5f85\u590d\u6838", "\u5f85\u8865\u91c7", "\u8868\u683c\u5bfc\u5165", "\u6863\u6848", "\u6e05\u6f9c\u4e66", "\u0051\u0069\u006e\u0067\u006c\u0061\u006e", "\u0052\u0061\u0064\u0061\u0072", "\u0047\u0072\u006f\u006b", "\u5de1\u67e5\u96f7\u8fbe", "\u5f85\u7ad9\u5185\u56de\u67e5", "\u89c2\u5bdf\u4f4d"];
  const data = read("src/impersonation.json");
  const tpl = read("src/template.html");
  const start = tpl.indexOf("仿冒专区（v2.2.0）");
  const css = tpl.slice(start, tpl.indexOf("</style>", start));
  const jsStart = tpl.indexOf("// ===== 仿冒专区（v2.2.0）");
  const js = tpl.slice(jsStart, tpl.indexOf("function render() {", jsStart));
  assert.ok(start > 0 && jsStart > 0, "impersonation blocks present");
  for (const word of banned) {
    for (const [name, text] of [["data", data], ["css", css], ["js", js]]) {
      assert.ok(!text.toLowerCase().includes(word.toLowerCase()), name + " contains " + word);
    }
  }
});
