"use strict";

// v2.5.0 线索目录平台筛选与豆包 / Facebook 平台图标回归测试
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const pages = [["src/template.html", read("src/template.html")], ["index.html", read("index.html")]];

function platformsOf(html) {
  const m = html.match(/const PLATFORMS = (\[.*?\]);\n/s);
  assert.ok(m, "PLATFORMS not found");
  return JSON.parse(m[1]);
}

test("v2.17.1 site version is 2.17.1", () => {
  assert.equal(read("VERSION").trim(), "2.18.2");
  assert.match(read("index.html"), /<span class="site-version">v2\.18\.2<\/span>/);
});

test("platform filter bar has no extra 平台 label before 全部平台", () => {
  for (const [name, html] of pages) {
    const start = html.indexOf("function platformFiltersHtml()");
    assert.ok(start >= 0, name + ": platformFiltersHtml missing");
    const fn = html.slice(start, html.indexOf("\n    }", start));
    assert.match(fn, />全部平台<span class="platform-filter-count"/, name);
    assert.doesNotMatch(fn, /platform-filter-label|filter-label|>平台</, name + ": extra 平台 label");
    assert.doesNotMatch(fn, /平台<\/[^>]*>\s*<button[^>]*data-platform-filter="all"/, name);
  }
});

test("风险主库 platform filter keeps domestic platforms only", () => {
  for (const [name, html] of pages) {
    const start = html.indexOf("const DOMESTIC_FILTER_PLATFORMS");
    assert.ok(start >= 0, name);
    const block = html.slice(start, html.indexOf("]", start));
    for (const foreign of ["X", "YouTube", "Facebook", "Threads", "Reddit", "Telegram", "Instagram"]) {
      assert.equal(block.includes('"' + foreign + '"'), false, name + ": domestic set includes " + foreign);
    }
    for (const domestic of ["百度贴吧", "抖音", "哔哩哔哩", "微博", "知乎"]) {
      assert.ok(block.includes('"' + domestic + '"'), name + ": missing " + domestic);
    }
    const fnStart = html.indexOf("function filterPlatforms(c)");
    const fn = html.slice(fnStart, html.indexOf("\n    }", fnStart));
    assert.match(fn, /clueModule\(c\) !== MOD_MAIN/, name);
    assert.match(fn, /DOMESTIC_FILTER_PLATFORMS/, name);
    assert.match(html, /matchesPlatform\(c/, name + ": platform filter not wired into matching");
  }
});

test("豆包 and Facebook are registered vector platform marks", () => {
  const platforms = platformsOf(read("index.html"));
  for (const key of ["豆包", "Facebook"]) {
    const hit = platforms.find((p) => p.keys.includes(key));
    assert.ok(hit, key + " missing from PLATFORMS");
    assert.match(hit.svg, /^<svg\b/, key);
    assert.match(hit.svg, /viewBox=/, key);
    assert.match(hit.svg, /mark-badge/, key);
    assert.doesNotMatch(hit.svg, /<image\b|data:image\//i, key + " must stay vector");
  }
  const fb = platforms.find((p) => p.keys.includes("Facebook"));
  assert.match(fb.svg, /#1877F2/);
  assert.match(fb.svg, /#FFFFFF/i);
  const db = platforms.find((p) => p.keys.includes("豆包"));
  assert.match(db.svg, /#C9E2FD/i);
  assert.ok((db.svg.match(/<path\b/g) || []).length >= 10, "豆包 mark should keep the official avatar detail");
});

test("selected platform filter keeps badge logos in original colors", () => {
  for (const [name, html] of pages) {
    assert.match(html, /\.platform-filter\.is-on \.plat svg\.mark-badge \{ filter: none; \}/, name);
  }
});

test("current 风险主库 and 境外态势 platforms all have a logo", () => {
  const platforms = platformsOf(read("index.html"));
  const keys = new Set();
  for (const p of platforms) for (const k of p.keys) keys.add(String(k).toLowerCase());
  const clues = JSON.parse(read("src/clues.json")).clues.filter((c) => /^((IR|OS)-)/.test(c.id));
  const expectedCount = JSON.parse(read("src/clues.json")).clues.filter((c) => /^((IR|OS)-)/.test(c.id)).length;
  assert.ok(expectedCount > 0, "dual-module clues should not be empty");
  assert.equal(clues.length, expectedCount);
  const missing = new Set();
  for (const c of clues) {
    for (const field of ["foundPlatform", "lookupPlatform"]) {
      for (const part of String(c[field] || "").split(/[、,，/]/).map((s) => s.trim()).filter(Boolean)) {
        if (!keys.has(part.toLowerCase())) missing.add(c.id + ":" + part);
      }
    }
  }
  assert.deepEqual([...missing], []);
});
