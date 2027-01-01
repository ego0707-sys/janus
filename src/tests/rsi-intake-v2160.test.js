"use strict";

// v2.16.0 RSI 与 Intake 回归测试：
// 1) 8 项主导航（桌面 1440px 单行 + 手机 390px 2x4 零溢出，主站与 archive.html 一致）
// 2) 受限访问拦截页（未登录 / 已登录未获批 / 等待审批）
// 3) 动态模块渲染（完全由后端 modules[] 驱动，新增未知模块自动渲染卡片）
// 4) 管理员审批抽屉与 Intake（alpha / field）表单及非管理员权限隔离
// 5) 保密红线零命中硬断言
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

test("v2.16.0 static checks: version, 8-item nav, zero secrecy-banned strings", () => {
  assert.equal(read("VERSION").trim(), "2.17.0");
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
  assert.match(idx, /<span class="site-version">v2\.17\.0<\/span>/);
  assert.ok(idx.includes('name: "evolutionApi"') || idx.includes('callFn("evolutionApi"'));
});

test("v2.16.0 browser E2E: 8-item nav, gate states, dynamic modules (+unknown 10th), admin drawer & Intake, non-admin isolation, mobile 390px", async (t) => {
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

    // 3. Authorized non-admin: dynamic modules (including brand-new unknown module!), NO admin buttons, #intake blocked
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const modules = [
        { id: "risk_main", name: "风险主库", code: "risk_main", category: "catalog", status: "active", summary: { entryCount: 48, termCount: 535, edgeCount: 2 }, topTerms: [{ term: "结算u", kind: "search_term", weight: 1.2, frequency: 2 }], transfers: [], logs: [], weightChanges: [] },
        { id: "custom_probe_10", name: "未知新板块十号", code: "custom_probe_10", category: "catalog", status: "active", summary: { entryCount: 7, termCount: 19, edgeCount: 1 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
        { id: "private_feeder", name: "Intake", code: "private_feeder", category: "feeder", status: "active", summary: { entryCount: 0, termCount: 0, edgeCount: 4 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
        { id: "private_feeder", name: "隐藏模块甲", code: "hidden_a", status: "active", summary: {} },
        { id: "hidden_b", name: "隐藏模块乙", code: "private_feeder", status: "active", summary: {} },
        { id: "hidden_c", name: "Intake", code: "hidden_c", status: "active", summary: {} },
      ];
      modules[0].transfers = [
        { from: "risk_main", to: "custom_probe_10", weight: 1, count: 0, recordType: "edge" },
        { from: "risk_main", to: "private_feeder", weight: 1, count: 9, recordType: "edge" },
      ];
      await page.addInitScript(makeMockScript({
        user: { uid: "u-approved", email: "approved@example.com", nickName: "已获批成员" },
        state: {
          dashboard: {
            ok: true, authenticated: true, authorized: true, requestStatus: "approved", isAdmin: false, redactedForViewer: true,
            stats: { totalModules: 6, totalTerms: 554, totalEdges: 5, totalEvents: 1 },
            timeline: [{ date: "2027-01-01", hitRate: null, crossTransfers: 0, activeQueries: 554, milestones: [{ type: "bootstrap_init", label: "冷启动" }] }],
            modules,
            crossLinks: [
              { from: "private_feeder", to: "risk_main", weight: 1, count: 9, conversionRate: 0, status: "active" },
              { from: "risk_main", to: "private_feeder", weight: 1, count: 9, conversionRate: 0, status: "active" },
              { from: "Intake", to: "custom_probe_10", weight: 1, count: 9, conversionRate: 0, status: "active" },
              { from: "custom_probe_10", to: "hidden_c", weight: 1, count: 9, conversionRate: 0, status: "active" },
              { from: "risk_main", to: "custom_probe_10", weight: 1, count: 0, conversionRate: 0, status: "baseline" },
            ],
            recentEvents: [],
          },
        },
      }));
      await page.goto(baseUrl + "/#intake", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".rsi-card");
      // Non-admin visiting #intake must NOT see Intake form or admin buttons
      assert.equal(await page.locator("#rsi-intake-form").count(), 0);
      assert.equal(await page.locator("[data-rsi-open-drawer]").count(), 0);
      assert.equal(await page.locator("[data-rsi-open-intake]").count(), 0);
      // Dynamic unknown module rendered automatically
      const cardNames = await page.locator(".rsi-card-name").allTextContents();
      assert.ok(cardNames.includes("未知新板块十号"), "Unknown dynamic module must render automatically");
      assert.deepEqual(cardNames, ["风险主库", "未知新板块十号"]);
      const assertNoRestrictedVisible = async () => {
        const visible = await page.locator("body").innerText();
        assert.equal(visible.split("Intake").length - 1, 0, "non-admin visible Intake count");
        assert.equal(visible.split("private_feeder").length - 1, 0, "non-admin visible private_feeder count");
        const markup = await page.locator("#rsi-main").innerHTML();
        assert.equal(/Intake|private_feeder/.test(markup), false, "non-admin RSI DOM must not contain restricted module traces");
      };
      await assertNoRestrictedVisible();
      const meta = (await page.locator(".rsi-meta").innerText()).replace(/\s+/g, " ");
      assert.match(meta, /已注册模块 2/);
      assert.match(meta, /跨板块连线 1/);
      await page.click('.rsi-card[data-rsi-mod="risk_main"]');
      await page.waitForSelector(".rsi-detail");
      await assertNoRestrictedVisible();
      // Mobile 390px: 2 rows of 4 nav items, zero horizontal overflow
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

    // 4. Admin: approval drawer + Intake alpha/field submission
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.addInitScript(makeMockScript({
        user: { uid: "2128331004815872000", email: "ergoo0707@gmail.com", nickName: "Enzo" },
        state: {
          dashboard: {
            ok: true, authenticated: true, authorized: true, requestStatus: "approved", isAdmin: true, redactedForViewer: false,
            stats: { totalModules: 1, totalTerms: 10, totalEdges: 0, totalEvents: 1 },
            timeline: [{ date: "2027-01-01", hitRate: 0.42, crossTransfers: 2, activeQueries: 10, milestones: [{ type: "feed_ingested", label: "新信源入库" }] }],
            modules: [
              { id: "risk_main", name: "风险主库", code: "risk_main", category: "catalog", status: "active", summary: { entryCount: 48, termCount: 10, edgeCount: 0 }, topTerms: [{ term: "测试词", kind: "search_term", weight: 1, frequency: 3 }], transfers: [], logs: [], weightChanges: [] },
              { id: "private_feeder", name: "Intake", code: "private_feeder", category: "feeder", status: "active", summary: { entryCount: 0, termCount: 0, edgeCount: 0 }, topTerms: [], transfers: [], logs: [], weightChanges: [] },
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
