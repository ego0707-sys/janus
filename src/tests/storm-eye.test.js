"use strict";

// v2.7.0【风暴眼】热点网暴与开盒苗头专区回归测试
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("v2.7.0 storm-eye nav is present right after 仿冒专区 on main site and archive", () => {
  const pages = {
    "src/template.html": read("src/template.html"),
    "index.html": read("index.html"),
    "archive.html": read("archive.html"),
    "src/archive-template.html": read("src/archive-template.html"),
  };
  for (const [name, html] of Object.entries(pages)) {
    const imp = html.indexOf("仿冒专区</a>");
    const storm = html.indexOf("风暴眼</a>");
    assert.ok(imp >= 0 && storm > imp, name + ": 风暴眼 follows 仿冒专区");
    assert.ok(storm - imp < 120, name + ": 风暴眼 is immediately after 仿冒专区");
  }
  assert.match(read("index.html"), /href="#storm-eye" data-nav-storm-eye/);
  assert.match(read("archive.html"), /href="index\.html#storm-eye">风暴眼<\/a>/);
});

test("v2.7.0 src/storm-eye.json matches schema for both empty and populated datasets", () => {
  const data = JSON.parse(read("src/storm-eye.json"));
  const items = Array.isArray(data) ? data : data.items;
  assert.ok(Array.isArray(items), "items is an array");
  const validCategories = new Set(["未成年人", "公警", "公职人员", "饭圈", "性别对立"]);
  const validStages = new Set(["围攻起势", "已现开盒"]);
  const validPaths = new Set(["境内发酵", "境外起头 → 境内扩散"]);
  for (const item of items) {
    assert.match(item.id, /^WB-\d{3,}$/, "valid WB-NNN id: " + item.id);
    assert.ok(typeof item.title === "string" && item.title.trim().length > 0, item.id + " has title");
    assert.ok(validCategories.has(item.category), item.id + " valid category: " + item.category);
    assert.ok(validStages.has(item.stage), item.id + " valid stage: " + item.stage);
    assert.ok(validPaths.has(item.path), item.id + " valid path: " + item.path);
    assert.ok(Array.isArray(item.platforms) && item.platforms.length > 0, item.id + " has platforms");
    assert.ok(typeof item.summary === "string" && item.summary.trim().length >= 40, item.id + " has summary");
    assert.ok(Array.isArray(item.timeline), item.id + " timeline is array");
    assert.ok(Array.isArray(item.samples), item.id + " samples is array");
  }
});

test("v2.7.0 storm-eye section uses 事件简述 and contains zero forbidden internal terms", () => {
  const tpl = read("src/template.html");
  const cssStart = tpl.indexOf("===== 风暴眼（v2.6.0） =====");
  const jsStart = tpl.indexOf("// ===== 风暴眼（v2.6.0） =====");
  assert.ok(cssStart > 0 && jsStart > cssStart, "storm-eye CSS & JS markers present");
  const jsEnd = tpl.indexOf("function render() {", jsStart);
  const block = tpl.slice(cssStart, cssStart + 9000) + tpl.slice(jsStart, jsEnd);
  assert.equal(tpl.includes("苗头研判"), false, "template no longer contains 苗头研判");
  assert.ok(block.includes('<h2 class="sec">事件简述</h2>'), "detail heading uses 事件简述");
  for (const bad of ["Qinglan", "清澜书", "Radar", "Grok", "巡查雷达", "阿兰", "Craft", "Forge", "Nimbus"]) {
    assert.equal(block.includes(bad), false, "forbidden term found: " + bad);
  }
});

test("v2.7.0 alignPlatformMarks probes inline wordmarks on their own line and guards cross-line jumps", () => {
  const tpl = read("src/template.html");
  const fnStart = tpl.indexOf("function referenceBaseline(plat)");
  const fnEnd = tpl.indexOf("function schedule()", fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, "alignment block present");
  const code = tpl.slice(fnStart, fnEnd);
  const inlineIdx = code.indexOf("if (!parentIsFlex(plat))");
  const sibIdx = code.indexOf('parent.querySelectorAll(".plat .plat-name:not(.sr-only)")');
  assert.ok(inlineIdx > 0 && sibIdx > inlineIdx, "inline flow probe runs BEFORE sibling search");
  assert.match(code, /sameVisualRow\(plat,/, "flex sibling lookup checks sameVisualRow");
  assert.match(code, /Math\.abs\(shift\)\s*<=\s*b\.height\s*\*\s*0\.85/, "shift magnitude guarded against cross-line jumps");
});

// Helper to execute storm-eye functions from built index.html in a minimal VM
function loadStormEyeRuntime() {
  const html = read("index.html");
  const start = html.indexOf("// ===== 风暴眼（v2.6.0） =====");
  const end = html.indexOf("function render() {", start);
  assert.ok(start > 0 && end > start, "built index.html contains storm-eye runtime");
  const slice = html.slice(start, end);

  const appEl = { innerHTML: "" };
  const listeners = {};
  const ctx = {
    window: {
      STORM_EYE_DATA: undefined,
      __alignPlatformMarks: () => {},
      scrollTo: () => {},
      scrollY: 0,
    },
    document: {
      title: "",
      activeElement: null,
      documentElement: { scrollTop: 0 },
      getElementById: (id) => (id === "app" ? appEl : null),
      querySelector: () => null,
      addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    },
    location: { hash: "#storm-eye" },
    requestAnimationFrame: (fn) => fn(),
    esc: (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    platOne: (name) => '<span class="plat"><svg></svg><span class="plat-name">' + name + "</span></span>",
    decorateText: (raw) => String(raw ?? "").replace(/(抖音|贴吧|Telegram|微博|小红书|哔哩哔哩|快手)/g, '<span class="plat plat-inline"><svg></svg><span class="plat-name">$1</span></span>'),
    telegramPreviewUrl: (u) => String(u).replace(/^https?:\/\/t\.me\/([A-Za-z][A-Za-z0-9_]{3,})\/(\d+)\/?$/, "https://t.me/s/$1/$2"),
    brandHtml: () => '<a class="brand" href="#">JANUS</a>',
    archiveLinkHtml: () => '<a class="archive-link" href="archive.html">历史存档</a>',
    accountHtml: () => "",
    siteNavHtml: (active) => '<nav class="site-nav" data-active="' + active + '"></nav>',
    syncOverlays: () => {},
    render: () => {},
    parseFound: (s) => Date.parse(String(s || "").replace(" ", "T") + "+08:00") || 0,
    beijingDateISO: (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10),
    beijingTodayISO: () => "2026-12-29",
    addDaysISO: (iso, delta) => {
      const d = new Date(iso + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + delta);
      return d.toISOString().slice(0, 10);
    },
  };
  vm.createContext(ctx);
  vm.runInContext(
    slice + "\nthis.__exports = { seFilter, stormEyeItems, seFiltered, renderStormEyeList, renderStormEyeDetail, seFiltersHtml, seLedgerHtml, seStatsHtml };",
    ctx
  );
  return { ctx, appEl, api: ctx.__exports };
}

test("v2.7.0 renders cleanly in both empty state and real populated dataset with 4-row filter controls", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  // 1) Explicit empty state
  ctx.window.STORM_EYE_DATA = { updatedAt: "2026-12-29 15:00", items: [] };
  api.renderStormEyeList();
  const hEmpty = appEl.innerHTML;
  assert.match(hEmpty, /暂无已收录事件，完成首轮核验后将按发现时间倒序展示。/);
  assert.match(hEmpty, /id="se-search"/);
  assert.match(hEmpty, /发现时间/);
  assert.match(hEmpty, /data-se-time="days3"/);
  assert.match(hEmpty, /data-se-time="days7"/);
  assert.match(hEmpty, /data-se-time="days15"/);
  assert.match(hEmpty, /重点类别/);
  assert.match(hEmpty, /涉事平台/);
  assert.match(hEmpty, /风险阶段/);
  assert.match(hEmpty, /传播路径/);
  assert.equal((hEmpty.match(/<div class="se-row/g) || []).length, 4, "exactly 4 filter rows");

  // 2) Real src/storm-eye.json dataset
  const realData = JSON.parse(read("src/storm-eye.json"));
  ctx.window.STORM_EYE_DATA = realData;
  api.renderStormEyeList();
  const hReal = appEl.innerHTML;
  assert.equal((hReal.match(/<div class="se-row/g) || []).length, 4, "4 filter rows with real data");
  for (const item of realData.items) {
    assert.ok(hReal.includes(item.id), "list includes real item " + item.id);
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    assert.match(det, /<h2 class="sec">事件简述<\/h2>/, item.id + " detail has 事件简述");
    assert.equal(det.includes("苗头研判"), false, item.id + " detail has no 苗头研判");
  }
});

test("v2.7.0 6-dimension filtering, reverse numeric ID sort, and detail page rendering", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  ctx.window.STORM_EYE_DATA = {
    updatedAt: "2026-12-29 14:00",
    items: [
      {
        id: "WB-002",
        title: "测试事件二：某区窗口冲突",
        category: "公职人员",
        stage: "围攻起势",
        path: "境内发酵",
        platforms: ["小红书", "抖音"],
        summary: "在抖音和小红书扩散的办事纠纷围攻，多次提及小红书与抖音。",
        privacyNote: "工作人员隐私已脱敏。",
        discoveredAt: "2026-12-24 10:00",
        updatedAt: "2026-12-25 12:00",
        timeline: [{ time: "2026-12-24 10:00", platform: "抖音", tag: "境内源头", detail: "视频发酵" }],
        samples: [{ platform: "抖音", date: "2026-12-24", type: "评论区", summary: "集中挂人", url: "https://example.com/2" }],
      },
      {
        id: "WB-010",
        title: "测试事件十：校园纠纷学籍外泄",
        category: "未成年人",
        stage: "已现开盒",
        path: "境外起头 → 境内扩散",
        platforms: ["Telegram", "贴吧", "抖音"],
        summary: "境外Telegram流出后在贴吧与抖音扩散。",
        privacyNote: "学生姓名与学籍信息已全部遮盖。",
        discoveredAt: "2026-12-28 22:40",
        updatedAt: "2026-12-29 11:20",
        timeline: [
          { time: "2026-12-28 22:40", platform: "Telegram", tag: "境外源头", detail: "境外频道流出视频" },
          { time: "2026-12-29 11:20", platform: "贴吧", tag: "已现开盒", detail: "出现疑似学籍截图" },
        ],
        samples: [
          { platform: "Telegram", date: "2026-12-28", type: "频道帖文", summary: "隐私字段已遮盖", url: "https://t.me/demochan/123" },
        ],
      },
      {
        id: "WB-001",
        title: "测试事件一：旧性别对立帖",
        category: "性别对立",
        stage: "围攻起势",
        path: "境外起头 → 境内扩散",
        platforms: ["X", "微博"],
        summary: "十五天前的旧帖。",
        privacyNote: "已脱敏。",
        discoveredAt: "2026-12-10 09:00",
        updatedAt: "2026-12-11 09:00",
        timeline: [],
        samples: [],
      },
    ],
  };

  // Reverse numeric ID sort: WB-010, WB-002, WB-001
  assert.deepEqual(api.seFiltered().map((x) => x.id), ["WB-010", "WB-002", "WB-001"]);

  // Time filter: days3 (2026-12-27..29) -> WB-010; days7 (2026-12-23..29) -> WB-010, WB-002; days15 -> WB-010, WB-002
  api.seFilter.time = "days3";
  assert.deepEqual(api.seFiltered().map((x) => x.id), ["WB-010"]);
  api.seFilter.time = "days7";
  assert.deepEqual(api.seFiltered().map((x) => x.id), ["WB-010", "WB-002"]);
  api.seFilter.time = "all";

  // Combined 6-dimension filter
  api.seFilter.q = "学籍";
  api.seFilter.category = "未成年人";
  api.seFilter.platform = "贴吧";
  api.seFilter.stage = "已现开盒";
  api.seFilter.path = "境外起头 → 境内扩散";
  assert.deepEqual(api.seFiltered().map((x) => x.id), ["WB-010"]);

  // No-match filter renders empty state with reset button
  api.seFilter.platform = "微博";
  assert.equal(api.seFiltered().length, 0);
  const emptyLedger = api.seLedgerHtml();
  assert.match(emptyLedger, /当前筛选条件下暂无匹配事件/);
  assert.match(emptyLedger, /data-se-reset/);

  // Detail page rendering: 事件简述, inline platform logos, timeline, samples, telegram /s/ URL
  api.renderStormEyeDetail("WB-010");
  const det = appEl.innerHTML;
  assert.match(det, /测试事件十：校园纠纷学籍外泄/);
  assert.match(det, /<h2 class="sec">事件简述<\/h2>/);
  assert.equal(det.includes("苗头研判"), false);
  assert.match(det, /学生姓名与学籍信息已全部遮盖/);
  assert.match(det, /plat-inline/);
  assert.match(det, /扩散时间线/);
  assert.match(det, /去敏证据样本/);
  assert.match(det, /https:\/\/t\.me\/s\/demochan\/123/);
  assert.match(det, /打开原帖 ↗/);
});

const SE_SOCIAL_HOSTS = {
  X: ["x.com", "twitter.com"],
  微博: ["weibo.com", "weibo.cn"],
  抖音: ["douyin.com", "iesdouyin.com"],
  小红书: ["xiaohongshu.com", "xhslink.com"],
  贴吧: ["tieba.baidu.com"],
  哔哩哔哩: ["bilibili.com", "b23.tv"],
  快手: ["kuaishou.com", "kuaishou.cn", "gifshow.com"],
  Telegram: ["t.me", "telegram.me", "telegram.org"],
  YouTube: ["youtube.com", "youtu.be"],
  知乎: ["zhihu.com"],
  微信视频号: ["channels.weixin.qq.com"],
  Facebook: ["facebook.com", "fb.com", "fb.watch"],
  Instagram: ["instagram.com"],
  Reddit: ["reddit.com", "redd.it"],
  Threads: ["threads.net", "threads.com"],
  豆包: ["doubao.com"],
};

function seHostOf(url) {
  try {
    return (new URL(String(url || "").trim()).hostname || "").toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

function seHostMatches(host, allowed) {
  return allowed.some((h) => host === h || host.endsWith("." + h));
}

function seSocialPlatformForHost(host) {
  if (!host) return null;
  let best = null;
  let bestLen = -1;
  for (const [name, hosts] of Object.entries(SE_SOCIAL_HOSTS)) {
    for (const h of hosts) {
      if ((host === h || host.endsWith("." + h)) && h.length > bestLen) {
        best = name;
        bestLen = h.length;
      }
    }
  }
  return best;
}

test("v2.7.0 storm-eye sample platform must match the sample URL host", () => {
  const data = JSON.parse(read("src/storm-eye.json"));
  const problems = [];
  let checked = 0;
  for (const item of data.items || []) {
    for (const [idx, sample] of (item.samples || []).entries()) {
      checked += 1;
      const platform = String(sample.platform || "").trim();
      const host = seHostOf(sample.url);
      const social = Object.prototype.hasOwnProperty.call(SE_SOCIAL_HOSTS, platform);
      if (social) {
        if (!host || !seHostMatches(host, SE_SOCIAL_HOSTS[platform])) {
          problems.push(item.id + " sample " + idx + ": platform " + platform + " does not match host " + (host || "(missing)") + " " + sample.url);
        }
      }
      const hostPlatform = seSocialPlatformForHost(host);
      if (hostPlatform && platform !== hostPlatform) {
        problems.push(item.id + " sample " + idx + ": host " + host + " is " + hostPlatform + " but platform is " + platform);
      }
    }
  }
  assert.ok(checked > 0, "storm-eye samples exist");
  assert.deepEqual(problems, []);
});

test("v2.7.0 storm-eye detail distinguishes social posts from media reports across all events", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  const data = JSON.parse(read("src/storm-eye.json"));
  ctx.window.STORM_EYE_DATA = data;
  assert.ok(data.items.length >= 8, "expected real storm-eye events");

  let totalSocial = 0;
  let totalMedia = 0;
  for (const item of data.items) {
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    const block = det.slice(det.indexOf("去敏证据样本"));
    const samples = Array.isArray(item.samples) ? item.samples : [];
    const expectedSocial = samples.filter((s) => !s.platform || Boolean(SE_SOCIAL_HOSTS[s.platform])).length;
    const expectedMedia = samples.length - expectedSocial;
    totalSocial += expectedSocial;
    totalMedia += expectedMedia;
    const openCount = (block.match(/打开原帖 ↗/g) || []).length;
    const reportCount = (block.match(/查看报道 ↗/g) || []).length;
    assert.equal(openCount, expectedSocial, item.id + " social post button count");
    assert.equal(reportCount, expectedMedia, item.id + " media report button count");
    if (expectedMedia > 0) {
      assert.match(block, /class="plat media-mark"/, item.id + " renders media-mark");
      assert.match(block, /mark-media/, item.id + " renders mark-media");
    } else {
      assert.equal(block.includes("media-mark"), false, item.id + " has no media-mark");
    }
  }
  assert.ok(totalSocial > 0, "has social post samples");
  assert.ok(totalMedia > 0, "has media report samples");
});

test("v2.7.0 storm-eye de-noises stats/filters, shows hit bar, and renders lead + 3-row structured brief", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  const data = JSON.parse(read("src/storm-eye.json"));
  ctx.window.STORM_EYE_DATA = data;

  // All 8 real events carry lead + 3-part brief
  for (const item of data.items) {
    assert.ok(item.lead && item.lead.length >= 25 && item.lead.length <= 80, item.id + " lead length");
    assert.ok(item.brief && item.brief.cause && item.brief.trend && item.brief.assessment, item.id + " structured brief");
  }

  // Unfiltered list: stat cell 1 is 全部事件, no 0-count badges, no per-platform counts, no hit bar
  api.renderStormEyeList();
  const listHtml = appEl.innerHTML;
  assert.match(listHtml, /<span class="k">全部事件<\/span>/);
  assert.equal(listHtml.includes('<span class="k">发酵中</span>'), false);
  assert.equal(listHtml.includes('<span class="n">0</span>'), false, "zero category badge omitted");
  assert.equal(listHtml.includes('<span class="time-filter-count">0</span>'), false, "zero time badge omitted");
  assert.equal(listHtml.includes('class="se-hit"'), false, "no hit bar when unfiltered");
  assert.equal((listHtml.match(/platform-filter-count/g) || []).length, 1, "count only on 全部平台");
  // List renders concise lead
  assert.ok(listHtml.includes("某知名男歌手因音乐节演出时长纠纷"), "WB-008 lead rendered");

  // Active filter: renders hit bar with count, removable chip, and reset button
  api.seFilter.path = "境内发酵";
  api.renderStormEyeList();
  const filteredHtml = appEl.innerHTML;
  assert.match(filteredHtml, /class="se-hit"/);
  assert.match(filteredHtml, /当前筛选命中 <b>\d+<\/b> \/ \d+ 起事件/);
  assert.match(filteredHtml, /传播路径：境内发酵/);
  assert.match(filteredHtml, /data-se-clear="path"/);
  assert.match(filteredHtml, /class="se-hit-reset" data-se-reset>重置筛选<\/button>/);
  api.seFilter.path = "all";

  // Detail page renders 3-row structured brief (起因 / 态势 / 研判)
  for (const item of data.items) {
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    assert.match(det, /class="se-brief"/, item.id + " has .se-brief");
    assert.match(det, /<span class="se-brief-k">起因<\/span>/, item.id + " has 起因");
    assert.match(det, /<span class="se-brief-k">态势<\/span>/, item.id + " has 态势");
    assert.match(det, /<span class="se-brief-k">研判<\/span>/, item.id + " has 研判");
    assert.match(det, /class="se-brief-row is-judge"/, item.id + " highlights 研判");
  }
});

test("v2.7.0 update.json includes 6 static module fingerprints and preserves legacy top-level fields", () => {
  const upd = JSON.parse(read("update.json"));
  for (const k of ["revision", "updatedAt", "updatedLabel", "clueCount", "topId", "modules"]) {
    assert.ok(Object.prototype.hasOwnProperty.call(upd, k), "update.json has " + k);
  }
  const expectedMods = ["risk_main", "overseas", "storm_eye", "impersonation", "topics", "industry"];
  for (const m of expectedMods) {
    const entry = upd.modules[m];
    assert.ok(entry && typeof entry === "object", "modules." + m + " exists");
    assert.equal(typeof entry.count, "number", "modules." + m + ".count is number");
    assert.equal(typeof entry.latestId, "string", "modules." + m + ".latestId is string");
    assert.match(entry.hash, /^[0-9a-f]{16}$/, "modules." + m + ".hash is 16-hex");
  }
  assert.equal(upd.modules.storm_eye.count, JSON.parse(read("src/storm-eye.json")).items.length);
  assert.equal(upd.modules.impersonation.count, JSON.parse(read("src/impersonation.json")).length);
});

test("v2.7.0 multi-module update popup diffs per module, skips style-only rebuilds, and merges dynamic modules", () => {
  const built = read("index.html");
  assert.match(built, /window\.__UPDATE_BASE__\s*=\s*\{/);
  assert.match(built, /站内内容有新更新/);
  assert.match(built, /刷新查看最新/);
  assert.match(built, /setInterval\(checkUpdate, 60 \* 1000\)/);

  const start = built.indexOf("(function setupUpdateNotice()");
  const end = built.indexOf("})();", start);
  assert.ok(start > 0 && end > start, "setupUpdateNotice slice found");
  const slice = built.slice(start, end + 5);

  const noticeEl = {
    classes: new Set(),
    attrs: {},
    classList: {
      add(c) { noticeEl.classes.add(c); },
      remove(c) { noticeEl.classes.delete(c); },
      contains(c) { return noticeEl.classes.has(c); }
    },
    setAttribute(k, v) { noticeEl.attrs[k] = v; }
  };
  const listEl = { innerHTML: "", addEventListener() {} };
  const timeEl = { textContent: "" };
  const noopEl = { hidden: false, addEventListener() {} };
  const els = {
    "update-notice": noticeEl,
    "update-list": listEl,
    "update-time": timeEl,
    "update-close": noopEl,
    "update-reload": noopEl,
    "update-later": noopEl,
    "notify-opt": noopEl,
  };
  const upd = JSON.parse(read("update.json"));
  const win = {
    __UPDATE_BASE__: { revision: upd.revision, modules: upd.modules }
  };
  const ctx = vm.createContext({
    window: win,
    document: {
      hidden: false,
      getElementById(id) { return els[id] || null; },
      addEventListener() {}
    },
    location: { href: "https://ego0707-sys.github.io/janus/", hash: "", replace() {} },
    URL,
    UPDATE_NOTICE_ENABLED: true,
    META: { revision: upd.revision },
    esc(s) { return String(s || "").replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])); },
    fetch: async () => ({ ok: false }),
    setInterval: () => 1,
    isSteadyLoggedIn: () => false,
    steadyState: { uid: "" },
    writeSteadyBaseline() {},
    writeExpBaseline() {},
    setCatalogPath() {},
    loadSteadyList() {},
    render() {},
    catalogPath: "risk_main",
    MOD_STEADY: "steady_good"
  });
  vm.runInContext(slice, ctx);

  // 1) Style-only rebuild (identical module hashes) triggers zero popup
  const none = win.__applyUpdateManifest(upd);
  assert.equal(none.length, 0);
  assert.equal(noticeEl.classList.contains("is-visible"), false);

  // 2) Multi-module static update (storm_eye +2, risk_main +1, impersonation +3)
  const next = JSON.parse(JSON.stringify(upd));
  next.modules.storm_eye = { count: upd.modules.storm_eye.count + 2, latestId: "WB-010", hash: "1111111111111111" };
  next.modules.risk_main = { count: upd.modules.risk_main.count + 1, latestId: "IR-042", hash: "2222222222222222" };
  next.modules.impersonation = { count: upd.modules.impersonation.count + 3, latestId: "IMP-068", hash: "3333333333333333" };
  const changed = win.__applyUpdateManifest(next);
  assert.deepEqual(Array.from(changed, (x) => x.key), ["storm_eye", "risk_main", "impersonation"]);
  assert.equal(noticeEl.classList.contains("is-visible"), true);
  assert.match(listEl.innerHTML, /href="#storm-eye"[\s\S]*风暴眼[\s\S]*新增 <b>2<\/b> 起事件[\s\S]*WB-010/);
  assert.match(listEl.innerHTML, /href="\?module=risk_main"[\s\S]*风险主库[\s\S]*新增 <b>1<\/b> 组线索[\s\S]*IR-042/);
  assert.match(listEl.innerHTML, /href="#impersonation"[\s\S]*仿冒专区[\s\S]*新增 <b>3<\/b> 个账号[\s\S]*IMP-068/);

  // 3) Dynamic logged-in modules (steady_good + experience) merge into the same popup
  win.__reportDynamicModuleUpdate("steady_good", { count: 12, prevCount: 10, latestId: "SG-012", meta: { updatedAtMs: 200 } });
  win.__reportDynamicModuleUpdate("experience", { count: 14, prevCount: 13, latestId: "", meta: { fingerprint: "14:x" } });
  assert.match(listEl.innerHTML, /稳中向好[\s\S]*新增 <b>2<\/b> 条线索[\s\S]*SG-012/);
  assert.match(listEl.innerHTML, /href="#methods"[\s\S]*经验分享[\s\S]*新增 <b>1<\/b> 篇内容/);
});
