"use strict";

// v2.1.0 平台 LOGO 清晰度与同行排版回归：防止后续改版回退。
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "..");
const template = fs.readFileSync(path.join(SRC, "template.html"), "utf8");
const buildPy = fs.readFileSync(path.join(SRC, "build.py"), "utf8");
const indexPath = path.join(SRC, "..", "index.html");

function cssRules(css, selector) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const sels = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (sels.includes(selector)) out.push(m[2]);
  }
  return out;
}
function decl(body, prop) {
  const m = body.match(new RegExp("(?:^|;)\\s*" + prop + "\\s*:\\s*([^;]+)"));
  return m ? m[1].trim() : null;
}
function lastDecl(rules, prop) {
  let v = null;
  for (const r of rules) { const d = decl(r, prop); if (d !== null) v = d; }
  return v;
}
const styleBlocks = [...template.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");

test("platform icons are built as vector SVG with viewBox and geometricPrecision", () => {
  assert.match(buildPy, /def normalize_platform_marks\(/);
  assert.match(buildPy, /platforms = normalize_platform_marks\(platforms\)/);
  if (!fs.existsSync(indexPath)) return;
  const html = fs.readFileSync(indexPath, "utf8");
  const m = html.match(/const PLATFORMS = (\[.*?\]);\n/s);
  assert.ok(m, "PLATFORMS not found in index.html");
  const platforms = JSON.parse(m[1]);
  assert.ok(platforms.length >= 20, "unexpected platform count");
  for (const p of platforms) {
    const key = p.keys[0];
    assert.ok(!/<image\b/i.test(p.svg), key + " uses an embedded bitmap");
    assert.ok(!/data:image\//i.test(p.svg), key + " embeds raster data");
    const root = p.svg.match(/^<svg[^>]*>/);
    assert.ok(root, key + " has no svg root");
    assert.match(root[0], /viewBox="/, key + " missing viewBox");
    assert.match(root[0], /shape-rendering="geometricPrecision"/, key + " missing geometricPrecision");
    assert.ok(!/\s(width|height)="/.test(root[0]), key + " hardcodes pixel width/height");
  }
  const xhs = platforms.find((p) => p.keys.includes("小红书"));
  assert.ok(xhs && /class="mark-xhs mark-wordmark"/.test(xhs.svg), "小红书 should use the vector wordmark");
});

test("platform text inherits size, weight, line-height and color", () => {
  const plat = cssRules(styleBlocks, ".plat");
  const name = cssRules(styleBlocks, ".plat .plat-name");
  for (const prop of ["font-size", "font-weight", "color"]) {
    assert.equal(lastDecl(plat, prop), "inherit", ".plat " + prop);
  }
  assert.equal(lastDecl(plat, "line-height"), "inherit", ".plat line-height");
  for (const prop of ["font-size", "font-weight", "line-height", "color"]) {
    assert.equal(lastDecl(name, prop), "inherit", ".plat-name " + prop);
  }
  assert.equal(lastDecl(plat, "display"), "inline-flex");
  assert.equal(lastDecl(plat, "align-items"), "center");
  const inline = cssRules(styleBlocks, ".plat-inline");
  assert.equal(lastDecl(inline, "display"), "inline-flex");
  assert.equal(lastDecl(inline, "align-items"), "center");
  assert.equal(lastDecl(inline, "line-height"), "inherit");
  assert.equal(lastDecl(cssRules(styleBlocks, ".row-line .lbl"), "font-size"), "inherit", "list label font-size");
});

test("platform icons are sized in em and never in fixed pixels", () => {
  const svg = cssRules(styleBlocks, ".plat svg");
  assert.match(lastDecl(svg, "width") || "", /^[\d.]+em$/);
  assert.match(lastDecl(svg, "height") || "", /^[\d.]+em$/);
  assert.equal(lastDecl(svg, "shape-rendering"), "geometricPrecision");
  const xhs = cssRules(styleBlocks, ".plat svg.mark-xhs");
  assert.match(lastDecl(xhs, "height") || "", /^[\d.]+em$/);
  assert.ok(!/px/.test(lastDecl(xhs, "width") || ""), "小红书 width must not be px");
  for (const sel of [".plat", ".plat svg", ".plat svg.mark-xhs", ".plat .plat-name", ".plat-inline", ".links li .plat"]) {
    for (const r of cssRules(styleBlocks, sel).slice(-1)) {
      assert.ok(!/font-size\s*:\s*[\d.]+(px|rem|pt)/.test(r), sel + " sets a fixed font-size");
    }
  }
});

test("platform markup keeps the shared plat component", () => {
  assert.match(template, /<span class="plat">\$\{p\.svg\}<span class="plat-name">/);
  assert.match(template, /const cls = \["plat", "plat-inline"\]/);
  assert.match(template, /<span class="plat" aria-hidden="true">\$\{p\.svg\}<\/span>/);
});

test("current 7 non-archive entries carry no stiff workflow wording", () => {
  const banned = ["立案", "成规模现象簇", "现象簇", "满屏簇", "补档绕审", "内部种子池"];
  const raw = JSON.parse(fs.readFileSync(path.join(SRC, "clues-raw.json"), "utf8"));
  const tags = JSON.parse(fs.readFileSync(path.join(SRC, "risk-tags.json"), "utf8"));
  const ids = ["DOM-185", "DOM-177", "DOM-176", "RAD-625", "RAD-624", "RAD-619", "RAD-590"];
  const byId = new Map(raw.clues.map((c) => [c.id, c]));
  const tagMap = tags.tags || tags;
  for (const id of ids) {
    const c = byId.get(id);
    assert.ok(c, id + " missing");
    const blob = JSON.stringify(c) + JSON.stringify(tagMap[id] || {});
    for (const w of banned) assert.ok(!blob.includes(w), id + " contains " + w);
    for (const w of ["簇"]) if (id.startsWith("DOM")) assert.ok(!String(c.title).includes(w), id + " title contains 簇");
  }
  for (const id of ["DOM-185", "DOM-177", "DOM-176"]) {
    assert.ok(JSON.stringify(byId.get(id).history).includes("境内巡查发现并收录。"), id + " history");
  }
  for (const id of ["RAD-625", "RAD-624", "RAD-619", "RAD-590"]) {
    assert.ok(JSON.stringify(byId.get(id).history).includes("境外巡查发现并收录。"), id + " history");
  }
});

// 纯文字字标平台（小红书）：字标本身就是平台名，右侧不再重复输出平台名黑字。
function visibleText(html) {
  return String(html)
    .replace(/<span class="plat-name sr-only">[\s\S]*?<\/span>/g, "")
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
}
function loadPlatformRenderers() {
  const html = fs.readFileSync(indexPath, "utf8");
  const pm = html.match(/const PLATFORMS = (\[.*?\]);\n/s);
  assert.ok(pm, "PLATFORMS not found in index.html");
  const start = template.indexOf("    const esc = ");
  const end = template.indexOf("    const DOMAIN_TAGS");
  assert.ok(start > 0 && end > start, "platform renderer source not found");
  const ctx = { PLATFORMS: JSON.parse(pm[1]) };
  vm.createContext(ctx);
  vm.runInContext(template.slice(start, end) + "\nthis.api = { plat, platOne, decorateText, linkLabel, isWordmark };", ctx);
  return { api: ctx.api, platforms: ctx.PLATFORMS };
}

test("wordmark platforms never repeat the platform name as visible text", () => {
  if (!fs.existsSync(indexPath)) return;
  const { api, platforms } = loadPlatformRenderers();
  const wordmarks = platforms.filter((p) => api.isWordmark(p.svg));
  assert.ok(wordmarks.some((p) => p.keys.includes("小红书")), "小红书 must be treated as a wordmark");
  for (const p of wordmarks) {
    const name = p.keys[0];
    const standalone = api.plat(name);
    assert.match(standalone, /class="plat plat-wordmark"/, name + " standalone uses wordmark wrapper");
    assert.match(standalone, /<span class="plat-name sr-only">/, name + " keeps screen-reader name");
    assert.equal(visibleText(standalone).trim(), "", name + " standalone shows duplicated name: " + visibleText(standalone));
    const inline = api.decorateText("境外频道正搬运" + name + "笔记拼图截图外传");
    assert.match(inline, /plat-wordmark/, name + " inline uses wordmark wrapper");
    const vis = visibleText(inline);
    assert.ok(!vis.includes(name), name + " inline still shows the name as text: " + vis);
    assert.ok(!new RegExp(name + "\s*" + name).test(vis.replace(/\s+/g, " ")), name + " repeated");
  }
  // 其他平台仍保留图标 + 平台名
  const douyin = api.plat("抖音");
  assert.equal(visibleText(douyin).trim(), "抖音");
  assert.ok(!/sr-only/.test(douyin));
});

test("built pages contain no visible 小红书 小红书 repetition", () => {
  if (!fs.existsSync(indexPath)) return;
  const html = fs.readFileSync(indexPath, "utf8");
  const rendered = [...html.matchAll(/<span class="plat[^"]*">\s*(<svg[^>]*mark-xhs[\s\S]*?<\/svg>)\s*<span class="plat-name([^"]*)">/g)];
  for (const m of rendered) assert.match(m[2], /sr-only/, "static 小红书 markup repeats the name");
  const css = styleBlocks;
  const sr = cssRules(css, ".plat .plat-name.sr-only");
  assert.ok(sr.length >= 1, "sr-only rule missing");
  assert.match(sr[sr.length - 1], /clip:\s*rect\(0,\s*0,\s*0,\s*0\)/);
  const wm = cssRules(css, ".plat svg.mark-xhs");
  const h = lastDecl(wm, "height") || "";
  const em = parseFloat(h);
  assert.ok(/em$/.test(h) && em >= 0.95 && em <= 1.1, "wordmark height should match adjacent text height, got " + h);
});
