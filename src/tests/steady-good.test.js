"use strict";

// v2.4.0【稳中向好】模块结构、视觉红线、接口联调口径与禁词回归测试
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const tpl = read("src/template.html");
const built = read("index.html");

test("v2.4.0 tab bar places 稳中向好 after 境外态势 with red scarf SVG and crimson styling", () => {
  for (const [name, html] of [["src/template.html", tpl], ["index.html", built]]) {
    const overIdx = html.indexOf('data-catalog-path="${MOD_OVER}"');
    const steadyIdx = html.indexOf('data-catalog-path="${MOD_STEADY}"');
    assert.ok(overIdx > 0 && steadyIdx > overIdx, name + ": 稳中向好 tab follows 境外态势");
    assert.match(html, /class="steady-scarf" viewBox="0 0 64 64" width="20" height="20"/, name + ": 20px red scarf SVG");
    assert.match(html, /\.steady-tab[\s\S]*?color:\s*#B91C1C\s*!important/, name + ": crimson tab text");
    assert.match(html, /<span class="steady-tab-label">稳中向好<\/span>/, name + ": tab label");
  }
});

test("v2.4.0 banner and guest gate use bilingual seal without yellow SG badge or draft helper text", () => {
  for (const [name, html] of [["src/template.html", tpl], ["index.html", built]]) {
    assert.match(html, /class="sg-head3-en">STEADY GOOD<\/span>/, name + ": banner STEADY GOOD");
    assert.match(html, /class="sg-stamp-cn">稳中向好<\/span><i class="sg-stamp-rule"><\/i><span class="sg-stamp-en">STEADY GOOD<\/span>/, name + ": bilingual seal");
    assert.match(html, /此栏目仅对已登录团队成员开放/, name + ": guest gate copy");
    assert.match(html, /data-steady-login/, name + ": guest gate Google login trigger");
    assert.doesNotMatch(html, /sg-head3-code/, name + ": no yellow SG badge");
    assert.doesNotMatch(html, /仅登录后可见\s*·\s*实时同步/, name + ": no draft helper text");
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/, name + ": no external font URL");
  }
});

test("v2.4.0 integrates steadySeedsApi list/meta and keeps NOTIFICATIONS_ENABLED false", () => {
  for (const [name, html] of [["src/template.html", tpl], ["index.html", built]]) {
    assert.match(html, /const NOTIFICATIONS_ENABLED = false;/, name + ": notifications remain disabled");
    assert.match(html, /callFn\("steadySeedsApi",\s*\{\s*action:\s*"list"\s*\}\)/, name + ": steadySeedsApi list call");
    assert.match(html, /callFn\("steadySeedsApi",\s*\{\s*action:\s*"meta"\s*\}\)/, name + ": steadySeedsApi meta poll");
    assert.match(html, /【稳中向好】有新线索更新/, name + ": site update notice copy");
    assert.match(html, /window\.openLightboxGallery/, name + ": reuses site gallery lightbox");
  }
});

test("v2.4.0 steady-good code contains zero forbidden internal terms", () => {
  const start = tpl.indexOf("/* v2.4.0【稳中向好】");
  const end = tpl.indexOf("function pathSwitchHtml()");
  const jsStart = tpl.indexOf("const STEADY_SCARF_SVG");
  const jsEnd = tpl.indexOf("function renderListChrome()");
  assert.ok(start > 0 && end > start && jsStart > 0 && jsEnd > jsStart, "steady-good sections located");
  const slice = tpl.slice(start, start + 9000) + "\n" + tpl.slice(jsStart, jsEnd + 2000);
  const banned = [
    /内部种子池/,
    /种子池/,
    /满屏簇/,
    /观察位/,
    /档案/,
    /Qinglan/i,
    /清澜书/,
    /Grok/i,
    /Radar/i,
    /巡查雷达/,
    /第\s*\d+\s*轮/,
    /仅登录后可见\s*·\s*实时同步/,
  ];
  for (const re of banned) {
    assert.doesNotMatch(slice, re, "forbidden term matched: " + re);
  }
});
