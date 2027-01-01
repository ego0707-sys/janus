"use strict";

// v2.17.0【插红旗】（方案 A 情报简报流）受控权限、3.0 协议对接、四类纯违规分类、五项手法副标签、五大平台实标、三车两员筛选与移动端防回归测试
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function loadPlaywright() {
  for (const p of ["playwright", "playwright-core", "/usr/local/lib/node_modules/playwright", "/usr/lib/node_modules/playwright"]) {
    try { return require(p); } catch {}
  }
  return null;
}

function chromePath() {
  for (const p of [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

function startStaticServer() {
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".json": "application/json; charset=utf-8",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    const fp = path.join(ROOT, decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname));
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404); res.end("not found"); return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(fp).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port })));
}

function fixtureV30(baseUrl) {
  const shot1 = baseUrl + "/media/logos/douyin.svg";
  const shot2 = baseUrl + "/media/logos/bilibili.svg";
  const shot3 = baseUrl + "/media/logos/xiaohongshu.svg";
  const shot4 = baseUrl + "/media/logos/kuaishou.svg";
  return {
    ok: true,
    schemaVersion: "3.0",
    windowLabel: "近 7 天 · 北京时间",
    updatedAt: "2027-01-02 00:45",
    items: [
      {
        id: "RF-001",
        category: "虚假造谣",
        tactics: ["伪造公告", "AI合成", "批量矩阵"], // tests 0-2 cap (should keep first 2)
        platform: "抖音",
        group: "外卖配送员",
        discoveredAt: "2027-01-01 09:42",
        title: "仿冒平台公告样式的「白跑计划」规则海报",
        summary: "画面套用平台官方公告版式与配色，宣称骑手参加「白跑计划」可领补贴，落款与公章样式均与官方公告不符。",
        brief: "抖音出现仿冒平台公告样式的「白跑计划」规则海报，面向外卖配送员传播。",
        url: "https://www.douyin.com/video/7456000000000000001",
        image: { tempUrl: shot1, alt: "RF-001 脱敏原图" }
      },
      {
        id: "RF-002",
        category: "暴力戾气",
        tactics: ["游戏切片"],
        platform: "哔哩哔哩",
        group: "外卖配送员",
        discoveredAt: "2026-12-31 22:15",
        title: "《雨城骑手》模拟暴力游戏宣介切片",
        summary: "视频剪辑游戏中骑手与他人冲突打斗的画面作为卖点，片尾引导观众下载同类骑手题材小游戏。",
        brief: "哔哩哔哩出现《雨城骑手》模拟暴力游戏宣介切片，片尾引导下载同类小游戏。",
        url: "https://www.bilibili.com/video/BV1test000002",
        images: [{ tempUrl: shot2, alt: "RF-002 脱敏原图" }]
      },
      {
        id: "RF-003",
        category: "摆拍引流",
        tactics: ["批量矩阵", "黑产导流"],
        platform: "小红书",
        group: "网约车司机",
        discoveredAt: "2026-12-31 18:30",
        title: "悲情摆拍人设笔记引流高价租车",
        summary: "笔记以摆拍的司机困境故事配图起号，正文末尾引导私信咨询租车，评论区有同模板文案重复出现。",
        brief: "小红书出现以悲情摆拍人设起号、引流租车的网约车司机题材笔记。",
        url: "https://www.xiaohongshu.com/explore/6770000000000000003",
        image: { tempUrl: shot3, alt: "RF-003 脱敏原图" }
      },
      {
        id: "RF-004",
        category: "挑动对立",
        tactics: [],
        platform: "快手",
        group: "货车司机",
        discoveredAt: "2026-12-30 20:08",
        title: "借运费争议刻意激化货车司机与货主群体对立",
        summary: "短视频通过单方剪辑与极端配音渲染群体矛盾，评论区出现针对特定群体的辱骂与地域攻击。",
        brief: "快手出现借运费争议刻意激化货车司机与货主对立的短视频样本。",
        url: "https://www.kuaishou.com/short-video/3xtest000004",
        image: { tempUrl: shot4, alt: "RF-004 脱敏原图" }
      },
      {
        id: "RF-005",
        category: "虚假造谣",
        tactics: ["AI合成"],
        platform: "微博",
        group: "快递员",
        discoveredAt: "2026-12-30 14:10",
        title: "AI 合成网点停摆谣言配文在微博扩散",
        summary: "帖文伪造多地快递网点停摆通知，经核查无对应官方公告，系借年终节点编造的不实信息。",
        brief: "微博出现 AI 合成快递网点停摆不实信息的帖文样本。",
        url: "https://weibo.com/1234567890/Test00005"
      }
    ]
  };
}

test("v2.17.0 static checks: version, permanent nav, zero leaked RF/NJ data, zero boundary strip / old graph code", () => {
  assert.equal(read("VERSION").trim(), "2.17.0");
  const tpl = read("src/template.html");
  const built = read("index.html");

  assert.match(built, /<span class="site-version">v2\.17\.0<\/span>/);
  assert.match(tpl, /data-nav-new-employment/);
  assert.match(built, /data-nav-new-employment/);

  // Zero static RF-/NJ-/NJS-/NJA- sample IDs leaked in template or built index
  for (const [name, content] of [["src/template.html", tpl], ["index.html", built]]) {
    assert.doesNotMatch(content, /\b(?:RF|NJ|NJS|NJA)-\d{3}\b/, name + ": zero static RF/NJ sample IDs");
  }

  // Extract redflag JS block and verify zero old v2.14.0 or banned terms
  const start = tpl.indexOf("v2.17.0 插红旗（方案 A 情报简报流） START");
  const end = tpl.indexOf("v2.17.0 插红旗（方案 A 情报简报流） END");
  assert.ok(start > 0 && end > start, "v2.17.0 redflag JS block markers exist");
  const rfBlock = tpl.slice(start, end);

  for (const banned of ["对照组", "合规痛点", "防误伤", "违规处置", "涉政有害", "跨事件撞库", "rf-drawer", "earlySignals", "清澜书"]) {
    assert.ok(!rfBlock.includes(banned), "redflag block must not contain: " + banned);
  }
  assert.ok(!tpl.includes("rf-drawer"), "old entity drawer CSS/JS must be removed");
  assert.ok(!tpl.includes("rf-sig-item"), "old early-signal bar CSS/JS must be removed");
});

test("v2.17.0 browser E2E: guest gate, empty & legacy fallback, 3.0 feed, 4 categories, 5 tactics, 5 platforms, 5 groups, lightbox, copy, mobile 390px, logout", async (t) => {
  const pw = loadPlaywright();
  if (!pw) { t.skip("playwright not installed"); return; }

  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route("**/*", (route) => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));

    // 1. Guest mode: nav visible, clicking shows gate, zero sample data
    await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#nj-page .sg-gate");
    const navText = await page.locator("nav.site-nav a[data-nav-new-employment]").textContent();
    assert.equal(navText.trim(), "插红旗");
    assert.equal(await page.locator(".rf-item, .rf-flt-wrap").count(), 0);
    assert.ok(await page.locator("[data-nj-login]").isVisible());

    // 2. Logged-in Empty DB state (3.0 with empty items)
    await page.evaluate(() => {
      window.__copiedText = "";
      if (!navigator.clipboard) Object.defineProperty(navigator, "clipboard", { value: {}, configurable: true });
      navigator.clipboard.writeText = (txt) => { window.__copiedText = String(txt || ""); return Promise.resolve(); };
      window.__mockRfPayload = { ok: true, schemaVersion: "3.0", windowLabel: "近 7 天 · 北京时间", items: [] };
      callFn = async (name, data) => {
        if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") return window.__mockRfPayload;
        return { ok: true };
      };
      currentUser = { uid: "test-uid-2170", email: "tester@janus.local", anonymous: false };
      njAuthChanged(currentUser);
    });
    await page.waitForSelector(".rf-empty-t");
    assert.match(await page.locator(".rf-empty-t").textContent(), /近 7 天暂无简报样本/);

    // 3. Legacy 2.0 fallback during cutover (no items array -> clean updating state, no crash)
    await page.evaluate(() => {
      window.__mockRfPayload = { ok: true, schemaVersion: "2.0", events: [{ id: "NJ-999" }] };
      njLoad(false);
    });
    await page.waitForSelector(".rf-empty-t");
    assert.match(await page.locator(".rf-empty-t").textContent(), /数据更新中，暂无简报样本/);

    // 4. Full 3.0 briefing feed payload
    const payload = fixtureV30(url);
    await page.evaluate((p) => {
      window.__mockRfPayload = p;
      njLoad(false);
    }, payload);
    await page.waitForSelector(".rf-item");

    assert.equal(await page.locator(".rf-item").count(), 5);
    // RF-005 has no image -> .is-no-img collapses thumbnail cleanly
    assert.equal(await page.locator('.rf-item[data-rf-item-id="RF-005"].is-no-img').count(), 1);
    assert.equal(await page.locator('.rf-item[data-rf-item-id="RF-005"] .rf-shot').count(), 0);

    // Tactics cap: RF-001 had 3 in payload -> capped at 2; RF-004 had 0 -> 0 badges
    assert.equal(await page.locator('.rf-item[data-rf-item-id="RF-001"] .rf-tac').count(), 2);
    assert.equal(await page.locator('.rf-item[data-rf-item-id="RF-004"] .rf-tac').count(), 0);

    // Xiaohongshu wordmark: SVG visible, .plat-name has .sr-only (no duplicated visible text)
    assert.equal(await page.locator('[data-rf-platform="小红书"] .plat-wordmark svg.mark-xhs').count(), 1);
    assert.equal(await page.locator('[data-rf-platform="小红书"] .plat-name.sr-only').count(), 1);
    assert.equal(await page.locator('.rf-item[data-rf-item-id="RF-003"] .plat-wordmark svg.mark-xhs').count(), 1);

    // Category filter: 4 mutually exclusive categories
    assert.equal(await page.locator("[data-rf-cat]").count(), 5); // 全部 + 4
    await page.click('[data-rf-cat="虚假造谣"]');
    assert.equal(await page.locator(".rf-item").count(), 2);
    await page.click('[data-rf-cat="暴力戾气"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-cat="摆拍引流"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-cat="挑动对立"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-cat="全部"]');
    assert.equal(await page.locator(".rf-item").count(), 5);

    // Tactic sub-tag filter (click to filter, click again to toggle off)
    await page.click('[data-rf-tactic="AI合成"]');
    assert.equal(await page.locator(".rf-item").count(), 2);
    await page.click('[data-rf-tactic="AI合成"]');
    assert.equal(await page.locator(".rf-item").count(), 5);
    await page.click('[data-rf-tactic="黑产导流"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-tactic="全部"]');
    assert.equal(await page.locator(".rf-item").count(), 5);

    // Platform filter (5 platforms)
    await page.click('[data-rf-platform="哔哩哔哩"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-platform="全部"]');
    assert.equal(await page.locator(".rf-item").count(), 5);

    // Group filter (三车两员)
    await page.click('[data-rf-group="外卖配送员"]');
    assert.equal(await page.locator(".rf-item").count(), 2);
    await page.click('[data-rf-group="全部"]');
    assert.equal(await page.locator(".rf-item").count(), 5);

    // Lightbox: clicking masked thumbnail opens main site lightbox
    await page.click('.rf-item[data-rf-item-id="RF-001"] .rf-shot');
    await page.waitForSelector("#lightbox.show");
    assert.match(await page.locator("#lightbox img").getAttribute("src"), /douyin\.svg/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("lightbox").classList.contains("show"));

    // Copy brief button
    const copyBtn = page.locator('.rf-item[data-rf-item-id="RF-001"] .rf-btn-copy');
    await copyBtn.click();
    const copied = await page.evaluate(() => window.__copiedText);
    assert.equal(copied, payload.items[0].brief);
    assert.match(await copyBtn.textContent(), /已复制/);

    // External link attributes
    const openLink = page.locator('.rf-item[data-rf-item-id="RF-001"] .rf-btn-open');
    assert.equal(await openLink.getAttribute("target"), "_blank");
    assert.equal(await openLink.getAttribute("rel"), "noopener noreferrer");

    // Mobile 390px: zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(120);
    const mobileOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth
    }));
    assert.ok(mobileOverflow.scrollW <= mobileOverflow.clientW, "390px mobile must not overflow horizontally: " + JSON.stringify(mobileOverflow));

    // Logout clears state and returns to guest gate
    await page.evaluate(() => {
      currentUser = null;
      njLogout();
    });
    await page.waitForSelector("#nj-page .sg-gate");
    assert.equal(await page.locator(".rf-item").count(), 0);
    assert.equal(await page.evaluate(() => njState.items.length), 0);

    assert.deepEqual(pageErrors, [], "zero uncaught page errors");
  } finally {
    await browser.close();
    server.close();
  }
});
