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
    assert.match(html, /站内内容有新更新/, name + ": site update notice copy");
  assert.match(html, /steady_good:\s*\{\s*label:\s*"稳中向好"/, name + ": steady_good registered in unified update popup");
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

test("v2.4.1 sorts steady items strictly by sgCode numeric descending even when discoveredAtMs is out of order", () => {
  const vm = require("node:vm");
  const codeNumMatch = tpl.match(/function steadyCodeNum\(item\) \{[\s\S]*?\n    \}/);
  const sortMatch = tpl.match(/function sortSteadyItems\(items\) \{[\s\S]*?\n    \}/);
  assert.ok(codeNumMatch && sortMatch, "steadyCodeNum and sortSteadyItems exist in template");

  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(codeNumMatch[0] + "\n" + sortMatch[0], ctx);

  const sample = [
    { sgCode: "SG-001", id: "SEED-20261224-001", discoveredAtMs: 1797995160000, discoveredAt: "2026-12-23 11:06" },
    { sgCode: "SG-004", id: "SEED-20261224-004", discoveredAtMs: 1797686160000, discoveredAt: "2026-12-19 21:16" },
    { sgCode: "SG-028", id: "SEED-20261227-028", discoveredAtMs: 1798370760000, discoveredAt: "2026-12-27 19:26" },
    { sgCode: "SG-002", id: "SEED-20261224-002", discoveredAtMs: 1797995100000, discoveredAt: "2026-12-23 11:05" },
    { sgCode: "SG-010", id: "SEED-20261225-010", discoveredAtMs: 1798165800000, discoveredAt: "2026-12-25 10:30" },
  ];
  const sorted = ctx.sortSteadyItems(sample);
  assert.deepEqual(
    sorted.map((x) => x.sgCode),
    ["SG-028", "SG-010", "SG-004", "SG-002", "SG-001"],
    "SG-004 stays between SG-010 and SG-002 despite earlier discoveredAtMs"
  );
  assert.equal(sorted[sorted.length - 1].sgCode, "SG-001", "bottom item is SG-001");
});

test("v2.4.1 removes 已进正式库 and never renders legacy DOM-/RAD- prefixes", () => {
  for (const [name, html] of [["src/template.html", tpl], ["index.html", built]]) {
    assert.doesNotMatch(html, /已进正式库/, name + ": zero 已进正式库 copy");
  }

  const vm = require("node:vm");
  const normMatch = tpl.match(/function steadyNormTitle\(s\) \{[\s\S]*?\n    \}/);
  const matchFn = tpl.match(/function steadyMatchActiveClueByTitle\(title\) \{[\s\S]*?\n    \}/);
  const resolveMatch = tpl.match(/function resolveSteadyPromoted\(item\) \{[\s\S]*?\n    \}/);
  const htmlMatch = tpl.match(/function promotedBadgeHtml\(promotedId\) \{[\s\S]*?function steadyPromotedHtml\(item\) \{[\s\S]*?\n    \}/);
  assert.ok(normMatch && matchFn && resolveMatch && htmlMatch, "promoted helpers exist in template");

  const ctx = {
    MOD_MAIN: "risk_main",
    MOD_OVER: "overseas",
    CLUES: [
      { id: "IR-003", module: "risk_main", title: "哔哩哔哩「【分配TV】」固定前缀批量搬运炫富切片及评论区刷屏反讽「侵吞国有资产」煽动阶层对立" },
      { id: "OS-004", module: "overseas", title: "小红书多帖复用同款引用卡模板，集中炒作西安赛格事件「水军洗白」说法" },
    ],
    clueModule: (c) => c.module,
    esc: (s) => String(s || ""),
  };
  vm.createContext(ctx);
  vm.runInContext([normMatch[0], matchFn[0], resolveMatch[0], htmlMatch[0]].join("\n"), ctx);

  // Direct IR-xxx -> 已进主库
  const irHtml = ctx.steadyPromotedHtml({ promotedId: "IR-010", title: "测试主库" });
  assert.match(irHtml, /已进主库 · <b>IR-010<\/b>/);

  // Direct OS-xxx -> 已进境外
  const osHtml = ctx.steadyPromotedHtml({ promotedId: "OS-010", title: "测试境外" });
  assert.match(osHtml, /已进境外 · <b>OS-010<\/b>/);

  // Legacy DOM-xxx with matching active clue -> remapped to IR-003, zero DOM-
  const domRemapped = ctx.steadyPromotedHtml({
    promotedId: "DOM-185",
    title: "哔哩哔哩「【分配TV】」固定前缀标签批量搬运炫富切片及评论区刷屏反讽「侵吞国有资产」煽动阶层对立簇",
  });
  assert.match(domRemapped, /已进主库 · <b>IR-003<\/b>/);
  assert.doesNotMatch(domRemapped, /DOM-|RAD-|已进正式库/);

  // Legacy RAD-xxx with matching active clue -> remapped to OS-004, zero RAD-
  const radRemapped = ctx.steadyPromotedHtml({
    promotedId: "RAD-625",
    title: "小红书多帖复用同款引用卡模板，集中炒作西安赛格事件「水军洗白」说法",
  });
  assert.match(radRemapped, /已进境外 · <b>OS-004<\/b>/);
  assert.doesNotMatch(radRemapped, /DOM-|RAD-|已进正式库/);

  // Unmatched legacy DOM-/RAD- -> empty string (never leak legacy ID)
  assert.equal(ctx.steadyPromotedHtml({ promotedId: "DOM-999", title: "不存在的旧条目" }), "");
  assert.equal(ctx.steadyPromotedHtml({ promotedId: "RAD-999", title: "不存在的境外旧条目" }), "");
});
