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
  const validCategories = new Set(["未成年人", "公警", "公职人员", "体育饭圈", "文娱饭圈", "性别对立", "社会热点", "开盒黑产"]);
  const validStages = new Set(["围攻起势", "已开盒", "已现开盒"]);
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
  assert.ok(inlineIdx > 0, "inline flow probe present");
  assert.match(code, /probe\(parent, plat\.nextSibling\)/);
  assert.match(code, /probe\(parent, plat\)/);
  assert.match(code, /return ownTextBaseline\(plat\)/, "flex wordmarks use their own font baseline");
  assert.match(code, /Math\.abs\(shift\)\s*<=\s*b\.height\s*\*\s*0\.85/, "shift magnitude guarded against cross-line jumps");
});

// Helper to execute storm-eye functions from built index.html in a minimal VM
function loadStormEyeRuntime() {
  const html = read("index.html");
  const start = html.indexOf("// ===== 风暴眼（v2.6.0） =====");
  const end = html.indexOf("function render() {", start);
  assert.ok(start > 0 && end > start, "built index.html contains storm-eye runtime");
  const slice = html.slice(start, end);
  const pagStart = html.indexOf("// ===== v2.12.0 线索列表分页 START =====");
  const pagEnd = html.indexOf("// ===== v2.12.0 线索列表分页 END =====");
  const pag = "const MOD_MAIN='risk_main';const MOD_OVER='overseas';const MOD_STEADY='steady_good';\n" + (pagStart >= 0 && pagEnd > pagStart ? html.slice(pagStart, pagEnd) : "");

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
    pag + "\n" + slice + "\nthis.__exports = { seFilter, stormEyeItems, seFiltered, renderStormEyeList, renderStormEyeDetail, seFiltersHtml, seLedgerHtml, seStatsHtml, catalogPagination };",
    ctx
  );
  return { ctx, appEl, api: ctx.__exports };
}

function stormLedgerAllPages(api) {
  const state = api.catalogPagination["storm-eye"];
  const saved = state.page;
  let html = "";
  for (let page = 1; page <= 8; page++) {
    state.page = page;
    const chunk = api.seLedgerHtml();
    html += chunk;
    if (!chunk.includes('aria-label="第 ' + (page + 1) + ' 页"')) break;
  }
  state.page = saved;
  api.seLedgerHtml();
  return html;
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
  assert.equal(hEmpty.includes('data-se-time="days15"'), false, "近15日 removed");
  assert.match(hEmpty, /data-se-time="custom"/);
  assert.match(hEmpty, /自选/);
  assert.match(hEmpty, /class="se-panel-head"/);
  assert.match(hEmpty, /起监测事件/);
  assert.match(hEmpty, /重点类别/);
  assert.match(hEmpty, /涉事平台/);
  assert.match(hEmpty, /风险阶段/);
  assert.match(hEmpty, /传播路径/);
  assert.equal((hEmpty.match(/<div class="se-row/g) || []).length, 4, "exactly 4 filter rows");

  // 2) Real src/storm-eye.json dataset
  const realData = JSON.parse(read("src/storm-eye.json"));
  ctx.window.STORM_EYE_DATA = realData;
  api.renderStormEyeList();
  const hReal = appEl.innerHTML + stormLedgerAllPages(api);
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
        doxxing_samples: [
          { platform: "Telegram", found_at: "2026-12-29", leaked_fields: ["学籍"], note: "测试用脱敏样本", url: "https://t.me/demochan/124" },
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
  assert.equal(det.includes("学生姓名与学籍信息已全部遮盖"), false);
  assert.match(det, /plat-inline/);
  assert.match(det, /扩散时间线/);
  assert.equal(det.includes("去敏证据样本"), false, "legacy 去敏证据样本 section removed");
  assert.match(det, /扩散时间线/);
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

test("v2.9.0 storm-eye timeline link platform must match the link URL host", () => {
  const data = JSON.parse(read("src/storm-eye.json"));
  const problems = [];
  let checked = 0;
  const mediaHosts = {
    游民星空: ["gamersky.com"],
    网易新闻: ["163.com"],
    搜狐新闻: ["sohu.com"],
    澎湃新闻: ["thepaper.cn"],
    腾讯新闻: ["qq.com"],
    IT之家: ["ithome.com"],
    新浪财经: ["sina.com.cn"],
    极目新闻: ["ctdsb.net"],
    联合早报: ["zaobao.com.sg"],
    央视新闻: ["cctv.com", "cntv.cn"],
    凤凰网: ["ifeng.com"],
    正义网: ["jcrb.com"],
  };
  for (const item of data.items || []) {
    for (const [ni, node] of (item.timeline || []).entries()) {
      const links = node.links;
      if (!Array.isArray(links)) {
        problems.push(item.id + " timeline[" + ni + "]: links must be an array");
        continue;
      }
      links.forEach((link, idx) => {
        checked += 1;
        const where = item.id + " timeline[" + ni + "].links[" + idx + "]";
        const platform = String((link && link.platform) || "").trim();
        const url = String((link && link.url) || "").trim();
        if (link && !Object.prototype.hasOwnProperty.call(link, "url") && link.sampleId) {
          if (!platform) problems.push(where + ": platform missing");
          if (!Object.prototype.hasOwnProperty.call(SE_SOCIAL_HOSTS, platform) && !Object.prototype.hasOwnProperty.call(mediaHosts, platform)) {
            problems.push(where + ": unknown platform " + platform);
          }
          const preservedTimelineSamples = {
            "WB-004": ["WB-009-TL-1", "WB-009-TL-2", "WB-009-TL-3", "WB-009-TL-4", "WB-009-2"],
            "WB-006": ["WB-011-TL-1"]
          };
          const preserved = Object.prototype.hasOwnProperty.call(preservedTimelineSamples, item.id) && preservedTimelineSamples[item.id].includes(link.sampleId);
          if (typeof link.sampleId !== "string" || (!link.sampleId.startsWith(item.id + "-") && !preserved)) {
            problems.push(where + ": invalid protected sampleId");
          }
          return;
        }
        if (!/^https:\/\/[^/?#\s]+/i.test(url)) problems.push(where + ": url must be https: " + url);
        const host = seHostOf(url);
        if (!platform) problems.push(where + ": platform missing");
        const social = Object.prototype.hasOwnProperty.call(SE_SOCIAL_HOSTS, platform);
        const media = Object.prototype.hasOwnProperty.call(mediaHosts, platform);
        if (platform && !social && !media) problems.push(where + ": unknown platform " + platform);
        if (social && !seHostMatches(host, SE_SOCIAL_HOSTS[platform])) {
          problems.push(where + ": platform " + platform + " does not match host " + (host || "(missing)"));
        }
        if (media && !seHostMatches(host, mediaHosts[platform])) {
          problems.push(where + ": platform " + platform + " does not match host " + (host || "(missing)"));
        }
        const hostPlatform = seSocialPlatformForHost(host);
        if (hostPlatform && platform !== hostPlatform) {
          problems.push(where + ": host " + host + " is " + hostPlatform + " but platform is " + platform);
        }
      });
    }
  }
  assert.ok(checked > 0, "storm-eye timeline links exist");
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
    assert.equal(det.includes("去敏证据样本"), false, item.id + " no legacy 去敏证据样本 section");
    const block = det.slice(det.indexOf("扩散时间线"));
    const links = (item.timeline || []).flatMap((n) => Array.isArray(n.links) ? n.links : []);
    const expectedSocial = links.filter((s) => !s.platform || Boolean(SE_SOCIAL_HOSTS[s.platform])).length;
    const expectedMedia = links.length - expectedSocial;
    totalSocial += expectedSocial;
    totalMedia += expectedMedia;
    const rendered = (block.match(/class="se-tl-link"/g) || []).length;
    assert.equal(rendered, links.length, item.id + " timeline renders one link chip per source");
    const mediaMarks = (block.match(/class="plat media-mark"/g) || []).length;
    assert.equal(mediaMarks, expectedMedia, item.id + " media report marks");
    if (expectedMedia > 0) {
      assert.match(block, /media-mark|<svg/, item.id + " renders a media source label");
      assert.equal(block.includes("mark-media"), false, item.id + " no generic newspaper icon");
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
  const listHtml = appEl.innerHTML + stormLedgerAllPages(api);
  assert.match(listHtml, /class="se-panel-sum"/);
  assert.match(listHtml, /起监测事件/);
  assert.equal(listHtml.includes('<span class="k">全部事件</span>'), false, "standalone stats strip removed");
  assert.equal(listHtml.includes('<span class="k">发酵中</span>'), false);
  assert.equal(listHtml.includes('<span class="n">0</span>'), false, "zero category badge omitted");
  assert.equal(listHtml.includes('<span class="time-filter-count">0</span>'), false, "zero time badge omitted");
  assert.equal(listHtml.includes('class="se-hit"'), false, "no hit bar when unfiltered");
  const platformButtons = [...listHtml.matchAll(/<button[^>]*data-se-platform="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.ok(platformButtons.length > 1);
  for (const [, platform, body] of platformButtons) {
    const expected = platform === "all" ? data.items.length : data.items.filter((item) => (item.platforms || []).includes(platform)).length;
    const count = body.match(/<span class="platform-filter-count">(\d+)<\/span>/);
    assert.ok(count, "platform count present: " + platform);
    assert.equal(Number(count[1]), expected, "platform count: " + platform);
  }
  // List renders concise lead for active events (strip platform logo markup before matching)
  const listText = listHtml.replace(/<[^>]+>/g, "");
  assert.ok(data.items.length > 0, "has active storm-eye events");
  for (const item of data.items) {
    assert.ok(listText.includes(item.lead.slice(0, 18)), item.id + " lead rendered");
  }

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
  const helpersStart = built.indexOf("// ===== 更新弹窗：全模块统一增量计算 START =====");
  const helpersEnd = built.indexOf("// ===== 更新弹窗：全模块统一增量计算 END =====", helpersStart);
  assert.ok(helpersStart >= 0 && helpersEnd > helpersStart, "shared update helpers found");
  vm.runInContext(built.slice(helpersStart, helpersEnd), ctx);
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

// ===== v2.8.0 实名口径、已开盒样本守门与详情页【开盒样本】区 =====
const SE_MEDIA_HOSTS = {
  游民星空: ["gamersky.com"],
  网易新闻: ["163.com"],
  搜狐新闻: ["sohu.com"],
  澎湃新闻: ["thepaper.cn"],
  腾讯新闻: ["qq.com"],
  IT之家: ["ithome.com"],
  新浪财经: ["sina.com.cn"],
  极目新闻: ["ctdsb.net"],
  联合早报: ["zaobao.com.sg"],
  央视新闻: ["cctv.com", "cntv.cn"],
};

function seMediaPlatformForHost(host) {
  if (!host) return null;
  let best = null;
  let bestLen = -1;
  for (const [name, hosts] of Object.entries(SE_MEDIA_HOSTS)) {
    for (const h of hosts) {
      if ((host === h || host.endsWith("." + h)) && h.length > bestLen) {
        best = name;
        bestLen = h.length;
      }
    }
  }
  return best;
}

function seDoxxingProblems(items) {
  const problems = [];
  for (const item of items) {
    const dox = item.doxxing_samples;
    if (item.stage === "已开盒" || item.stage === "已现开盒") {
      if (!Array.isArray(dox) || dox.length < 1) {
        problems.push(item.id + ": stage " + item.stage + " requires non-empty doxxing_samples");
      }
    }
    if (dox === undefined) continue;
    if (!Array.isArray(dox)) {
      problems.push(item.id + ": doxxing_samples must be an array");
      continue;
    }
    dox.forEach((s, idx) => {
      const where = item.id + " doxxing_samples[" + idx + "]";
      if (!s || typeof s !== "object") {
        problems.push(where + ": not an object");
        return;
      }
      const url = String(s.url || "").trim();
      const protectedSample = s.sampleId !== undefined;
      if (protectedSample) {
        const preserved = item.id === "WB-004" && (s.sampleId === "WB-009-1" || s.sampleId === "WB-009-2");
        if (!preserved && (typeof s.sampleId !== "string" || !s.sampleId.startsWith(item.id + "-") || !/^\d+$/.test(s.sampleId.slice(item.id.length + 1)))) problems.push(where + ": invalid sampleId");
        if (Object.prototype.hasOwnProperty.call(s, "url")) problems.push(where + ": protected sample must not contain public url");
      } else if (!/^https?:\/\/[^/?#\s]+/i.test(url)) problems.push(where + ": url must be http(s): " + url);
      const host = seHostOf(url);
      const platform = String(s.platform || "").trim();
      if (!platform) problems.push(where + ": platform missing");
      const social = Object.prototype.hasOwnProperty.call(SE_SOCIAL_HOSTS, platform);
      const media = Object.prototype.hasOwnProperty.call(SE_MEDIA_HOSTS, platform);
      if (platform && !social && !media) problems.push(where + ": unknown platform " + platform);
      if (!protectedSample && social && !seHostMatches(host, SE_SOCIAL_HOSTS[platform])) {
        problems.push(where + ": platform " + platform + " does not match host " + (host || "(missing)"));
      }
      if (!protectedSample && media && !seHostMatches(host, SE_MEDIA_HOSTS[platform])) {
        problems.push(where + ": platform " + platform + " does not match host " + (host || "(missing)"));
      }
      const hostPlatform = seSocialPlatformForHost(host) || seMediaPlatformForHost(host);
      if (!protectedSample && (social || media) && hostPlatform !== platform) {
        problems.push(where + ": host " + host + " belongs to " + (hostPlatform || "(unknown)") + " but platform is " + platform);
      }
      const fields = s.leaked_fields;
      const fieldOk = Array.isArray(fields)
        ? fields.some((f) => String(f || "").trim())
        : typeof fields === "string" && fields.trim().length > 0;
      if (!fieldOk) problems.push(where + ": leaked_fields missing");
      if (s.note !== undefined && typeof s.note !== "string") problems.push(where + ": note must be a string when present");
      if (s.image !== undefined) {
        const img = String(s.image || "");
        if (!img || /wb009-dox|example|示意/.test(img)) problems.push(where + ": placeholder image is not allowed");
      }
    });
  }
  return problems;
}

test("v2.8.0 已开盒 requires real doxxing_samples, and each sample has a matching platform, https url and leaked_fields", () => {
  const data = JSON.parse(read("src/storm-eye.json"));
  assert.deepEqual(seDoxxingProblems(data.items), []);
  for (const item of data.items) {
    const dox = Array.isArray(item.doxxing_samples) ? item.doxxing_samples : [];
    if (item.stage === "已开盒" || item.stage === "已现开盒") {
      assert.ok(dox.length >= 1, item.id + " marked 已开盒 must carry doxxing samples");
    } else {
      assert.equal(dox.length, 0, item.id + " without doxxing samples is not marked 已开盒");
    }
  }
  // Guard catches a doxxed stage without samples, and mismatched / incomplete samples
  assert.equal(seDoxxingProblems([{ id: "WB-900", stage: "已开盒" }]).length, 1);
  assert.equal(seDoxxingProblems([{ id: "WB-901", stage: "已现开盒", doxxing_samples: [] }]).length, 1);
  assert.ok(seDoxxingProblems([{ id: "WB-902", stage: "已开盒", doxxing_samples: [
    { platform: "微博", leaked_fields: ["手机号"], note: "x", url: "https://x.com/a/status/1" },
  ] }]).length >= 1, "platform/host mismatch rejected");
  assert.ok(seDoxxingProblems([{ id: "WB-903", stage: "已开盒", doxxing_samples: [
    { platform: "X", leaked_fields: [], url: "ftp://x.com/a" },
  ] }]).length >= 2, "bad url and empty fields rejected");
  assert.deepEqual(seDoxxingProblems([{ id: "WB-904", stage: "已开盒", doxxing_samples: [
    { platform: "微博", leaked_fields: "实名 / 手机号", note: "脱敏样本", url: "https://weibo.com/1/abc" },
    { platform: "澎湃新闻", leaked_fields: ["身份证号"], note: "脱敏样本", url: "https://www.thepaper.cn/newsDetail_forward_1" },
  ] }]), []);
});

test("v2.8.0 public names restored and stage labels unified to 已开盒", () => {
  const data = JSON.parse(read("src/storm-eye.json"));
  const blob = (id) => JSON.stringify(data.items.find((x) => x.id === id));
  assert.match(blob("WB-001"), /厉娜/);
  assert.match(blob("WB-002"), /Copter、Bank/);
  assert.match(blob("WB-003"), /陕西丹凤中学/);
  for (const id of ["WB-001", "WB-002", "WB-003"]) {
    assert.equal(blob(id).includes("某"), false, id + " no longer masks publicly named subjects");
  }
  assert.equal(JSON.stringify(data).includes("示例"), false, "no preview example text in data");
  assert.equal(JSON.stringify(data).includes("dox-sample-example"), false, "no preview example image in data");

  const { ctx, appEl, api } = loadStormEyeRuntime();
  ctx.window.STORM_EYE_DATA = data;
  api.renderStormEyeList();
  const list = appEl.innerHTML + stormLedgerAllPages(api);
  const doxCount = data.items.filter((x) => x.stage === "已开盒" && Array.isArray(x.doxxing_samples) && x.doxxing_samples.length > 0).length;
  assert.match(list, new RegExp('<span class="se-sum-n is-hot">' + doxCount + '</span>'));
  assert.match(list, new RegExp('<span class="se-sum-n">' + data.items.length + '</span>'));
  assert.equal(list.includes("已现开盒"), false, "list shows no legacy 已现开盒 label");
  assert.match(list, /data-se-stage="已开盒"/);
  const ledgerAll = stormLedgerAllPages(api);
  const mob = (ledgerAll.match(/class="stg st-mob">围攻起势</g) || []).length;
  const doxBadges = (ledgerAll.match(/class="stg st-dox">已开盒</g) || []).length;
  assert.equal(mob + doxBadges, data.items.length, "every listed event has a stage badge");
  assert.equal(doxBadges, doxCount);
  for (const item of data.items) {
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    assert.equal(/class="stg [^"]*">已现开盒</.test(det), false, item.id + " detail stage badge shows no legacy 已现开盒 label");
    const hasDox = Array.isArray(item.doxxing_samples) && item.doxxing_samples.length > 0;
    const hasAbuse = Array.isArray(item.abuse_samples) && item.abuse_samples.length > 0;
    if (!hasDox) {
      assert.equal(/<section class="se-sec se-dox">/.test(det), false, item.id + " detail has no empty 开盒样本 section");
      if (!hasAbuse) {
        assert.equal(/class="(?:[^"]*\s)?se-dox(?:-(?:grid|card|shot|flag|meta|top|fields|field|sum|time|act))?(?:\s[^"]*)?"/.test(det), false, item.id + " detail has no empty 开盒样本 block");
      }
      assert.equal(det.includes("开盒样本</h2>"), false, item.id + " detail has no 开盒样本 heading");
    } else {
      assert.match(det, /开盒样本<\/h2>/, item.id + " detail shows 开盒样本");
    }
  }
});

test("v2.8.0 detail renders 开盒样本 between 事件简述 and 扩散时间线 only when samples exist", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  const base = {
    category: "饭圈",
    path: "境内发酵",
    platforms: ["微博"],
    summary: "测试事件用于验证开盒样本区的渲染条件与字段展示，文本长度满足要求。",
    privacyNote: "已脱敏。",
    discoveredAt: "2026-12-29 10:00",
    updatedAt: "2026-12-29 11:00",
    timeline: [{ time: "2026-12-29 10:00", platform: "微博", tag: "境内源头", detail: "开始发酵" }],
    samples: [{ platform: "微博", date: "2026-12-29", type: "舆论发酵原帖", summary: "讨论帖", url: "https://weibo.com/1/x" }],
  };
  ctx.window.STORM_EYE_DATA = {
    items: [
      { ...base, id: "WB-801", title: "无样本事件", stage: "围攻起势" },
      { ...base, id: "WB-802", title: "空数组事件", stage: "已开盒", doxxing_samples: [] },
      {
        ...base,
        id: "WB-803",
        title: "有样本事件",
        stage: "已开盒",
        doxxing_samples: [
          { platform: "微博", found_at: "2026-12-29", leaked_fields: ["实名", "手机号"], note: "曝光页已脱敏", image: "media/example-a.png", url: "https://weibo.com/2/dox1" },
          { platform: "X", found_at: "2026-12-29", leaked_fields: "身份证号 / 手机号", note: "频道转发页已脱敏", url: "https://x.com/a/status/2" },
        ],
      },
    ],
  };

  api.renderStormEyeDetail("WB-801");
  let det = appEl.innerHTML;
  assert.equal(det.includes("开盒样本</h2>"), false, "no block without samples");
  assert.equal(det.includes('class="blk se-dox"'), false);

  api.renderStormEyeDetail("WB-802");
  det = appEl.innerHTML;
  assert.equal(det.includes("开盒样本</h2>"), false, "empty array renders no block");
  assert.equal(det.includes('class="stg st-dox"'), false, "已开盒 without samples is not shown as 已开盒");
  assert.match(det, /class="stg st-mob">围攻起势</);

  api.renderStormEyeDetail("WB-803");
  det = appEl.innerHTML;
  const briefAt = det.indexOf('<h2 class="sec">事件简述</h2>');
  const doxAt = det.indexOf('<h2 class="sec">开盒样本</h2>');
  const tlAt = det.indexOf('<h2 class="sec">扩散时间线</h2>');
  assert.ok(briefAt >= 0 && doxAt > briefAt && tlAt > doxAt, "开盒样本 sits between 事件简述 and 扩散时间线");
  assert.equal((det.match(/<article class="se-dox-card/g) || []).length, 2);
  assert.match(det, /<article class="se-dox-card is-noshot">/, "sample without image collapses to text layout");
  assert.match(det, /class="se-dox-flag">已脱敏</);
  assert.match(det, /data-se-dox-shot="media\/example-a\.png"/);
  assert.match(det, /<span class="se-dox-field">实名<\/span><span class="se-dox-field">手机号<\/span>/);
  assert.match(det, /<span class="se-dox-field">身份证号<\/span><span class="se-dox-field">手机号<\/span>/);
  assert.match(det, /<a class="open" href="https:\/\/weibo\.com\/2\/dox1" target="_blank" rel="noopener noreferrer" aria-label="打开开源原链" title="打开开源原链">原链 ↗<\/a>/);
  assert.match(det, /<a class="open" href="https:\/\/x\.com\/a\/status\/2" target="_blank" rel="noopener noreferrer" aria-label="打开开源原链" title="打开开源原链">原链 ↗<\/a>/);
  assert.match(det, /class="stg st-dox">已开盒</);

  api.renderStormEyeList();
  const list = appEl.innerHTML;
  assert.match(list, /<span class="se-sum-n is-hot">1<\/span>/);
  api.seFilter.stage = "已开盒";
  assert.deepEqual(api.seFiltered().map((x) => x.id), ["WB-803"]);
  api.seFilter.stage = "已现开盒";
  assert.deepEqual(api.seFiltered().map((x) => x.id), ["WB-803"], "legacy filter value still matches");
  api.seFilter.stage = "all";
});

test("v2.9.0 storm-eye category filter uses the 8 confirmed categories", () => {
  const tpl = read("src/template.html");
  assert.ok(tpl.includes('const SE_CATEGORIES = ["未成年人", "公警", "公职人员", "体育饭圈", "文娱饭圈", "性别对立", "社会热点", "开盒黑产"];'), "SE_CATEGORIES has 8 categories");
  const data = JSON.parse(read("src/storm-eye.json"));
  const allowed = new Set(["未成年人", "公警", "公职人员", "体育饭圈", "文娱饭圈", "性别对立", "社会热点", "开盒黑产"]);
  for (const item of data.items) assert.ok(allowed.has(item.category), item.id + " category " + item.category);
  assert.equal(data.items.some((x) => x.category === "饭圈"), false, "legacy 饭圈 category retired");
  const { ctx, appEl, api } = loadStormEyeRuntime();
  ctx.window.STORM_EYE_DATA = data;
  api.renderStormEyeList();
  const list = appEl.innerHTML;
  const chips = [...list.matchAll(/data-se-category="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(chips, ["all", "未成年人", "公警", "公职人员", "体育饭圈", "文娱饭圈", "性别对立", "社会热点", "开盒黑产"]);
  for (const cat of ["体育饭圈", "开盒黑产", "文娱饭圈"]) {
    const ids = data.items.filter((x) => x.category === cat).map((x) => x.id).sort();
    api.seFilter.category = cat;
    assert.deepEqual(api.seFiltered().map((x) => x.id).sort(), ids, cat + " filter matches data");
    api.seFilter.category = "all";
  }
});

test("v2.9.0 alert brief is present and detail renders 预警简报 with copy control", () => {
  const data = JSON.parse(read("src/storm-eye.json"));
  const levels = new Set(["一般预警", "中等预警", "较高预警"]);
  for (const item of data.items) {
    assert.equal(typeof item.alert_brief, "string", item.id + " alert_brief is text");
    assert.ok(item.alert_brief.trim().length > 0, item.id + " alert_brief is non-empty");
    assert.ok(levels.has(item.alert_level), item.id + " alert_level " + item.alert_level);
    for (const key of ["事件简述", "预警等级", "网络传播情况", "风险点"]) {
      assert.ok(item.alert_brief.includes("【" + key + "】"), item.id + " brief has " + key);
    }
  }
  const wb009 = data.items.find((x) => x.id === "WB-004");
  assert.deepEqual((wb009.doxxing_samples || []).map((s) => s.sampleId), ["WB-009-1", "WB-009-2"]);
  for (const sample of wb009.doxxing_samples) {
    assert.equal(Object.prototype.hasOwnProperty.call(sample, "url"), false);
  }
  const wb009Images = ["media/storm-eye/wb-009-doxx-portrait.png", "media/storm-eye/wb-009-doxx-2.png"];
  assert.deepEqual(wb009.doxxing_samples.map((s) => s.image), wb009Images);
  for (const image of wb009Images) {
    const bytes = fs.readFileSync(path.join(ROOT, image));
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", image + " is a PNG");
  }

  const { ctx, appEl, api } = loadStormEyeRuntime();
  ctx.window.STORM_EYE_DATA = data;
  for (const item of data.items) {
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    assert.match(det, /<h2 class="sec">预警简报/, item.id + " renders 预警简报");
    assert.match(det, /data-se-copy-brief="/, item.id + " has copy button");
    assert.match(det, />一键复制</, item.id + " copy label");
    assert.equal(det.includes("去敏证据样本"), false, item.id + " removed 去敏证据样本");
    assert.equal(det.includes("wb009-dox"), false, item.id + " no fake dox image");
  }
  api.renderStormEyeDetail("WB-004");
  const det = appEl.innerHTML;
  assert.equal((det.match(/<article class="se-dox-card/g) || []).length, 2);
  assert.equal((det.match(/class="se-dox-shot"/g) || []).length, 2, "WB-004 renders both redacted images");
  for (const image of wb009Images) {
    assert.ok(det.includes('data-se-dox-shot="' + image + '"'), image + " opens lightbox");
    assert.ok(det.includes('<img src="' + image + '"'), image + " is displayed");
  }
  const noImageData = JSON.parse(JSON.stringify(data));
  for (const sample of noImageData.items.find((x) => x.id === "WB-004").doxxing_samples) delete sample.image;
  ctx.window.STORM_EYE_DATA = noImageData;
  api.renderStormEyeDetail("WB-004");
  assert.equal((appEl.innerHTML.match(/se-dox-shot/g) || []).length, 0, "no image frame when sample has no image");
  ctx.window.STORM_EYE_DATA = data;
  api.renderStormEyeDetail("WB-004");
  assert.equal(det.includes("se-dox-sum"), false, "long note is not rendered");
  assert.match(det, /data-se-dox-sample="WB-009-TL-2"/);
  assert.match(det, /<button type="button" class="se-tl-link" data-se-dox-login/);
  const doxAt = det.indexOf('<section class="blk se-dox">');
  const doxSection = det.slice(doxAt, det.indexOf("</section>", doxAt));
  assert.ok(doxAt >= 0);
  assert.equal(doxSection.includes("<a "), false, "logged-out samples expose no original links");
  assert.equal((doxSection.match(/登录后查看原链/g) || []).length, 2);
  assert.equal(doxSection.includes("打开开源原链 ↗"), false);

  api.seFilter.time = "custom";
  api.seFilter.customStart = "2026-12-28";
  api.seFilter.customEnd = "2026-12-29";
  const customIds = api.seFiltered().map((x) => x.id);
  assert.ok(customIds.length >= 1, "custom range returns events");
  api.seFilter.time = "all";
  api.seFilter.customStart = "";
  api.seFilter.customEnd = "";
});

test("v2.9.3 storm-eye detail no longer renders the privacy notice module", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  const realData = JSON.parse(read("src/storm-eye.json"));
  assert.ok(realData.items.length > 0);
  ctx.window.STORM_EYE_DATA = realData;

  function check(item) {
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    assert.equal(det.includes("隐私脱敏"), false, item.id);
    assert.equal(det.includes("a-privacy"), false, item.id);
    assert.equal(det.includes("本页不展示任何可识别个人身份的内容"), false, item.id);
    if (item.privacyNote) assert.equal(det.includes(ctx.esc(item.privacyNote)), false, item.id);
    const main = det.slice(det.indexOf('<main class="wb wb-a wb-detail">'));
    const briefAt = main.indexOf('<section class="blk"><h2 class="sec">事件简述</h2>');
    assert.ok(briefAt > 0, item.id);
    const between = main.slice(main.indexOf('<div class="meta4">'), briefAt);
    const opens = between.split("<div").length - 1;
    const closes = between.split("</div>").length - 1;
    assert.equal(opens, closes, item.id + " 信息栏与事件简述之间不留空框");
    assert.ok(between.startsWith('<div class="meta4">') && between.endsWith("</div></div>"), item.id);
    assert.ok(main.endsWith("</section></main>"), item.id + " 以最后一个有效板块收尾");
  }

  for (const item of realData.items) check(item);

  const base = JSON.parse(JSON.stringify(realData.items[0]));
  delete base.privacyNote;
  ctx.window.STORM_EYE_DATA = { items: [base] };
  check(base);

  for (const file of ["src/template.html", "index.html"]) {
    const html = read(file);
    for (const token of [".a-privacy", "privacyHtml", "privacyText"]) {
      assert.equal(html.includes(token), false, file + " " + token);
    }
  }
});

test("v2.10.1 detail top row omits duplicate category and stage tags while list cards keep them", () => {
  const { ctx, appEl, api } = loadStormEyeRuntime();
  const realData = JSON.parse(read("src/storm-eye.json"));
  assert.ok(realData.items.length > 0);
  ctx.window.STORM_EYE_DATA = realData;
  api.seFilter.time = "all";

  const list = stormLedgerAllPages(api);
  for (const item of realData.items) {
    api.renderStormEyeDetail(item.id);
    const det = appEl.innerHTML;
    const topMatch = det.match(/<header class="dhead"><div class="dline">([\s\S]*?)<\/div><h1 class="dtitle">/);
    assert.ok(topMatch, item.id + " detail top row");
    const top = topMatch[1];
    const pathTag = '<span class="pth ' + (String(item.path || "").includes("境外") || String(item.path || "").includes("→") ? "pth-cross" : "pth-dom") + '">' + ctx.esc(item.path || "") + "</span>";
    assert.equal(top, '<span class="wid">' + ctx.esc(item.id) + "</span>" + pathTag, item.id + " top row contains only ID and propagation path");
    assert.equal(top.includes("risk-badge"), false, item.id);
    assert.doesNotMatch(top, /class="stg /, item.id);

    const infoStart = det.indexOf('<div class="meta4">');
    const infoEnd = det.indexOf('<section class="blk"><h2 class="sec">事件简述</h2>', infoStart);
    assert.ok(infoStart >= 0 && infoEnd > infoStart, item.id);
    const info = det.slice(infoStart, infoEnd);
    assert.ok(info.includes('<div class="k">重点类别</div><div class="v">' + ctx.esc(item.category || "") + "</div>"), item.id);
    assert.ok(info.includes('<div class="k">当前阶段</div>'), item.id);
    const stageMatch = info.match(/<span class="stg [^"]+">[^<]*<\/span>/);
    assert.ok(stageMatch, item.id + " stage remains in detail info");

    const cardStart = list.indexOf('<article class="a-row" data-se-open="' + ctx.esc(item.id) + '">');
    assert.ok(cardStart >= 0, item.id + " list card");
    const card = list.slice(cardStart, list.indexOf("</article>", cardStart));
    assert.ok(card.includes('<span class="risk-badge gtg">' + ctx.esc(item.category) + "</span>"), item.id + " list category");
    assert.ok(card.includes(stageMatch[0]), item.id + " list stage");
    assert.ok(card.includes(pathTag), item.id + " list path");
    assert.equal(card.includes("更新于"), false, item.id + " list card has no update time");
    assert.equal(card.includes('class="tm"'), false, item.id + " list card has no timestamp element");
  }

  assert.equal(fs.existsSync(path.join(ROOT, "media/storm-eye/wb-009-doxx-portrait.png")), true);
  assert.equal(fs.existsSync(path.join(ROOT, "media/storm-eye/wb-009-doxx-1.png")), false);
  api.renderStormEyeDetail("WB-004");
  assert.ok(appEl.innerHTML.includes("media/storm-eye/wb-009-doxx-portrait.png"));
  assert.equal(appEl.innerHTML.includes("media/storm-eye/wb-009-doxx-1.png"), false);
});
