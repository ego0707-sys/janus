"use strict";

// v2.13.0【插红旗】（新就业群体动态监测）受控权限、图谱渲染、三车两员硬限定与零泄露回归测试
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

function syntheticGraphFixture() {
  const now = Date.now();
  return {
    ok: true,
    events: [
      {
        id: "NJ-901",
        order: 2,
        title: "测试货车司机跨省干线停运串联苗头",
        riskLevel: "高危",
        riskTarget: "行动煽动",
        group: "货车司机",
        cities: ["测试市甲"],
        platforms: ["抖音", "小红书"],
        slogans: ["测试停运暗语"],
        firstSeenAt: "2026-12-31 10:00",
        firstSeenAtMs: now - 3 * 3600 * 1000,
        brief: [
          { label: "事件概要", text: "测试事件概要内容。" },
          { label: "研判建议", text: "建议持续关注跨平台扩散。" }
        ],
        timeline: [
          { time: "12-31 10:00", platform: "抖音", stage: "首发串联", detail: "测试首发时间线。" },
          { time: "12-31 11:20", platform: "小红书", stage: "跨平台扩散", detail: "测试搬运扩散。" }
        ],
        screenshots: [],
        sourceLinks: [
          { platform: "抖音", accountName: "测试账号甲", kind: "首发帖", url: "https://example.com/nj/901" }
        ]
      },
      {
        id: "NJ-902",
        order: 1,
        title: "测试快递员片区停派涉政影射讨论",
        riskLevel: "预警",
        riskTarget: "涉政有害",
        group: "快递员",
        cities: ["测试市乙"],
        platforms: ["快手", "X"],
        slogans: ["测试涉政话术"],
        firstSeenAt: "2026-12-20 09:00",
        firstSeenAtMs: now - 11 * 24 * 3600 * 1000,
        brief: [{ label: "事件概要", text: "测试快递员事件概要。" }],
        timeline: [{ time: "12-20 09:00", platform: "X", stage: "境外放大", detail: "测试境外搬运。" }],
        screenshots: [],
        sourceLinks: [{ platform: "X", accountName: "测试账号乙", kind: "搬运帖", url: "https://example.com/nj/902" }]
      },
      {
        id: "NJ-999",
        order: 0,
        title: "越界群体测试记录不应展示",
        riskLevel: "高危",
        riskTarget: "行动煽动",
        group: "网络主播",
        cities: ["越界市"],
        platforms: ["抖音"],
        slogans: ["越界话术"],
        firstSeenAt: "2026-12-31 12:00",
        firstSeenAtMs: now - 1000,
        brief: [],
        timeline: [],
        screenshots: [],
        sourceLinks: []
      }
    ],
    accounts: [
      {
        id: "NJA-901",
        name: "测试跨事件账号",
        platform: "小红书",
        role: "跨平台搬运",
        activePlatforms: ["小红书", "快手"],
        isKey: true,
        summary: "测试账号同时关联两起事件。",
        linkedEvents: [
          { eventId: "NJ-901", relation: "跨平台搬运", cross: true },
          { eventId: "NJ-902", relation: "转发引用", cross: true }
        ],
        linkedSlogans: [{ text: "测试停运暗语", relation: "高频引用", cross: false }]
      }
    ],
    graph: {
      nodes: [
        { id: "NJ-901", type: "event", level: "高危", target: "行动煽动", group: "货车司机", title: "测试货车司机跨省干线停运串联苗头" },
        { id: "NJ-902", type: "event", level: "预警", target: "涉政有害", group: "快递员", title: "测试快递员片区停派涉政影射讨论" },
        { id: "NJ-999", type: "event", level: "高危", target: "行动煽动", group: "网络主播", title: "越界群体测试记录不应展示" },
        { id: "NJA-901", type: "account", name: "测试跨事件账号", platform: "小红书", role: "跨平台搬运", isKey: true },
        { id: "G1", type: "group", name: "货车司机" },
        { id: "G5", type: "group", name: "快递员" },
        { id: "G_BAD", type: "group", name: "网络主播" },
        { id: "C1", type: "city", name: "测试市甲" },
        { id: "C2", type: "city", name: "测试市乙" },
        { id: "P1", type: "plat", name: "抖音" },
        { id: "P2", type: "plat", name: "小红书" },
        { id: "P3", type: "plat", name: "快手" },
        { id: "P4", type: "plat", name: "X" },
        { id: "S1", type: "slogan", text: "测试停运暗语" },
        { id: "S2", type: "slogan", text: "测试涉政话术" }
      ],
      edges: [
        { a: "NJA-901", b: "NJ-901", label: "跨平台搬运", cross: true },
        { a: "NJA-901", b: "NJ-902", label: "转发引用", cross: true },
        { a: "G1", b: "NJ-901", label: "涉及群体", cross: false },
        { a: "G5", b: "NJ-902", label: "涉及群体", cross: false },
        { a: "G_BAD", b: "NJ-999", label: "涉及群体", cross: false },
        { a: "C1", b: "NJ-901", label: "涉及区域", cross: false },
        { a: "C2", b: "NJ-902", label: "涉及区域", cross: false },
        { a: "NJ-901", b: "P1", label: "首发平台", cross: false },
        { a: "NJ-901", b: "P2", label: "扩散平台", cross: false },
        { a: "NJ-902", b: "P3", label: "传播平台", cross: false },
        { a: "NJ-902", b: "P4", label: "境外平台", cross: false },
        { a: "S1", b: "NJ-901", label: "高频暗语", cross: false },
        { a: "S2", b: "NJ-902", label: "高频暗语", cross: false }
      ]
    },
    meta: { eventCount: 2, accountCount: 1 }
  };
}

test("v2.13.0 static template and built index have version 2.13.0 and zero leaked NJ data or preview badges", () => {
  assert.equal(read("VERSION").trim(), "2.13.0");
  for (const rel of ["src/template.html", "index.html"]) {
    const html = read(rel);
    assert.match(html, /action:\s*"newEmploymentGraph"/, rel + ": invokes newEmploymentGraph");
    assert.ok(html.includes('const NJ_GROUPS = ["货车司机", "网约车司机", "出租车司机", "外卖配送员", "快递员"];'), rel + ": strict 5 groups");
    assert.ok(/<a href="#storm-eye" data-nav-storm-eye[^>]*>风暴眼<\/a>\s*<a href="#new-employment" data-nav-new-employment[^>]*>插红旗<\/a>/.test(html), rel + ": static public navigation");
    assert.doesNotMatch(html, /NJ-00\d/, rel + ": no hardcoded NJ-00x event ids");
    assert.doesNotMatch(html, /NJA-00\d/, rel + ": no hardcoded NJA-00x account ids");
    assert.doesNotMatch(html, /示例数据\s*·\s*方案预览/, rel + ": no preview badge");
    assert.doesNotMatch(html, /仅登录后可见\s*·\s*实时同步/, rel + ": no draft copy");
  }
});

test("v2.13.0 browser E2E: guest gating, logged-in graph/filters/copy/三车两员 scope, empty state, and logout cleanup", async (t) => {
  const pw = loadPlaywright();
  const exe = chromePath();
  if (!pw || !exe) { t.skip("playwright/chrome unavailable"); return; }

  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: exe, headless: true, args: ["--no-sandbox"] });
  try {
    const makeMock = (mode, payload) => `
      window.__CALLS = [];
      window.__COPIED = "";
      try {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (txt) => { window.__COPIED = String(txt || ""); } }
        });
      } catch {}
      window.cloudbase = {
        init() {
          return {
            auth() {
              let signedIn = ${JSON.stringify(mode)} === "team" || sessionStorage.getItem("__test_signed_in") === "1";
              return {
                async getSession() {
                  return signedIn
                    ? { data: { session: { user: { uid: "u-team", name: "研判员", email: "t@example.com" } } } }
                    : { data: { session: null } };
                },
                async getUserInfo() {
                  return signedIn ? { user: { uid: "u-team", name: "研判员", email: "t@example.com" } } : null;
                },
                async signOut() { signedIn = false; },
                async signInWithOAuth(options) {
                  window.__OAUTH = window.__OAUTH || [];
                  window.__OAUTH.push(options);
                  return { data: {}, error: null };
                }
              };
            },
            async callFunction({ name, data }) {
              window.__CALLS.push({ name, data });
              if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") {
                return { result: ${JSON.stringify(payload)} };
              }
              return { result: { ok: true, count: 0, updatedAtMs: 0 } };
            }
          };
        }
      };
    `;

    // 1. Guest navigation is public; page content requires login on desktop and mobile.
    for (const width of [1440, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on("pageerror", (e) => errs.push(String(e)));
      await page.route("**/cloudbase-js-sdk/**", (r) => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
      await page.addInitScript(makeMock("guest", syntheticGraphFixture()));
      await page.goto(url + "/", { waitUntil: "networkidle" });

      const assertNav = async (active) => {
        const nav = page.locator(".site-nav > a[data-nav-new-employment]");
        assert.equal(await nav.count(), 1);
        assert.equal(await nav.isVisible(), true);
        const info = await page.evaluate(() => {
          const a = document.querySelector(".site-nav > a[data-nav-new-employment]");
          return {
            items: Array.from(document.querySelectorAll(".site-nav > a")).map((el) => el.textContent.trim()),
            previousIsStorm: !!a.previousElementSibling && a.previousElementSibling.hasAttribute("data-nav-storm-eye"),
            html: a.innerHTML,
            active: a.className
          };
        });
        assert.deepEqual(info.items, ["线索目录", "经验分享", "线索扩线", "专题监测", "仿冒专区", "风暴眼", "插红旗"]);
        assert.equal(info.previousIsStorm, true);
        assert.equal(info.html, "插红旗");
        assert.equal(info.active, active ? "is-on" : "");
      };
      const inspect = () => page.evaluate(() => ({
        hash: location.hash,
        gate: !!document.querySelector("#nj-page .sg-gate"),
        gateText: document.querySelector("#nj-page .sg-gate")?.textContent || "",
        loginText: document.querySelector("#nj-page [data-nj-login]")?.textContent.trim() || "",
        graph: !!document.querySelector("#nj-nodes, #nj-drawer, .nj-filters"),
        njCalls: window.__CALLS.filter((c) => c.data && c.data.action === "newEmploymentGraph").length,
        dom: document.documentElement.outerHTML,
        stored: JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])
      }));
      const assertGate = async (hash) => {
        await assertNav(true);
        const st = await inspect();
        assert.equal(st.hash, hash);
        assert.equal(st.gate, true);
        assert.match(st.gateText, /此栏目仅对已登录团队成员开放/);
        assert.equal(st.loginText, "使用 Google 登录");
        assert.equal(st.graph, false);
        assert.equal(st.njCalls, 0);
        for (const secret of ["NJ-901", "NJ-902", "NJA-901", "测试货车司机跨省干线停运串联苗头", "测试跨事件账号", "测试停运暗语"]) {
          assert.ok(!st.dom.includes(secret), "no leaked data: " + secret);
          assert.ok(!st.stored.includes(secret), "no stored data: " + secret);
        }
      };

      await assertNav(false);
      await page.click(".site-nav > a[data-nav-new-employment]");
      await page.waitForSelector("#nj-page .sg-gate");
      await page.waitForTimeout(250);
      await assertGate("#new-employment");

      await page.goto(url + "/#new-employment/NJ-901", { waitUntil: "networkidle" });
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForSelector("#nj-page .sg-gate");
      await page.waitForTimeout(250);
      await assertGate("#new-employment/NJ-901");

      await page.goto(url + "/?module=steady_good", { waitUntil: "networkidle" });
      await page.evaluate(() => { location.hash = ""; });
      await page.waitForSelector("#steady-panel .sg-gate");
      const steadyClasses = await page.evaluate(() => {
        const g = document.querySelector("#steady-panel .sg-gate");
        return {
          classes: Array.from(g.querySelectorAll("[class]")).map((e) => e.getAttribute("class")).filter((c) => c && c.startsWith("sg-gate")),
          font: getComputedStyle(g.querySelector(".sg-gate-title")).fontSize
        };
      });

      await page.click(".site-nav > a[data-nav-new-employment]");
      await page.waitForSelector("#nj-page .sg-gate");
      await assertGate("#new-employment");
      const njClasses = await page.evaluate(() => {
        const g = document.querySelector("#nj-page .sg-gate");
        return {
          classes: Array.from(g.querySelectorAll("[class]")).map((e) => e.getAttribute("class")).filter((c) => c && c.startsWith("sg-gate")),
          font: getComputedStyle(g.querySelector(".sg-gate-title")).fontSize
        };
      });
      assert.deepEqual(njClasses, steadyClasses);

      await page.click("#nj-page [data-nj-login]");
      await page.waitForTimeout(150);
      const oauth = await page.evaluate(() => ({
        calls: window.__OAUTH || [],
        saved: sessionStorage.getItem("janus_post_login_new_employment")
      }));
      assert.equal(oauth.calls.length, 1);
      assert.equal(oauth.calls[0].provider, "google");
      assert.equal(oauth.saved, "#new-employment");

      // Simulate returning from OAuth to the site root.
      await page.evaluate(() => sessionStorage.setItem("__test_signed_in", "1"));
      await page.goto("about:blank");
      await page.goto(url + "/", { waitUntil: "networkidle" });
      await page.waitForSelector("#nj-nodes .nj-node");
      const logged = await inspect();
      assert.equal(logged.hash, "#new-employment");
      assert.equal(logged.gate, false);
      assert.equal(logged.njCalls, 1);
      assert.ok(await page.locator('#nj-nodes .nj-node[data-id="NJ-901"]').count());
      assert.match(await page.textContent("#nj-drawer"), /NJ-901/);
      await assertNav(true);
      assert.deepEqual(errs, []);
      await ctx.close();
    }

    // 2. Logged-in team user: graph rendering, strict 三车两员 filtering, copy brief, account focus, logout
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on("pageerror", (e) => errs.push(String(e)));
      await page.route("**/cloudbase-js-sdk/**", (r) => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
      await page.addInitScript(makeMock("team", syntheticGraphFixture()));
      await page.goto(url + "/#new-employment", { waitUntil: "networkidle" });
      await page.waitForTimeout(600);

      const st = await page.evaluate(() => {
        const nav = document.querySelector(".site-nav > a[data-nav-new-employment]");
        const navItems = Array.from(document.querySelectorAll(".site-nav > a")).map((a) => a.textContent.trim());
        const previous = nav && nav.previousElementSibling;
        const navExtra = !!(nav && nav.querySelector("svg")) || !!document.querySelector(".nj-nav-entry, .nj-nav-mobile, .nj-lock");
        const groupOpts = Array.from(document.querySelectorAll('[data-nj-select="group"] option')).map((o) => o.value);
        const nodeIds = Array.from(document.querySelectorAll("#nj-nodes .nj-node")).map((el) => el.getAttribute("data-id"));
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return { navText: nav ? nav.textContent.trim() : "", groupOpts, nodeIds, overflow, navItems,
          previousIsStorm: !!previous && previous.hasAttribute("data-nav-storm-eye"),
          navClass: nav ? nav.className : null, navHtml: nav ? nav.innerHTML : null, navExtra };
      });
      assert.deepEqual(errs, []);
      assert.equal(st.navText, "插红旗");
      assert.deepEqual(st.navItems, ["线索目录", "经验分享", "线索扩线", "专题监测", "仿冒专区", "风暴眼", "插红旗"]);
      assert.equal(st.previousIsStorm, true);
      assert.equal(st.navClass, "is-on");
      assert.equal(st.navHtml, "插红旗");
      assert.equal(st.navExtra, false);
      assert.deepEqual(st.groupOpts, ["全部", "货车司机", "网约车司机", "出租车司机", "外卖配送员", "快递员"]);
      assert.ok(st.nodeIds.includes("NJ-901") && st.nodeIds.includes("NJ-902") && st.nodeIds.includes("NJA-901"));
      assert.ok(!st.nodeIds.includes("NJ-999") && !st.nodeIds.includes("G_BAD"), "out-of-scope group 网络主播 rejected");
      assert.equal(st.overflow, 0);

      // Copy event report brief
      await page.click("[data-nj-copy]");
      await page.waitForTimeout(150);
      const copied = await page.evaluate(() => window.__COPIED);
      assert.match(copied, /【NJ-901｜高危｜行动煽动】/);
      assert.match(copied, /涉及群体：货车司机/);

      // Click cross-event account node
      await page.click('#nj-nodes .nj-node[data-id="NJA-901"]');
      await page.waitForTimeout(150);
      const accDrawer = await page.textContent("#nj-drawer");
      assert.match(accDrawer, /测试跨事件账号/);
      assert.match(accDrawer, /跨事件关联记录/);

      // Filter by group 快递员
      await page.selectOption('[data-nj-select="group"]', "快递员");
      await page.waitForTimeout(250);
      const filteredIds = await page.evaluate(() => Array.from(document.querySelectorAll("#nj-nodes .nj-node")).map((el) => el.getAttribute("data-id")));
      assert.ok(filteredIds.includes("NJ-902"));
      assert.ok(!filteredIds.includes("NJ-901"));

      // Logout clears controlled data but keeps the public navigation and login gate.
      await page.click(".logout-link");
      await page.waitForTimeout(300);
      const afterLogout = await page.evaluate(() => ({
        hash: location.hash,
        hasNav: !!document.querySelector(".site-nav > a[data-nav-new-employment]"),
        hasGate: !!document.querySelector("#nj-page .sg-gate [data-nj-login]"),
        hasGraph: !!document.querySelector("#nj-nodes, #nj-drawer"),
        dom: document.documentElement.outerHTML,
        njCalls: window.__CALLS.filter((c) => c.data && c.data.action === "newEmploymentGraph").length
      }));
      assert.equal(afterLogout.hash, "#new-employment");
      assert.equal(afterLogout.hasNav, true);
      assert.equal(afterLogout.hasGate, true);
      assert.equal(afterLogout.hasGraph, false);
      assert.equal(afterLogout.njCalls, 1);
      for (const secret of ["NJ-901", "NJ-902", "NJA-901", "测试跨事件账号", "测试货车司机跨省干线停运串联苗头"]) {
        assert.ok(!afterLogout.dom.includes(secret), "logout removed " + secret);
      }
      await ctx.close();
    }

    // 3. Empty collection renders cleanly with 5 groups available
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on("pageerror", (e) => errs.push(String(e)));
      await page.route("**/cloudbase-js-sdk/**", (r) => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
      await page.addInitScript(makeMock("team", { ok: true, events: [], accounts: [], graph: { nodes: [], edges: [] }, meta: { eventCount: 0, accountCount: 0 } }));
      await page.goto(url + "/#new-employment", { waitUntil: "networkidle" });
      await page.waitForTimeout(450);
      const emptySt = await page.evaluate(() => ({
        text: document.querySelector(".nj-empty-t")?.textContent?.trim() || "",
        groupOpts: Array.from(document.querySelectorAll('[data-nj-select="group"] option')).map((o) => o.value)
      }));
      assert.deepEqual(errs, []);
      assert.equal(emptySt.text, "当前暂无插红旗监测线索");
      assert.equal(emptySt.groupOpts.length, 6);
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});

test("v2.13.0 browser: keyword search, event navigation, mobile focus, and consistent navigation", async (t) => {
  const pw = loadPlaywright();
  const exe = chromePath();
  if (!pw || !exe) { t.skip("playwright/chrome unavailable"); return; }
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: exe, headless: true, args: ["--no-sandbox"] });
  try {
    const makeMock = (mode, payload) => `
      window.__CALLS = [];
      window.__COPIED = "";
      try {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (txt) => { window.__COPIED = String(txt || ""); } }
        });
      } catch {}
      window.cloudbase = {
        init() {
          return {
            auth() {
              let signedIn = ${JSON.stringify(mode)} === "team" || sessionStorage.getItem("__test_signed_in") === "1";
              return {
                async getSession() {
                  return signedIn
                    ? { data: { session: { user: { uid: "u-team", name: "研判员", email: "t@example.com" } } } }
                    : { data: { session: null } };
                },
                async getUserInfo() {
                  return signedIn ? { user: { uid: "u-team", name: "研判员", email: "t@example.com" } } : null;
                },
                async signOut() { signedIn = false; },
                async signInWithOAuth(options) {
                  window.__OAUTH = window.__OAUTH || [];
                  window.__OAUTH.push(options);
                  return { data: {}, error: null };
                }
              };
            },
            async callFunction({ name, data }) {
              window.__CALLS.push({ name, data });
              if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") {
                return { result: ${JSON.stringify(payload)} };
              }
              return { result: { ok: true, count: 0, updatedAtMs: 0 } };
            }
          };
        }
      };
    `;


    const open = async (width, mode = "team") => {
      const ctx = await browser.newContext({ viewport: { width, height: width <= 800 ? 844 : 900 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on("pageerror", e => errs.push(String(e)));
      await page.route("**/cloudbase-js-sdk/**", r => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
      await page.addInitScript(makeMock(mode, syntheticGraphFixture()));
      await page.goto(url + "/#new-employment", { waitUntil: "networkidle" });
      if (mode === "team") await page.waitForSelector("#nj-nodes .nj-node");
      else await page.waitForSelector("#nj-page .sg-gate");
      await page.evaluate(() => document.fonts.ready);
      return { ctx, page, errs };
    };
    const state = page => page.evaluate(() => {
      const c = document.getElementById("nj-canvas")?.getBoundingClientRect();
      const nodes = Array.from(document.querySelectorAll("#nj-nodes .nj-node"));
      const inside = el => {
        const r = el.getBoundingClientRect();
        return r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
      };
      return {
        transform: document.getElementById("nj-stage")?.style.transform,
        selected: document.querySelector("#nj-nodes .nj-node.is-sel")?.getAttribute("data-id"),
        drawer: document.querySelector("#nj-drawer .nj-d-id")?.textContent,
        count: document.querySelector(".nj-d-count")?.textContent,
        hits: nodes.filter(n => n.classList.contains("search-hit")).map(n => n.getAttribute("data-id")),
        visible: nodes.filter(n => !n.classList.contains("hid")).map(n => n.getAttribute("data-id")),
        hitsInside: nodes.filter(n => n.classList.contains("search-hit")).every(inside)
      };
    });

    for (const width of [1440, 390]) {
      const { ctx, page, errs } = await open(width);
      const initial = await state(page);
      if (width === 390) {
        assert.equal(initial.selected, "NJ-901");
        assert.deepEqual(initial.visible.slice().sort(), ["C1", "G1", "NJ-901", "NJA-901", "P1", "P2", "S1"].sort());
        assert.equal((await page.textContent('[data-nj-tool="fit"]')).trim(), "全图");
        const mobile = await page.evaluate(() => {
          const c = document.getElementById("nj-canvas").getBoundingClientRect();
          return Array.from(document.querySelectorAll("#nj-nodes .nj-node:not(.hid)")).every(n => {
            const r = n.getBoundingClientRect();
            return r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom;
          });
        });
        assert.equal(mobile, true);
        await page.click('[data-nj-tool="fit"]');
        const full = await state(page);
        assert.equal(full.visible.length, 13);
        assert.notEqual(full.transform, initial.transform);
        await page.click('[data-nj-tool="fit"]');
        assert.deepEqual((await state(page)).transform, initial.transform);
      }

      for (const [query, expected] of [
        ["nj-902", "NJ-902"],
        ["停运串联", "NJ-901"],
        ["测试跨事件账号", "NJA-901"],
        ["测试市乙", "C2"],
        ["测试涉政话术", "S2"]
      ]) {
        await page.fill("[data-nj-search]", query);
        await page.waitForTimeout(30);
        const st = await state(page);
        assert.deepEqual(st.hits, [expected], query);
        assert.equal(st.hitsInside, true, query + " is within graph viewport");
        assert.equal(await page.locator("[data-nj-search]").evaluate(el => document.activeElement === el), true);
      }

      await page.click("[data-nj-search-clear]");
      const cleared = await state(page);
      assert.deepEqual(cleared.hits, []);
      assert.equal(cleared.transform, initial.transform);
      assert.deepEqual(cleared.visible, initial.visible);

      await page.fill("[data-nj-search]", "不存在的搜索词");
      assert.equal(await page.locator("#nj-search-empty").isVisible(), true);
      await page.press("[data-nj-search]", "Escape");
      assert.equal(await page.inputValue("[data-nj-search]"), "");

      assert.equal(await page.locator('[data-nj-step="-1"]').isDisabled(), true);
      assert.equal((await state(page)).count, "1/2");
      await page.click('[data-nj-step="1"]');
      const next = await state(page);
      assert.equal(next.selected, "NJ-902");
      assert.equal(next.drawer, "NJ-902");
      assert.equal(next.count, "2/2");
      assert.equal(await page.locator('[data-nj-step="1"]').isDisabled(), true);
      await page.click('[data-nj-step="-1"]');
      assert.equal((await state(page)).selected, "NJ-901");

      const alignment = await page.evaluate(() => {
        const head = document.querySelector(".nj-d-head");
        const id = head.querySelector(".nj-d-id").getBoundingClientRect();
        const nav = head.querySelector(".nj-d-nav").getBoundingClientRect();
        const filters = document.querySelector(".nj-filters");
        const overflow = Array.from(filters.querySelectorAll(".nj-f")).filter(el => el.scrollWidth > el.clientWidth + 1).length;
        return { delta: Math.abs((id.top + id.bottom) / 2 - (nav.top + nav.bottom) / 2), right: nav.right <= head.getBoundingClientRect().right + 1, overflow };
      });
      assert.ok(alignment.delta <= 4, JSON.stringify(alignment));
      assert.equal(alignment.right, true);
      assert.equal(alignment.overflow, 0);

      await page.fill("[data-nj-search]", "测试跨事件账号");
      await page.locator(".logout-link").evaluate(el => el.click());
      await page.waitForSelector("#nj-page .sg-gate");
      assert.equal(await page.locator("[data-nj-search]").count(), 0);
      assert.equal((await page.content()).includes("测试跨事件账号"), false);
      assert.deepEqual(errs, []);
      await ctx.close();
    }

    for (const width of [1440, 1024, 900, 801, 390]) {
      const { ctx, page, errs } = await open(width, width === 390 ? "guest" : "team");
      await page.evaluate(() => { location.hash = ""; });
      await page.waitForTimeout(150);
      const detail = await page.evaluate(() => {
        const row = document.querySelector("#app .row[data-open]");
        return row ? "#" + encodeURIComponent(row.getAttribute("data-open")) : null;
      });
      assert.ok(detail, "homepage contains a detail link");
      const routes = ["", detail, "#share", "#topics", "#impersonation", "#storm-eye", "#expand", "#new-employment", ""];
      let baseline = null;
      for (const route of routes) {
        await page.evaluate(h => { location.hash = h; }, route);
        await page.waitForTimeout(180);
        const m = await page.evaluate(() => {
          const top = document.querySelector(".site-top-a");
          const nav = top && top.querySelector(".site-nav");
          if (!nav) return null;
          window.scrollTo({ top: 0, left: 0, behavior: "instant" });
          const tr = top.getBoundingClientRect();
          const nr = nav.getBoundingClientRect();
          return {
            hash: location.hash,
            title: document.title,
            header: [top.querySelector(".main-bar").getBoundingClientRect().height, top.getBoundingClientRect().height].map(Math.round),
            nav: [nr.x, nr.y - tr.y, nr.width, nr.height].map(Math.round),
            gap: getComputedStyle(nav).gap,
            scrolls: nav.scrollWidth > nav.clientWidth + 1,
            items: Array.from(nav.querySelectorAll("a")).map(a => {
              const r = a.getBoundingClientRect(), cs = getComputedStyle(a);
              const range = document.createRange();
              range.selectNodeContents(a);
              const lines = Array.from(range.getClientRects()).filter(x => x.width > 0).length;
              return {
                text: a.textContent.trim(),
                rect: [r.x, r.width, r.height].map(v => Math.round(v * 10) / 10),
                font: [cs.fontFamily, cs.fontSize, cs.lineHeight, cs.letterSpacing, cs.padding],
                whiteSpace: cs.whiteSpace,
                lines
              };
            })
          };
        });
        assert.ok(m, "navigation exists: " + route);
        assert.deepEqual(m.items.map(i => i.text), ["线索目录", "经验分享", "线索扩线", "专题监测", "仿冒专区", "风暴眼", "插红旗"]);
        assert.equal(m.scrolls, false, width + " " + route + " navigation overflow");
        for (const item of m.items) {
          assert.equal(item.whiteSpace, "nowrap");
          assert.ok(item.lines <= 1, width + " " + route + " wrapped " + item.text);
        }
        if (route === detail) assert.ok(m.title && m.title !== "红孩子", "detail page rendered");
        const comparable = { header: m.header, nav: m.nav, gap: m.gap, items: m.items };
        if (!baseline) baseline = comparable;
        else assert.deepEqual(comparable, baseline, width + " navigation consistency: " + route);
      }
      assert.deepEqual(errs, []);
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});
