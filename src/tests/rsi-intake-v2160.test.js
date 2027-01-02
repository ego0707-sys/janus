"use strict";

// v2.17.1 RSI 与 Intake 回归测试：
// 1) 8 项主导航（桌面 1440px 单行 + 手机 390px 2x4 零溢出，主站与 archive.html 一致）
// 2) 受限访问拦截页（未登录 / 已登录未获批 / 等待审批）
// 3) 跨板块流转改版：真实空态（零旧版两两静态表）+ 动态流转谱系树（1→N 并行扇出 + 3 跳接力，含第 9 模块【插红旗】、折叠/展开、无指向 Intake 连线）+ 高转化组合打法榜
// 4) 动态模块渲染（完全由后端 modules[] 驱动，新增未知模块自动渲染卡片）
// 5) 管理员审批抽屉与 Intake（alpha / field）表单及非管理员双锁权限隔离
// 6) 保密红线零命中硬断言
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function loadPlaywright() {
  for (const cand of [
    "playwright",
    "playwright-core",
    "/usr/lib/node_modules/playwright",
    "/usr/local/lib/node_modules/playwright",
    "/opt/pw/node_modules/playwright",
    "/home/box/.npm-global/lib/node_modules/playwright",
  ]) {
    try { return require(cand); } catch (e) {}
  }
  return null;
}

function chromePath() {
  for (const p of [
    process.env.CHROME_PATH,
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
  ]) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function startStaticServer(dir) {
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".woff2": "font/woff2",
  };
  const server = http.createServer((req, res) => {
    const clean = (req.url || "/").split("?")[0];
    const rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
    const full = path.join(dir, rel);
    if (!full.startsWith(dir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

test("v2.17.1 static checks: version, 8-item nav, zero old pairwise table, zero secrecy-banned strings", () => {
  assert.equal(read("VERSION").trim(), "2.17.2");
  const files = ["src/template.html", "index.html", "archive.html", "src/archive-template.html"];
  // Encoded banned terms so test source itself never contains literal sensitive words
  const banned = [
    Buffer.from("55uR566h5oyH5Luk", "base64").toString("utf8"),
    Buffer.from("cmVndWxhdG9yeV9kaXJlY3RpdmU=", "base64").toString("utf8"),
    Buffer.from("56eB5a+G5ZaC5paZ5Y+w", "base64").toString("utf8"),
    Buffer.from("5ZaC5paZ", "base64").toString("utf8"),
  ];
  for (const rel of files) {
    const content = read(rel);
    const rfIdx = content.indexOf("插红旗</a>");
    const rsiIdx = content.indexOf(">RSI</a>");
    assert.ok(rfIdx > 0 && rsiIdx > rfIdx, rel + ": RSI nav must immediately follow 插红旗");
    for (const word of banned) {
      assert.equal(content.toLowerCase().includes(word.toLowerCase()), false, rel + " leaked banned word");
    }
  }
  const idx = read("index.html");
  assert.match(idx, /<span class="site-version">v2\.17\.2<\/span>/);
  assert.ok(idx.includes('name: "evolutionApi"') || idx.includes('callFn("evolutionApi"'));
  assert.equal(idx.includes("rsi-flow-table"), false, "index.html must remove legacy pairwise table");
  assert.equal(idx.includes("rsi-flow-pair"), false, "index.html must remove legacy pairwise arrow");
});

test("v2.17.1 browser E2E: nav, gates, live empty state, dynamic 1->N + 3-hop flow tree & topPaths (with red_flag), non-admin isolation, admin Intake, mobile 390px", async (t) => {
  const pw = loadPlaywright();
  const chrome = chromePath();
  if (!pw) {
    t.diagnostic("Playwright/Chromium unavailable; skipping browser E2E");
    return;
  }

  const server = await startStaticServer(ROOT);
  const { port } = server.address();
  const baseUrl = "http://127.0.0.1:" + port;
  const browser = await pw.chromium.launch({ executablePath: chrome || undefined, headless: true, args: ["--no-sandbox"] });

  const BANNED_REG_WORD = Buffer.from("55uR566h5oyH5Luk", "base64").toString("utf8");

  const makeMockScript = (cfg) => `
    window.__RSI_CALLS = [];
    window.cloudbase = {
      init() {
        const user = ${JSON.stringify(cfg.user || null)};
        const state = ${JSON.stringify(cfg.state)};
        return {
          auth() {
            return {
              onLoginStateChanged(cb) { setTimeout(() => cb({ user }), 10); },
              getLoginState: async () => ({ user }),
              getSession: async () => ({ data: { session: user ? { user } : null } }),
              signOut: async () => {},
              signInWithOAuth: async () => {},
            };
          },
          async callFunction({ name, data }) {
            window.__RSI_CALLS.push({ name, data });
            if (name !== "evolutionApi") return { result: { ok: true } };
            const act = data && data.action;
            if (act === "getDashboard" || act === "getEvolutionData") return { result: state.dashboard };
            if (act === "requestAccess") {
              state.dashboard.requestStatus = "pending";
              return { result: { ok: true, requestId: "req-1", requestStatus: "pending", isAdmin: false } };
            }
            if (act === "listAccessRequests") return { result: { ok: true, isAdmin: true, requests: state.requests || [] } };
            if (act === "reviewAccessRequest") {
              const r = (state.requests || []).find(x => x.requestId === data.requestId);
              if (r) r.status = data.decision;
              return { result: { ok: true, isAdmin: true, request: r } };
            }
            if (act === "listPrivateFeeds") return { result: { ok: true, isAdmin: true, feeds: state.feeds || [] } };
            if (act === "submitPrivateFeed") {
              const f = {
                id: "feed-" + ((state.feeds || []).length + 1),
                feedType: data.feedType,
                text: data.text,
                url: data.url || "",
                validFrom: data.validFrom || "",
                validUntil: data.validUntil || "",
                redactedDirection: data.redactedDirection || "",
                images: data.images || [],
                parsedTargets: ["模拟定向方向"],
                status: "active",
              };
              state.feeds = [f].concat(state.feeds || []);
              return { result: { ok: true, isAdmin: true, feed: f } };
            }
            if (act === "updatePrivateFeedStatus") {
              const f = (state.feeds || []).find(x => x.id === data.feedId);
              if (f) f.status = data.status;
              return { result: { ok: true, isAdmin: true, feed: f } };
            }
            if (act === "deletePrivateFeed") {
              state.feeds = (state.feeds || []).filter(x => x.id !== data.feedId);
              return { result: { ok: true, isAdmin: true } };
            }
            return { result: { ok: true } };
          },
        };
      },
    };
  `;

  try {
    // 1. Guest (unauthenticated) gate + 8-item desktop nav
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.addInitScript(makeMockScript({ user: null, state: { dashboard: { ok: true, authenticated: false, authorized: false, requestStatus: "none", isAdmin: false } } }));
      await page.goto(baseUrl + "/#rsi", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".rsi-gate h1");
      assert.equal(await page.locator(".rsi-gate h1").textContent(), "受限访问");
      assert.equal(await page.locator(".rsi-gate-sub").textContent(), "需管理员审批");
      const navCount = await page.locator(".site-top-a .main-inner > .site-nav a").count();
      assert.equal(navCount, 8, "Desktop nav must have 8 items");
      const navOverflow = await page.evaluate(() => {
        const nav = document.querySelector(".site-top-a .main-inner > .site-nav");
        const links = [...nav.querySelectorAll("a")];
        const ys = new Set(links.map(a => Math.round(a.getBoundingClientRect().top)));
        return { rows: ys.size, overflow: document.documentElement.scrollWidth > window.innerWidth };
      });
      assert.equal(navOverflow.rows, 1, "Desktop 1440px 8-item nav must stay on 1 row");
      assert.equal(navOverflow.overflow, false, "Desktop 1440px must have zero horizontal overflow");
      await page.close();
    }

    // 2. Logged-in unauthorized -> submit request -> pending state
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.addInitScript(makeMockScript({
        user: { uid: "u-member", email: "member@example.com", nickName: "成员甲" },
        state: { dashboard: { ok: true, authenticated: true, authorized: false, requestStatus: "none", isAdmin: false } },
      }));
      await page.goto(baseUrl + "/#rsi", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-rsi-submit-request]");
      await page.fill("#rsi-req-reason", "日常巡查协作需要");
      await page.click("[data-rsi-submit-request]");
      await page.waitForSelector(".rsi-gate-state b");
      assert.equal(await page.locator(".rsi-gate-state b").textContent(), "等待审批");
      await page.close();
    }

    // 3. Live empty state (9 modules incl. red_flag, 1884 terms, flows: [], topPaths: [], 0 cold-start edges)
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const nineModules = [
        { id: "risk_main", name: "风险主库", code: "risk_main", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 162, termCount: 535, edgeCount: 0 } },
        { id: "overseas", name: "境外态势", code: "overseas", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 84, termCount: 312, edgeCount: 0 } },
        { id: "steady_watch", name: "稳中向好", code: "steady_watch", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 156, termCount: 280, edgeCount: 0 } },
        { id: "impersonation", name: "仿冒专区", code: "impersonation", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 34, termCount: 190, edgeCount: 0 } },
        { id: "storm_eye", name: "风暴眼", code: "storm_eye", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 18, termCount: 220, edgeCount: 0 } },
        { id: "special_watch", name: "专题监测", code: "special_watch", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 9, termCount: 118, edgeCount: 0 } },
        { id: "algorithm_training", name: "算法养号", code: "algorithm_training", category: "intake", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 21, termCount: 137, edgeCount: 0 } },
        { id: "red_flag", name: "插红旗", code: "red_flag", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 0, termCount: 92, edgeCount: 0 } },
        { id: "private_feeder", name: "Intake", code: "private_feeder", category: "feeder", flowRole: "source_only", status: "active", summary: { entryCount: 0, termCount: 0, edgeCount: 0 } },
      ];
      await page.addInitScript(makeMockScript({
        user: { uid: "2128331004815872000", email: "ergoo0707@gmail.com", nickName: "Enzo" },
        state: {
          dashboard: {
            ok: true, authenticated: true, authorized: true, requestStatus: "approved", isAdmin: true, redactedForViewer: false,
            updatedAt: "2027-01-02 01:04:12",
            stats: { totalModules: 9, totalTerms: 1884, totalEdges: 0, totalFlows: 0, totalTopPaths: 0, totalEvents: 2 },
            timeline: [{ date: "2027-01-02", hitRate: null, crossTransfers: 0, activeQueries: 1884, milestones: [{ type: "module_registered", label: "注册第 9 模块：插红旗" }] }],
            modules: nineModules,
            flows: [],
            topPaths: [],
            crossLinks: [],
            recentEvents: [],
          },
        },
      }));
      await page.goto(baseUrl + "/#rsi", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-rsi-flows-empty]");
      assert.equal(await page.locator(".rsi-flow-table").count(), 0, "Legacy pairwise table must not exist");
      assert.equal((await page.locator("[data-rsi-flows-empty]").textContent()).trim(), "等待首轮真实流转（支持一料并行扇出多板块与任意多跳接力）");
      assert.equal((await page.locator("[data-rsi-paths-empty]").textContent()).trim(), "将在首轮复盘后自动汇总高转化组合");
      const meta = (await page.locator(".rsi-meta").innerText()).replace(/\s+/g, " ");
      assert.match(meta, /已注册模块 9/);
      assert.match(meta, /词路总计 1884/);
      assert.match(meta, /跨板块流转 0/);
      assert.equal(await page.locator(".rsi-card").count(), 9);
      assert.ok((await page.locator(".rsi-card-name").allTextContents()).includes("插红旗"));
      await page.close();
    }

    // 4. Authorized non-admin (390px mobile): dynamic 1->N + 3-hop flow tree (incl. red_flag + unknown 10th), topPaths, double-lock isolation, zero overflow
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const modules = [
        { id: "risk_main", name: "风险主库", code: "risk_main", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 48, termCount: 535, edgeCount: 2 }, topTerms: [{ term: "结算u", kind: "search_term", weight: 1.2, frequency: 2 }], transfers: [], logs: [], weightChanges: [] },
        { id: "steady_watch", name: "稳中向好", code: "steady_watch", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 30, termCount: 120, edgeCount: 1 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
        { id: "algorithm_training", name: "算法养号", code: "algorithm_training", category: "intake", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 12, termCount: 60, edgeCount: 1 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
        { id: "red_flag", name: "插红旗", code: "red_flag", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 5, termCount: 40, edgeCount: 1 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
        { id: "custom_probe_10", name: "未知新板块十号", code: "custom_probe_10", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 7, termCount: 19, edgeCount: 1 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
        { id: "private_feeder", name: "Intake", code: "private_feeder", category: "feeder", flowRole: "source_only", status: "active", summary: { entryCount: 0, termCount: 0, edgeCount: 4 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
      ];
      await page.addInitScript(makeMockScript({
        user: { uid: "u-approved", email: "approved@example.com", nickName: "已获批成员" },
        state: {
          dashboard: {
            ok: true, authenticated: true, authorized: true, requestStatus: "approved", isAdmin: false, redactedForViewer: true,
            stats: { totalModules: 6, totalTerms: 774, totalEdges: 0, totalFlows: 1, totalTopPaths: 2, totalEvents: 1 },
            timeline: [{ date: "2027-01-02", hitRate: 0.52, crossTransfers: 3, activeQueries: 774, milestones: [{ type: "bootstrap_init", label: "冷启动" }] }],
            modules,
            flows: [
              {
                flowId: "FLOW-20270102-001",
                rootModule: "private_feeder",
                rootLabel: "Intake",
                title: "敏感原文不应泄露",
                redactedTitle: "高优定向任务流转（已脱敏）",
                sensitivity: "alpha",
                createdAt: "2027-01-02 01:05:00 北京时间",
                nodes: [
                  { nodeId: "N1", parentNodeId: null, moduleId: "algorithm_training", status: "admitted", reason: "推荐流命中样本", processCredit: 0.35, outcomeClueId: null, timestamp: "2027-01-02 01:06" },
                  { nodeId: "N2", parentNodeId: "N1", moduleId: "steady_watch", status: "in_progress", reason: "跨平台复核中", processCredit: 0.45, outcomeClueId: "SG-157", timestamp: "2027-01-02 01:08" },
                  { nodeId: "N3", parentNodeId: "N2", moduleId: "risk_main", status: "admitted", reason: "达标入主库", processCredit: 0.82, outcomeClueId: "RAD-211", timestamp: "2027-01-02 01:12" },
                  { nodeId: "N4", parentNodeId: null, moduleId: "red_flag", status: "pending", reason: "新就业群体同步排查", processCredit: 0.25, outcomeClueId: "RF-001", timestamp: "2027-01-02 01:07" },
                  { nodeId: "N5", parentNodeId: "N4", moduleId: "custom_probe_10", status: "rejected", reason: "未达收口门槛", processCredit: 0.1, outcomeClueId: null, timestamp: "2027-01-02 01:15" },
                  { nodeId: "N_BAD", parentNodeId: "N1", moduleId: "private_feeder", status: "in_progress", reason: "禁止回指", processCredit: 0.5, outcomeClueId: null, timestamp: "2027-01-02 01:09" },
                ],
              },
            ],
            topPaths: [
              {
                id: "PATH-001",
                pathSignature: "Intake → 算法养号 → 稳中向好 → 风险主库",
                hops: ["private_feeder", "algorithm_training", "steady_watch", "risk_main"],
                runs: 5,
                admittedHits: 3,
                conversionRate: 0.6,
                avgProcessCredit: 0.72,
                weight: 1.38,
                status: "promoted",
              },
              {
                id: "PATH-002",
                pathSignature: "插红旗 → 未知新板块十号",
                hops: ["red_flag", "custom_probe_10"],
                runs: 4,
                admittedHits: 1,
                conversionRate: 0.25,
                avgProcessCredit: 0.34,
                weight: 0.85,
                status: "demoted",
              },
            ],
            crossLinks: [],
            recentEvents: [],
          },
        },
      }));
      await page.goto(baseUrl + "/#intake", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".rsi-ft-card");
      // Non-admin visiting #intake must NOT see Intake form or admin buttons
      assert.equal(await page.locator("#rsi-intake-form").count(), 0);
      assert.equal(await page.locator("[data-rsi-open-drawer]").count(), 0);
      assert.equal(await page.locator("[data-rsi-open-intake]").count(), 0);
      // Dynamic unknown module & red_flag rendered automatically
      const cardNames = await page.locator(".rsi-card-name").allTextContents();
      assert.ok(cardNames.includes("未知新板块十号"), "Unknown dynamic module must render automatically");
      assert.ok(cardNames.includes("插红旗"), "9th module 插红旗 must render automatically");
      // Flow tree root redacted + 1->N + 3-hop nodes mapped dynamically + zero child pointing to Intake
      assert.equal(await page.locator(".rsi-ft-root").textContent(), "内部高优信号");
      assert.equal(await page.locator(".rsi-ft-title").textContent(), "高优定向任务流转（已脱敏）");
      const treeModNames = await page.locator(".rsi-tree-mod").allTextContents();
      assert.deepEqual(treeModNames, ["算法养号", "稳中向好", "风险主库", "插红旗", "未知新板块十号"]);
      const treeText = await page.locator(".rsi-ft-body").innerText();
      assert.ok(treeText.includes("过程归因 82%"));
      assert.ok(treeText.includes("RAD-211"));
      assert.ok(treeText.includes("已入库") && treeText.includes("进行中") && treeText.includes("待处理") && treeText.includes("已淘汰"));
      // Collapse and re-expand flow card
      await page.click('[data-rsi-toggle-flow="FLOW-20270102-001"]');
      assert.equal(await page.locator('.rsi-ft-card[data-rsi-flow-card="FLOW-20270102-001"] .rsi-ft-body').count(), 0);
      await page.click('[data-rsi-toggle-flow="FLOW-20270102-001"]');
      assert.equal(await page.locator('.rsi-ft-card[data-rsi-flow-card="FLOW-20270102-001"] .rsi-ft-body').count(), 1);
      // Non-admin double-lock: zero Intake / private_feeder / banned word in visible text AND DOM
      const assertNoRestrictedVisible = async () => {
        const visible = await page.locator("body").innerText();
        assert.equal(visible.split("Intake").length - 1, 0, "non-admin visible Intake count");
        assert.equal(visible.split("private_feeder").length - 1, 0, "non-admin visible private_feeder count");
        assert.equal(visible.split(BANNED_REG_WORD).length - 1, 0, "non-admin visible banned word count");
        assert.equal(visible.includes("敏感原文不应泄露"), false, "alpha raw title must be redacted for non-admin");
        const markup = await page.locator("#rsi-main").innerHTML();
        assert.equal(/Intake|private_feeder/.test(markup), false, "non-admin RSI DOM must not contain restricted module traces");
        assert.equal(markup.includes(BANNED_REG_WORD), false, "non-admin RSI DOM must not contain banned word");
      };
      await assertNoRestrictedVisible();
      const meta = (await page.locator(".rsi-meta").innerText()).replace(/\s+/g, " ");
      assert.match(meta, /已注册模块 5/);
      assert.match(meta, /跨板块流转 1/);
      await page.click('.rsi-card[data-rsi-mod="risk_main"]');
      await page.waitForSelector(".rsi-detail");
      await assertNoRestrictedVisible();
      // Mobile 390px: 2 rows of 4 nav items, zero horizontal overflow with populated tree & topPaths
      const mobCheck = await page.evaluate(() => {
        const nav = document.querySelector(".site-top-a .main-inner > .site-nav");
        const links = [...nav.querySelectorAll("a")];
        const ys = new Set(links.map(a => Math.round(a.getBoundingClientRect().top)));
        return { count: links.length, rows: ys.size, overflow: document.documentElement.scrollWidth > window.innerWidth };
      });
      assert.equal(mobCheck.count, 8);
      assert.equal(mobCheck.rows, 2, "Mobile 390px 8-item nav must wrap into 2 rows");
      assert.equal(mobCheck.overflow, false, "Mobile 390px must have zero horizontal overflow");
      await page.close();
    }

    // 5. Admin: flow tree with Intake root (zero child pointing to Intake) + topPaths table + approval drawer + Intake form
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.addInitScript(makeMockScript({
        user: { uid: "2128331004815872000", email: "ergoo0707@gmail.com", nickName: "Enzo" },
        state: {
          dashboard: {
            ok: true, authenticated: true, authorized: true, requestStatus: "approved", isAdmin: true, redactedForViewer: false,
            stats: { totalModules: 3, totalTerms: 110, totalEdges: 0, totalFlows: 1, totalTopPaths: 1, totalEvents: 1 },
            timeline: [{ date: "2027-01-02", hitRate: 0.42, crossTransfers: 2, activeQueries: 110, milestones: [{ type: "feed_ingested", label: "新信源入库" }] }],
            modules: [
              { id: "risk_main", name: "风险主库", code: "risk_main", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 48, termCount: 70, edgeCount: 0 }, topTerms: [{ term: "测试词", kind: "search_term", weight: 1, frequency: 3 }], transfers: [], logs: [], weightChanges: [] },
              { id: "red_flag", name: "插红旗", code: "red_flag", category: "catalog", flowRole: "relay_and_sink", status: "active", summary: { entryCount: 6, termCount: 40, edgeCount: 0 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
              { id: "private_feeder", name: "Intake", code: "private_feeder", category: "feeder", flowRole: "source_only", status: "active", summary: { entryCount: 0, termCount: 0, edgeCount: 0 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
            ],
            flows: [
              {
                flowId: "FLOW-20270102-009",
                rootModule: "private_feeder",
                rootLabel: "Intake",
                title: "管理员可见定向线索并行扇出",
                sensitivity: "field",
                createdAt: "2027-01-02 01:05:00",
                nodes: [
                  { nodeId: "A1", parentNodeId: null, moduleId: "red_flag", status: "admitted", reason: "命中三车两员摆拍", processCredit: 0.65, outcomeClueId: "RF-002", timestamp: "2027-01-02 01:08" },
                  { nodeId: "A2", parentNodeId: "A1", moduleId: "risk_main", status: "in_progress", reason: "升级复核", processCredit: 0.5, outcomeClueId: null, timestamp: "2027-01-02 01:10" },
                  { nodeId: "A_NO", parentNodeId: "A1", moduleId: "private_feeder", status: "pending", reason: "绝不渲染", processCredit: 0.1, outcomeClueId: null, timestamp: "2027-01-02 01:11" },
                ],
              },
            ],
            topPaths: [
              {
                id: "PATH-A1",
                pathSignature: "Intake → 插红旗 → 风险主库",
                hops: ["private_feeder", "red_flag", "risk_main"],
                runs: 6,
                admittedHits: 4,
                conversionRate: 0.667,
                avgProcessCredit: 0.78,
                weight: 1.52,
                status: "promoted",
              },
            ],
            crossLinks: [],
            recentEvents: [],
          },
          requests: [{ requestId: "req-99", uid: "u-2", displayName: "分析员乙", email: "b@example.com", reason: "查看词路", status: "pending", requestedAt: "2027-01-01T22:00:00+08:00" }],
          feeds: [],
        },
      }));
      await page.goto(baseUrl + "/#rsi", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-rsi-open-drawer]");
      assert.equal(await page.locator('.rsi-card[data-rsi-mod="private_feeder"] .rsi-card-code').textContent(), "INTAKE");
      assert.equal((await page.locator("body").innerText()).includes("private_feeder"), false);
      // Admin sees Intake as root, but NEVER as a child node
      assert.equal(await page.locator(".rsi-ft-root").textContent(), "Intake");
      assert.deepEqual(await page.locator(".rsi-tree-mod").allTextContents(), ["插红旗", "风险主库"]);
      const pathRowText = await page.locator(".rsi-path-table tbody tr").first().innerText();
      assert.ok(pathRowText.includes("Intake") && pathRowText.includes("插红旗") && pathRowText.includes("风险主库"));
      assert.ok(pathRowText.includes("66.7%") && pathRowText.includes("1.52") && pathRowText.includes("晋升"));
      await page.click("[data-rsi-open-drawer]");
      await page.waitForSelector("#rsi-drawer .rsi-req");
      await page.click("[data-rsi-review='req-99'][data-decision='approved']");
      await page.waitForTimeout(150);
      await page.click("[data-rsi-close-drawer]");
      await page.click("[data-rsi-open-intake]");
      await page.waitForSelector("#rsi-intake-form");
      assert.equal(await page.locator(".rsi-drop > span").textContent(), "支持 jpg、png、webp、gif，单张不超过 4MB");
      await page.fill("#rsi-feed-text", "关注某类异常聚集苗头");
      await page.fill("#rsi-feed-redacted", "定向方向摘要");
      await page.click("#rsi-intake-form button[type='submit']");
      await page.waitForSelector(".rsi-tbl .rsi-ftype.alpha");
      assert.equal(await page.locator(".rsi-tbl .rsi-ftype.alpha").textContent(), "Alpha");
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});
