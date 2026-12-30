"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const SHOTS = process.env.STORM_SPECIAL_SCREENSHOTS || "";

function fixture() {
  const high = [
    ["短道速滑", "女子 1500 米", ["微博", "抖音", "小红书", "X"]],
    ["花样滑冰", "男子单人滑", ["微博", "哔哩哔哩", "小红书"]],
    ["自由式滑雪", "女子空中技巧", ["抖音", "微博", "小红书"]],
    ["冰球", "男子冰球", ["哔哩哔哩", "微博", "X"]],
    ["单板滑雪", "男子坡面障碍技巧", ["抖音", "小红书", "X"]],
  ];
  const sports = ["短道速滑", "花样滑冰", "自由式滑雪", "冰球", "单板滑雪", "冰壶", "速度滑冰"];
  const roster = Array.from({ length: 24 }, (_, i) => {
    const h = high[i];
    return {
      campaignId: "changchun-2027",
      code: "CU-" + String(i + 1).padStart(2, "0"),
      order: i,
      name: "测试选手" + String(i + 1).padStart(2, "0"),
      sport: h ? h[0] : sports[i % sports.length],
      discipline: h ? h[1] : "测试分项",
      riskLevel: i < 5 ? "high" : i < 13 ? "medium" : "low",
      status: i === 0 ? "alerted" : i === 1 ? "watching" : "calm",
      triggers: "测试敏感内容 " + (i + 1) + "：关注比赛评论区讨论",
      responsePlan: "测试预案 " + (i + 1) + "：赛后巡查相关评论",
      progressNote: i === 1 ? "测试核查进展：已提高巡查频次" : "",
      platforms: h ? h[2] : ["微博", "抖音", "哔哩哔哩"].slice(0, 2 + (i % 2)),
      linkedEventId: i === 0 ? "WB-014" : "",
      linkedEventTitle: "",
      lastCheckedAt: "2027-01-12 14:30",
    };
  });
  return {
    ok: true,
    activeCampaignId: "changchun-2027",
    campaigns: [{
      campaignId: "changchun-2027",
      title: "2027 长春大冬会 · 涉运动员防网暴专项",
      periodText: "2027.01.10 – 01.30",
      gamesPeriodText: "01.15 – 01.25",
      active: true,
      order: 0,
      milestones: [
        { date: "2027-01-10", label: "启动", state: "done" },
        { date: "2027-01-15", label: "开赛", state: "pending" },
        { date: "2027-01-25", label: "闭幕", state: "pending" },
        { date: "2027-01-30", label: "收官", state: "pending" },
      ],
    }],
    roster,
  };
}

test("v2.11.0 public files contain no static athlete roster", () => {
  for (const file of ["index.html", "src/template.html", "src/storm-eye.json"]) {
    const text = read(file);
    const f = fixture();
    for (const token of [
      "CU-01", "测试选手01", "测试敏感内容", "过往国际赛判罚片段", "评分争议与选手间比较",
      "家长身份证号", ...f.roster.map((r) => r.name),
    ]) assert.equal(text.includes(token), false, file + " contains " + token);
    assert.equal(/"(?:riskLevel|triggers|responsePlan|linkedEventId)"\s*:/.test(text), false, file + " contains roster fields");
  }
  const html = read("src/template.html");
  const start = html.indexOf("// ===== 风暴眼专项保障 START =====");
  const end = html.indexOf("// ===== 风暴眼专项保障 END =====");
  assert.ok(start >= 0 && end > start);
  const moduleText = html.slice(start, end);
  assert.equal(/localStorage\s*\./.test(moduleText), false, "protected roster must stay in memory");
  assert.equal(/[陈林张周韩赵许沈杨刘孙吴郑王]某某/.test(moduleText), false);
  const storm = JSON.parse(read("src/storm-eye.json"));
  assert.equal("roster" in storm, false);
  assert.equal("campaigns" in storm, false);
});

async function loadPlaywright() {
  const candidates = [
    "playwright-core",
    "playwright",
    pathToFileURL("/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.mjs").href,
    pathToFileURL("/var/tmp/sand-playwright-runtime/097e896913a4f90170ef6d4e5d9aa6cd/node_modules/playwright-core/index.mjs").href,
  ];
  for (const c of candidates) {
    try {
      if (c.startsWith("file:")) {
        const { fileURLToPath } = require("node:url");
        if (!fs.existsSync(fileURLToPath(c))) continue;
      }
      return await import(c);
    } catch (err) {}
  }
  throw new Error("Playwright is required for storm-eye special browser tests");
}

test("v2.11.0 storm-eye special: authentication, rendering, filters and navigation", { timeout: 120000 }, async (t) => {
  const pw = await loadPlaywright();
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff" };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://localhost");
    let file = path.join(ROOT, decodeURIComponent(u.pathname));
    if (u.pathname === "/") file = path.join(ROOT, "index.html");
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    const executablePath = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
    browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });

    async function open(width) {
      const ctx = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 1200 }, deviceScaleFactor: 1 });
      await ctx.route(/^https?:/, (r) => r.request().url().startsWith(base) ? r.continue() : r.abort());
      const page = await ctx.newPage();
      page.setDefaultTimeout(7000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const txt = m.text();
        // External services are deliberately disconnected during local tests.
        if (/Failed to load resource/.test(txt) && (!m.location().url || !m.location().url.startsWith(base))) return;
        errors.push(txt + " " + (m.location().url || ""));
      });
      await page.goto(base + "/index.html#storm-eye");
      await page.waitForSelector(".cu-tabs");
      await page.evaluate((data) => {
        window.__mock = { data, calls: [], login: [], mode: "full" };
        const install = () => {
          cbApp = {
            async callFunction({ name, data: payload }) {
              const m = window.__mock;
              m.calls.push({ name, data: payload, uid: currentUser && currentUser.uid });
              if (payload.action === "stormEyeSpecialRoster") {
                if (m.mode === "pending") return await new Promise((resolve) => { m.resolve = resolve; });
                if (m.mode === "unauthorized") return { result: { ok: false, error: "UNAUTHORIZED" } };
                if (m.mode === "error") return { result: { ok: false, error: "SERVER_ERROR" } };
                if (m.mode === "empty") return { result: { ok: true, campaigns: [], activeCampaignId: "", roster: [] } };
                const result = structuredClone(m.data);
                if (payload.campaignId && payload.campaignId !== result.activeCampaignId) {
                  result.activeCampaignId = payload.campaignId;
                  result.roster = [];
                }
                return { result };
              }
              if (name === "experienceApi") return { result: { ok: true, posts: [], methods: [] } };
              return { result: { ok: true, items: [], links: {}, count: 0 } };
            },
            auth() {
              return {
                async signInWithOAuth(options) { window.__mock.login.push(options); return { data: {} }; },
                async signOut() {},
              };
            },
          };
        };
        window.__mock.install = install;
        install();
        const notice = document.getElementById("update-notice");
        if (notice) { notice.hidden = true; notice.style.display = "none"; }
      }, fixture());
      return { ctx, page, errors };
    }

    async function calls(page) {
      return page.evaluate(() => window.__mock.calls.filter((c) => c.data.action === "stormEyeSpecialRoster"));
    }
    async function login(page, uid = "team-1") {
      await page.evaluate(async (uid) => {
        window.__mock.install();
        await handleUser({ uid, displayName: "团队成员" });
      }, uid);
    }
    async function mode(page, value) {
      await page.evaluate((value) => { window.__mock.mode = value; }, value);
    }
    async function special(page) {
      await page.locator('.cu-tabs > [data-cu-view="special"]').click();
      await page.waitForSelector("main.cu-main");
    }
    async function daily(page) {
      await page.locator('.cu-tabs > [data-cu-view="daily"]').click();
      await page.waitForSelector("#se-results");
    }
    async function visibleIds(page) {
      return page.locator("#cu-special [data-cu-entry]").evaluateAll((els) =>
        els.filter((e) => e.getClientRects().length).map((e) => e.getAttribute("data-cu-entry")));
    }
    async function layout(page, label) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.__alignPlatformMarks && window.__alignPlatformMarks();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      const issues = await page.evaluate(() => {
        const out = [];
        const width = document.documentElement.clientWidth;
        const main = document.querySelector("main.cu-host");
        if (!main) return out.concat("missing main");
        if (document.documentElement.scrollWidth > width + 1) {
          // Existing shared header and daily content can extend beyond narrow viewports.
          // Allow only overflow originating in those existing areas.
          const offenders = [...document.body.querySelectorAll("*")].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && (r.right > width + 1 || r.left < -1) && !el.closest(".sr-only");
          });
          const existing = (el) => !!el.closest("#app > :not(main)") || !!el.closest("#se-filters-wrap, #se-results");
          const unexpected = offenders.filter((el) => !existing(el));
          if (!offenders.length || unexpected.length) {
            out.push("document overflow " + document.documentElement.scrollWidth + " > " + width + ": " +
              unexpected.slice(0, 5).map((el) => el.tagName + "." + String(el.className.baseVal ?? el.className)).join(","));
          }
        }
        for (const el of main.querySelectorAll(".cu-tabs, .cu-tabs *, #cu-special, #cu-special *")) {
          if (!el.getClientRects().length || el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
          if (el.closest(".sr-only") || el.classList.contains("sr-only")) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (r.left < -1 || r.right > width + 1) out.push("outside viewport: " + (el.className.baseVal ?? el.className) + " " + Math.round(r.left) + ".." + Math.round(r.right));
        }
        for (const row of main.querySelectorAll("[data-cu-entry], .cu-top, .cu-filter, .cu-gh")) {
          if (!row.getClientRects().length) continue;
          const children = [...row.children].filter((c) => c.getClientRects().length && getComputedStyle(c).display !== "none");
          for (const c of children) {
            if (c.scrollWidth > c.clientWidth + 2 && c.clientWidth > 0 && getComputedStyle(c).display !== "inline") {
              out.push("content overflow: " + c.className + " " + c.textContent.trim().slice(0, 80) + " " + c.scrollWidth + ">" + c.clientWidth);
            }
          }
          for (let i = 0; i < children.length; i++) for (let j = i + 1; j < children.length; j++) {
            const a = children[i].getBoundingClientRect(), b = children[j].getBoundingClientRect();
            const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (x > 1 && y > 1) out.push("overlap: " + row.className + " / " + children[i].className + " / " + children[j].className);
          }
        }
        return out;
      });
      assert.deepEqual(issues, [], label);
    }
    async function shot(page, name) {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: true });
    }

    for (const width of [1440, 390, 320]) {
      await t.test(width + "px guest, empty and populated states", async () => {
        const { ctx, page, errors } = await open(width);
        try {
          const actualCount = JSON.parse(read("src/storm-eye.json")).items.length;
          assert.equal(await page.locator(".cu-count").innerText(), String(actualCount));
          const dailyBefore = await page.evaluate(() => [...document.querySelectorAll("#se-filters-wrap,#se-results")].map((e) => e.innerHTML));
          await layout(page, "daily " + width);

          await special(page);
          assert.equal(await page.locator(".cu-gate").isVisible(), true);
          assert.equal((await calls(page)).length, 0);
          assert.equal(await page.locator("[data-cu-entry]").count(), 0);
          await page.evaluate(async () => { await cuLoad(); });
          assert.equal((await calls(page)).length, 0);
          await layout(page, "guest " + width);
          await shot(page, width + "-guest");

          await page.locator("[data-cu-login]").click();
          await page.waitForFunction(() => window.__mock.login.length === 1);
          assert.equal(await page.evaluate(() => window.__mock.login[0].provider), "google");

          // OAuth returns to the site root; login must restore the special view.
          await page.evaluate(() => { history.replaceState(null, "", location.pathname); render(); });
          await mode(page, "empty");
          await login(page);
          await page.waitForSelector("#cu-special .cu-statebox");
          assert.equal(await page.evaluate(() => location.hash), "#storm-eye/special");
          await page.getByText("专项清单待录入，审定后自动同步", { exact: true }).waitFor();
          assert.deepEqual((await calls(page))[0].data, { action: "stormEyeSpecialRoster" });
          assert.equal((await calls(page))[0].name, "steadySeedsApi");
          await layout(page, "empty " + width);
          await shot(page, width + "-empty");

          await mode(page, "full");
          await daily(page);
          await special(page);
          await page.waitForSelector('.cu-group[data-cu-group="high"]');
          assert.equal(await page.locator("[data-cu-entry]").count(), 24);
          assert.equal(await page.locator('.cu-group.high [data-cu-entry]').count(), 5);
          assert.equal(await page.locator('.cu-group.mid [data-cu-entry]').count(), 8);
          assert.equal(await page.locator('.cu-group.low [data-cu-entry]').count(), 11);
          assert.equal((await visibleIds(page)).length, 13);
          assert.equal(await page.locator(".cu-node").count(), 4);
          assert.match(await page.locator(".cu-title").innerText(), /2027 长春大冬会/);
          assert.match(await page.locator('[data-cu-stat="total"]').innerText(), /24/);
          assert.equal(await page.locator('[data-cu-stat="sign"]').innerText(), "1");
          assert.equal(await page.locator('[data-cu-stat="alert"]').innerText(), "1");
          assert.match(await page.locator(".cu-group.low .cu-summary").innerText(), /CU-14 至 CU-24/);
          await layout(page, "full " + width);
          await shot(page, width + "-full");

          await page.locator('[data-cu-toggle="low"]').click();
          assert.equal((await visibleIds(page)).length, 24);
          await layout(page, "expanded " + width);
          await shot(page, width + "-expanded");
          const platformCheck = await page.evaluate(() => {
            const entries = [...document.querySelectorAll("[data-cu-entry]")];
            const bad = [];
            let count = 0;
            for (const e of entries) {
              const d = window.__mock.data.roster.find((r) => r.code === e.getAttribute("data-cu-entry"));
              const marks = [...e.querySelectorAll(".cu-plats .plat")];
              if (marks.length !== d.platforms.length) bad.push(d.code + " count");
              marks.forEach((m, i) => {
                count++;
                if (!m.querySelector("svg") || m.textContent.trim() !== d.platforms[i]) bad.push(d.code + " mark");
              });
            }
            return { count, bad };
          });
          assert.deepEqual(platformCheck.bad, []);
          assert.ok(platformCheck.count >= 48);

          await page.locator('[data-cu-toggle="low"]').click();
          assert.equal((await visibleIds(page)).length, 13);
          for (const [level, count] of [["high", 5], ["mid", 8], ["low", 11]]) {
            await page.locator('[data-cu-level="' + level + '"]').click();
            assert.equal((await visibleIds(page)).length, count);
            assert.equal(await page.locator(".cu-group:not(." + level + ")").count(), 0);
          }
          await page.locator('[data-cu-level="all"]').click();
          await page.selectOption('[data-cu-filter="state"]', "sign");
          assert.deepEqual(await visibleIds(page), ["CU-02"]);
          await page.selectOption('[data-cu-filter="state"]', "active");
          assert.deepEqual(await visibleIds(page), ["CU-01", "CU-02"]);
          await page.selectOption('[data-cu-filter="state"]', "all");
          const f = fixture();
          const expected = f.roster.filter((r) => r.sport === "冰壶");
          await page.selectOption('[data-cu-filter="sport"]', "冰壶");
          assert.deepEqual(await visibleIds(page), expected.map((r) => r.code));
          await page.locator('[data-cu-level="low"]').click();
          await page.selectOption('[data-cu-filter="state"]', "calm");
          assert.deepEqual(await visibleIds(page), expected.filter((r) => r.riskLevel === "low").map((r) => r.code));
          await page.selectOption('[data-cu-filter="state"]', "alert");
          assert.equal((await visibleIds(page)).length, 0);
          assert.match(await page.locator("#cu-groups").innerText(), /没有符合筛选条件/);
          await page.selectOption('[data-cu-filter="state"]', "all");
          await page.selectOption('[data-cu-filter="sport"]', "all");
          await page.locator('[data-cu-level="all"]').click();

          await page.locator('[data-cu-event="WB-014"]').click();
          await page.waitForSelector("main.wb-detail");
          assert.equal(await page.evaluate(() => location.hash), "#storm-eye/WB-014");
          const event = JSON.parse(read("src/storm-eye.json")).items.find((x) => x.id === "WB-014");
          assert.equal(await page.locator(".dtitle").innerText(), event.title);
          assert.equal(await page.locator("a.se-back").innerText(), "返回专项");
          await page.locator("a.se-back").click();
          await page.waitForSelector("main.cu-main [data-cu-entry]");

          await daily(page);
          assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#se-filters-wrap,#se-results")].map((e) => e.innerHTML)), dailyBefore);

          await special(page);
          await page.waitForSelector("[data-cu-entry]");
          await page.evaluate(async () => { await logout(); });
          await page.waitForSelector(".cu-gate");
          assert.equal(await page.locator("[data-cu-entry]").count(), 0);
          assert.equal(await page.evaluate(() => cu.roster.length), 0);
          assert.equal((await page.locator("body").innerText()).includes("测试选手01"), false);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      });
    }

    await t.test("campaign switching, authorization failures, escaping and stale responses", async () => {
      const { ctx, page, errors } = await open(1440);
      try {
        await page.evaluate(() => {
          const m = window.__mock;
          m.data.campaigns.push({ campaignId: "second-event", title: "第二场赛事 · 专项保障", milestones: [] });
          m.data.roster[1].name = '<img src=x onerror="window.__xss=1">';
          m.data.roster[1].triggers = "关注抖音评论区";
          m.data.roster[2].linkedEventId = "javascript:alert(1)";
        });
        await special(page);
        await page.evaluate(async () => { await handleUser({ anonymous: true, uid: "anon" }); });
        assert.equal((await calls(page)).length, 0);
        await login(page);
        await page.waitForSelector("[data-cu-entry]");
        assert.equal(await page.locator("#cu-special img").count(), 0);
        assert.match(await page.locator('[data-cu-entry="CU-02"]').innerText(), /<img/);
        assert.equal(await page.locator('[data-cu-entry="CU-02"] .cu-value, [data-cu-entry="CU-02"] .cu-val .plat-inline').count(), 1);
        assert.equal(await page.locator('[data-cu-entry="CU-03"] [data-cu-event]').count(), 0);

        await page.locator("#cu-more").click();
        assert.equal(await page.locator("#cu-menu").isVisible(), true);
        assert.equal(await page.locator("#cu-menu button").count(), 2);
        await page.locator('[data-cu-campaign="second-event"]').click();
        await page.getByText("专项清单待录入，审定后自动同步").waitFor();
        assert.deepEqual((await calls(page)).at(-1).data, { action: "stormEyeSpecialRoster", campaignId: "second-event" });
        await page.locator("#cu-more").click();
        await page.locator('[data-cu-campaign="changchun-2027"]').click();
        await page.waitForSelector("[data-cu-entry]");

        await daily(page);
        await mode(page, "error");
        await page.evaluate(() => { cu.phase = "idle"; });
        await special(page);
        await page.locator("[data-cu-retry]").waitFor();
        await mode(page, "unauthorized");
        await page.locator("[data-cu-retry]").click();
        await page.waitForSelector(".cu-gate");
        assert.equal(await page.locator("[data-cu-entry]").count(), 0);

        await page.evaluate(async () => { await logout(); });
        await mode(page, "pending");
        await login(page, "team-2");
        await page.waitForFunction(() => typeof window.__mock.resolve === "function");
        await page.evaluate(async () => {
          await logout();
          window.__mock.resolve({ result: window.__mock.data });
        });
        await page.waitForTimeout(50);
        assert.equal(await page.locator("[data-cu-entry]").count(), 0);
        assert.equal(await page.evaluate(() => cu.roster.length), 0);
        assert.equal(await page.locator(".cu-gate").isVisible(), true);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    });
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
