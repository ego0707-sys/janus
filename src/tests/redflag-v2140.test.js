"use strict";

// v2.14.0【插红旗】（三车两员 × 行动煽动，精炼版）受控权限、2.0协议对接、四阶时间线、实体撞库与排版防回退测试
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

const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";

function fixtureV20(baseUrl) {
  const shotUrl = baseUrl + "/media/logos/douyin.svg";
  return {
    ok: true,
    schemaVersion: "2.0",
    scope: "三车两员×行动煽动",
    stages: [
      { stage: 1, label: "① 苗头倡议" },
      { stage: 2, label: "② 评论/建群串联" },
      { stage: 3, label: "③ 明确时间地点" },
      { stage: 4, label: "④ 线下聚集" }
    ],
    earlySignals: [
      {
        id: "NJS-001", term: "统一保养", group: "货车司机", platforms: ["抖音", "快手"],
        count: 28, growthRatio: 2.4, growthLabel: "↑2.4×", crossEventCount: 2, isCrossHit: true,
        entityId: "slogan:统一保养", summary: "多地货车社群以“统一保养”代指同步停运。", updatedAt: "12月31日 18:00"
      },
      {
        id: "NJS-002", term: "集体休假", group: "外卖配送员", platforms: ["小红书"],
        count: 14, growthRatio: 1.8, growthLabel: "↑1.8×", crossEventCount: 1, isCrossHit: false,
        entityId: "slogan:集体休假", summary: "外卖骑手评论区出现“集体休假”试探号召。", updatedAt: "12月31日 17:20"
      }
    ],
    events: [
      {
        id: "NJ-101", order: 3,
        title: "豫鲁干线货车司机以“统一保养”串联元旦停运",
        stage: 3, stageLabel: "③ 明确时间地点",
        riskTarget: "行动煽动", riskLevel: "高危", group: "货车司机",
        cities: ["郑州", "济南"], platforms: ["抖音", "快手", "小红书"], slogans: ["统一保养"],
        firstSeenAt: "12月29日 09:30", firstSeenAtMs: Date.now() - 48 * 3600 * 1000,
        lastActiveAt: "12月31日 18:42", lastActiveAtMs: Date.now() - 2 * 3600 * 1000,
        brief: [
          { label: "态势", text: "豫鲁干线货车社群借运价争议发起元旦停运倡议。" },
          { label: "进展", text: "已出现明确时间与高速服务区集结点号召。" },
          { label: "撞库", text: "活跃账号卡友老周及暗语“统一保养”跨2起事件重复出现。" }
        ],
        timeline: [
          { stage: 1, stageLabel: "① 苗头倡议", time: "12月29日 09:30", platform: "抖音", detail: "首发短视频使用“统一保养”呼吁元旦停跑。", screenshotFileId: "cloud://test/1", screenshotTempUrl: shotUrl, sourceUrl: "https://example.com/rf/101-1" },
          { stage: 2, stageLabel: "② 评论/建群串联", time: "12月30日 14:15", platform: "快手", detail: "评论区置顶微信号引导拉入地市互助群。", screenshotFileId: "cloud://test/2", screenshotTempUrl: shotUrl, sourceUrl: "https://example.com/rf/101-2" },
          { stage: 3, stageLabel: "③ 明确时间地点", time: "12月31日 18:42", platform: "小红书", detail: "搬运图文明确1月1日8时郑州南服务区集结。", screenshotFileId: "cloud://test/3", screenshotTempUrl: shotUrl, sourceUrl: "https://example.com/rf/101-3" }
        ],
        screenshots: [
          { fileId: "cloud://test/1", tempUrl: shotUrl, platform: "抖音", caption: "首发停运视频评论区", stage: 1, stageLabel: "① 苗头倡议" },
          { fileId: "cloud://test/2", tempUrl: shotUrl, platform: "快手", caption: "建群串联置顶评论", stage: 2, stageLabel: "② 评论/建群串联" },
          { fileId: "cloud://test/3", tempUrl: shotUrl, platform: "小红书", caption: "集结时间地点搬运帖", stage: 3, stageLabel: "③ 明确时间地点" }
        ],
        sourceLinks: [
          { platform: "抖音", accountName: "卡友老周", kind: "首发帖", url: "https://example.com/rf/101-1" }
        ],
        crossHits: [
          { entityId: "account:NJA-101", type: "account", name: "卡友老周", crossEventCount: 2 },
          { entityId: "slogan:统一保养", type: "slogan", name: "统一保养", crossEventCount: 2 }
        ]
      },
      {
        id: "NJ-102", order: 2,
        title: "华东某市外卖骑手评论区建群串联午高峰集体停单",
        stage: 2, stageLabel: "② 评论/建群串联",
        riskTarget: "行动煽动", riskLevel: "预警", group: "外卖配送员",
        cities: ["杭州"], platforms: ["小红书", "抖音"], slogans: ["统一保养", "集体休假"],
        firstSeenAt: "12月30日 11:00", firstSeenAtMs: Date.now() - 24 * 3600 * 1000,
        lastActiveAt: "12月31日 16:10", lastActiveAtMs: Date.now() - 5 * 3600 * 1000,
        brief: [
          { label: "态势", text: "部分站点骑手围绕单价调整在评论区串联午高峰停单。" }
        ],
        timeline: [
          { stage: 1, stageLabel: "① 苗头倡议", time: "12月30日 11:00", platform: "抖音", detail: "发布午高峰集体不下线不接单倡议。", screenshotFileId: "", screenshotTempUrl: "", sourceUrl: "https://example.com/rf/102-1" },
          { stage: 2, stageLabel: "② 评论/建群串联", time: "12月31日 16:10", platform: "小红书", detail: "跨平台搬运并留暗号拉群。", screenshotFileId: "", screenshotTempUrl: "", sourceUrl: "https://example.com/rf/102-2" }
        ],
        screenshots: [],
        sourceLinks: [],
        crossHits: [
          { entityId: "account:NJA-101", type: "account", name: "卡友老周", crossEventCount: 2 }
        ]
      },
      {
        id: "NJ-103", order: 1,
        title: "西南网约车司机讨论机场候客区联合拒单苗头",
        stage: 1, stageLabel: "① 苗头倡议",
        riskTarget: "行动煽动", riskLevel: "关注", group: "网约车司机",
        cities: ["成都"], platforms: ["快手"], slogans: [],
        firstSeenAt: "12月31日 08:20", firstSeenAtMs: Date.now() - 12 * 3600 * 1000,
        lastActiveAt: "12月31日 08:20", lastActiveAtMs: Date.now() - 12 * 3600 * 1000,
        brief: [{ label: "态势", text: "机场候客区低价单讨论中出现联合拒单倡议。" }],
        timeline: [{ stage: 1, stageLabel: "① 苗头倡议", time: "12月31日 08:20", platform: "快手", detail: "直播切片提议早高峰集体关闭听单。", screenshotFileId: "", screenshotTempUrl: "", sourceUrl: "https://example.com/rf/103-1" }],
        screenshots: [],
        sourceLinks: [],
        crossHits: []
      },
      {
        id: "NJ-998", order: 0,
        title: "越界群体测试网络主播停播（应被前端过滤）",
        stage: 2, stageLabel: "② 评论/建群串联",
        riskTarget: "行动煽动", riskLevel: "关注", group: "网络主播",
        cities: ["测试市"], platforms: ["抖音"], slogans: [],
        firstSeenAt: "12月31日 07:00", lastActiveAt: "12月31日 07:00",
        brief: [], timeline: [], screenshots: [], sourceLinks: [], crossHits: []
      },
      {
        id: "NJ-999", order: 0,
        title: "越界口径测试涉政有害（应被前端过滤）",
        stage: 1, stageLabel: "① 苗头倡议",
        riskTarget: "涉政有害", riskLevel: "高危", group: "货车司机",
        cities: ["测试市"], platforms: ["抖音"], slogans: [],
        firstSeenAt: "12月31日 06:00", lastActiveAt: "12月31日 06:00",
        brief: [], timeline: [], screenshots: [], sourceLinks: [], crossHits: []
      }
    ],
    entities: [
      {
        id: "account:NJA-101", key: "NJA-101", type: "account", typeLabel: "关键账号",
        name: "卡友老周", isKey: true, crossEventCount: 2, isCrossHit: true,
        activePlatforms: ["抖音", "快手", "小红书"], lastActiveAt: "12月31日 18:42",
        summary: "该账号在货车停运与外卖停单两起行动煽动串联中均出现，负责跨平台搬运倡议并引导进群。",
        linkedEvents: [
          { eventId: "NJ-101", title: "豫鲁干线货车司机以“统一保养”串联元旦停运", stage: 3, stageLabel: "③ 明确时间地点", group: "货车司机", relation: "跨平台搬运并发布集结号召" },
          { eventId: "NJ-102", title: "华东某市外卖骑手评论区建群串联午高峰集体停单", stage: 2, stageLabel: "② 评论/建群串联", group: "外卖配送员", relation: "评论区引流拉群" }
        ],
        trajectory: [
          { time: "12月29日 09:30", platform: "抖音", detail: "发布“统一保养”停运倡议视频。", eventId: "NJ-101", sourceUrl: "https://example.com/rf/t1" },
          { time: "12月30日 14:15", platform: "快手", detail: "评论区引导加入货车停运互助群。", eventId: "NJ-101", sourceUrl: "https://example.com/rf/t2" },
          { time: "12月31日 18:42", platform: "小红书", detail: "搬运郑州南服务区集结图文并转发至外卖骑手话题。", eventId: "NJ-101", sourceUrl: "https://example.com/rf/t3" }
        ]
      },
      {
        id: "slogan:统一保养", key: "统一保养", type: "slogan", typeLabel: "规避暗语",
        name: "统一保养", isKey: false, crossEventCount: 2, isCrossHit: true,
        activePlatforms: ["抖音", "快手", "小红书"], lastActiveAt: "12月31日 18:42",
        summary: "以“统一保养”规避停运关键词审核，近7日提及上升2.4倍。",
        linkedEvents: [
          { eventId: "NJ-101", title: "豫鲁干线货车司机以“统一保养”串联元旦停运", stage: 3, stageLabel: "③ 明确时间地点", group: "货车司机", relation: "核心动员暗语" },
          { eventId: "NJ-102", title: "华东某市外卖骑手评论区建群串联午高峰集体停单", stage: 2, stageLabel: "② 评论/建群串联", group: "外卖配送员", relation: "评论区借用暗语" }
        ],
        trajectory: [
          { time: "12月31日 18:42", platform: "小红书", detail: "在小红书笔记正文与评论区高频出现。", eventId: "NJ-101", sourceUrl: "https://example.com/rf/s1" }
        ]
      }
    ],
    meta: { totalSignals: 2, totalEvents: 3, totalAccounts: 1, totalEntities: 2, crossHitEntities: 2, stageCounts: { "1": 1, "2": 1, "3": 1, "4": 0 }, groups: ["货车司机", "网约车司机", "出租车司机", "外卖配送员", "快递员"], targets: ["行动煽动"], updatedAt: "2027-01-01 01:18" }
  };
}

test("v2.15.1 static template and built index have version 2.15.1, zero leaked NJ data, zero old graph code, zero 涉政有害 branch", () => {
  assert.equal(read("VERSION").trim(), "2.15.1");
  const tpl = read("src/template.html");
  const idx = read("index.html");
  assert.match(idx, /<span class="site-version">v2\.15\.1<\/span>/);
  for (const [name, content] of [["src/template.html", tpl], ["index.html", idx]]) {
    assert.ok(!/\bNJ-\d{3}\b/.test(content), name + " must not embed NJ-xxx records");
    assert.ok(!/\bNJS-\d{3}\b/.test(content), name + " must not embed NJS-xxx records");
    assert.ok(!/\bNJA-\d{3}\b/.test(content), name + " must not embed NJA-xxx records");
    assert.ok(!content.includes("示例数据"), name + " must not contain 示例数据");
    assert.ok(!content.includes("nj-canvas"), name + " must not retain v2.13.0 graph canvas code");
    assert.ok(!content.includes("nj-board"), name + " must not retain v2.13.0 graph board code");
    assert.ok(!content.includes('NJ_TARGETS = ["行动煽动", "涉政有害"]'), name + " must not retain 涉政有害 branch");
    assert.ok(content.includes('data-nav-new-employment'), name + " must contain top nav 插红旗 link");
  }
});

test("v2.14.0 browser E2E: guest gate, empty DB, 2.0 protocol views, Xiaohongshu icon spacing, copy brief, mobile 390px, logout", async (t) => {
  const pw = loadPlaywright();
  if (!pw) { t.skip("playwright not installed"); return; }

  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));

    // 1. Guest mode: nav visible, clicking shows gate, zero data
    await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#nj-page .sg-gate");
    const navText = await page.locator("nav.site-nav a[data-nav-new-employment]").textContent();
    assert.equal(navText.trim(), "插红旗");
    assert.equal(await page.locator(".rf-sig, .rf-row, .rf-drawer").count(), 0);
    assert.ok(await page.locator("[data-nj-login]").isVisible());

    // Helper to inject logged-in state & mock steadySeedsApi
    const emptyPayload = {
      ok: true, schemaVersion: "2.0", scope: "三车两员×行动煽动",
      stages: [
        { stage: 1, label: "① 苗头倡议" }, { stage: 2, label: "② 评论/建群串联" },
        { stage: 3, label: "③ 明确时间地点" }, { stage: 4, label: "④ 线下聚集" }
      ],
      earlySignals: [], events: [], entities: [],
      meta: { totalSignals: 0, totalEvents: 0, totalAccounts: 0, totalEntities: 0, crossHitEntities: 0, stageCounts: { "1": 0, "2": 0, "3": 0, "4": 0 } }
    };

    // 2. Logged-in Empty DB state
    await page.evaluate((payload) => {
      window.__copiedText = "";
      if (!navigator.clipboard) Object.defineProperty(navigator, "clipboard", { value: {}, configurable: true });
      navigator.clipboard.writeText = (txt) => { window.__copiedText = String(txt || ""); return Promise.resolve(); };
      window.__mockRfPayload = payload;
      callFn = async (name, data) => {
        if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") return window.__mockRfPayload;
        return { ok: true };
      };
      currentUser = { uid: "test-uid-2140", email: "tester@janus.local", anonymous: false };
      njAuthChanged(currentUser);
    }, emptyPayload);

    await page.waitForSelector(".rf-empty-t");
    assert.equal(await page.locator(".rf-sig").count(), 0, "earlySignals empty -> must not render .rf-sig bar");
    assert.match(await page.locator(".rf-empty-t").textContent(), /当前暂无行动煽动监测线索/);

    // 3. Logged-in Full 2.0 protocol payload
    const payload = fixtureV20(url);
    await page.evaluate((p) => {
      window.__mockRfPayload = p;
      njLoad(false);
    }, payload);

    await page.waitForSelector(".rf-row");
    // Out-of-scope 网络主播 & 涉政有害 filtered out -> 3 valid rows
    assert.equal(await page.locator(".rf-row").count(), 3);
    assert.equal(await page.locator(".rf-sig").count(), 1);
    assert.equal(await page.locator(".rf-sig-item").count(), 2);

    // Group filter: 货车司机 -> 1 row
    await page.click('[data-rf-group="货车司机"]');
    assert.equal(await page.locator(".rf-row").count(), 1);
    await page.click('[data-rf-group="全部"]');
    assert.equal(await page.locator(".rf-row").count(), 3);

    // Stage filter: stage 2 -> 1 row
    await page.selectOption("[data-rf-stage]", "2");
    assert.equal(await page.locator(".rf-row").count(), 1);
    await page.selectOption("[data-rf-stage]", "0");
    assert.equal(await page.locator(".rf-row").count(), 3);

    // Search filter: account name 卡友老周 -> 2 rows
    await page.fill("[data-rf-search]", "卡友老周");
    assert.equal(await page.locator(".rf-row").count(), 2);
    await page.click("[data-rf-search-clear]");
    assert.equal(await page.locator(".rf-row").count(), 3);

    // Clicking cross-hit object in list opens Entity Drawer without navigating to detail
    await page.click('.rf-row[data-rf-event="NJ-101"] .rf-obj.hit[data-rf-entity="account:NJA-101"]');
    await page.waitForSelector("#rf-drawer");
    assert.equal(await page.locator(".rf-detail").count(), 0);
    assert.match(await page.locator("#rf-drawer .rf-hit-tag").textContent(), /跨事件撞库 · 2起/);

    // Verify Xiaohongshu wide SVG icon does NOT overlap Chinese text in trajectory!
    const xhsMetrics = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll("#rf-drawer .rf-trk li"));
      for (const li of rows) {
        const svg = li.querySelector("svg.mark-xhs");
        const txt = li.querySelector(".rf-trk-txt");
        if (svg && txt) {
          const sr = svg.getBoundingClientRect();
          const tr = txt.getBoundingClientRect();
          return { svgRight: sr.right, svgWidth: sr.width, txtLeft: tr.left, gap: tr.left - sr.right };
        }
      }
      return null;
    });
    assert.ok(xhsMetrics, "expected Xiaohongshu icon row in trajectory");
    assert.ok(xhsMetrics.svgWidth > 20, "Xiaohongshu SVG must keep wide aspect ratio, got " + xhsMetrics.svgWidth);
    assert.ok(xhsMetrics.gap >= 6, "Xiaohongshu SVG must not overlap text, gap=" + xhsMetrics.gap);

    // Copy entity summary
    await page.click('[data-rf-copy-entity="account:NJA-101"]');
    const entCopied = await page.evaluate(() => window.__copiedText);
    assert.match(entCopied, /卡友老周/);

    // Jump from drawer linked event to single-column Event Detail
    await page.click('#rf-drawer [data-rf-jump-event="NJ-101"]');
    await page.waitForSelector(".rf-detail");
    assert.equal(await page.locator("#rf-drawer").count(), 0);
    assert.equal(await page.locator(".rf-tl-i").count(), 4);
    assert.match(await page.locator(".rf-tl-i.todo").textContent(), /暂未监测到实证/);
    assert.equal(await page.locator(".rf-evd .rf-shot").count(), 3);

    // Copy reporting brief
    await page.click('[data-rf-copy-brief="NJ-101"]');
    const briefCopied = await page.evaluate(() => window.__copiedText);
    assert.match(briefCopied, /NJ-101/);
    assert.match(briefCopied, /豫鲁干线货车司机/);

    // Open screenshot lightbox from timeline
    await page.click('.rf-tl-acts [data-rf-shot-url]');
    await page.waitForSelector("#lightbox.show");
    await page.keyboard.press("Escape");

    // Back to overview
    await page.click("[data-rf-back]");
    await page.waitForSelector(".rf-row");

    // 4. Mobile 390px viewport check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const mobileOverflow = await page.evaluate(() => { const m = document.getElementById("nj-page"); return m ? (m.scrollWidth - m.clientWidth) : 999; });
    assert.ok(mobileOverflow <= 1, "mobile 390px must not overflow horizontally, overflow=" + mobileOverflow);

    // 5. Logout cleanup
    await page.evaluate(() => {
      currentUser = null;
      njLogout();
    });
    await page.waitForSelector("#nj-page .sg-gate");
    assert.equal(await page.locator(".rf-row, .rf-sig, #rf-drawer").count(), 0);
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
