"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

function platforms(file) {
  const html = read(file);
  const m = html.match(/const PLATFORMS = (\[.*?\]);\n/s);
  assert.ok(m, file + " PLATFORMS");
  return JSON.parse(m[1]);
}

const REQUIRED = {
  "凤凰网": "凤凰网",
  "腾讯新闻": "腾讯新闻",
  "新浪财经": "新浪财经",
  "联合早报": "联合早报",
  "Instagram": "Instagram",
  "高德地图": "高德地图",
  "今日头条": "今日头条",
  "游民星空": "游民星空",
};

test("v2.12.1 official media and platform marks share one registry", () => {
  const list = platforms("index.html");
  for (const key of Object.keys(REQUIRED)) {
    const hit = list.find((p) => (p.keys || []).includes(key));
    assert.ok(hit, key + " missing from PLATFORMS");
    assert.ok(!/<image\b/i.test(hit.svg), key + " uses an embedded bitmap");
    assert.ok(!/data:image\//i.test(hit.svg), key + " embeds raster data");
    assert.ok(!/<text[\s>]/i.test(hit.svg), key + " uses a text glyph icon");
    assert.match(hit.svg, /viewBox="/, key + " missing viewBox");
  }
  const sina = list.find((p) => p.keys.includes("新浪财经"));
  assert.ok(sina.keys.includes("新浪网") && sina.keys.includes("新浪新闻"));
  const template = read("src/template.html");
  assert.equal(template.includes("CU_NEWS_LOGOS"), false, "special page must not keep a separate news logo table");
  assert.match(template, /function seMediaMark/);
  assert.match(template, /matchPlatform\(label\)/);
});

test("v2.12.1 media without a clear official mark stay text only", () => {
  const list = platforms("index.html");
  for (const name of ["澎湃新闻", "网易新闻", "极目新闻", "正义网", "搜狐新闻", "央视新闻", "警方通报", "校方通报"]) {
    const hit = list.find((p) => (p.keys || []).includes(name));
    assert.equal(hit, undefined, name + " should stay plain text");
  }
});
