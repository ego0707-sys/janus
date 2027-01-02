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

function eventFixture() {
  return [
    {
      campaignId: "changchun-2027", eventId: "CU-01", order: 1, stage: "围攻起势",
      title: "测试专项事件一", athleteName: "测试选手01", athleteSport: "短道速滑",
      summary: "测试事件简述：评论区出现集中辱骂。",
      platforms: ["微博", "抖音", "小红书"], updatedAt: "2027-01-16 20:30",
      alertBrief: "测试预警简报一\n第二行内容",
      timeline: [{ time: "2027-01-16 19:10", platform: "微博", detail: "测试时间线内容一",
        links: [{ platform: "微博", label: "微博原帖", url: "https://weibo.com/test/1" }] }],
      samples: []
    },
    {
      campaignId: "changchun-2027", eventId: "CU-02", order: 2, stage: "已开盒",
      title: "测试专项事件二", athleteName: "测试选手23", athleteSport: "冰壶",
      summary: "测试事件简述二", platforms: ["抖音"], updatedAt: "2027-01-16 21:30",
      alertBrief: "测试预警简报二",
      timeline: [{ time: "2027-01-16 21:00", platform: "抖音", detail: "测试时间线内容二", links: [] }],
      samples: [{ platform: "抖音", detail: "测试脱敏样本", url: "https://www.douyin.com/test/2" }]
    }
  ];
}

function fixture() {
  const sports = ["短道速滑", "花样滑冰", "自由式滑雪", "冰球", "单板滑雪", "冰壶", "速度滑冰"];
  const roster = Array.from({ length: 24 }, (_, i) => ({
    campaignId: "changchun-2027",
    code: "ENTRY-" + String(i + 1).padStart(2, "0"),
    order: i,
    name: "测试选手" + String(i + 1).padStart(2, "0"),
    gender: i % 2 === 0 ? "女" : "男",
    sport: i === 22 ? "冰壶" : sports[i % sports.length],
    discipline: i % 3 === 0 ? "男子" : i % 3 === 1 ? "女子团体" : "测试分项",
    tier: i < 9 ? "focus" : "other",
    basis: "测试关注依据 " + (i + 1),
    evidenceLinks: [],
    status: "normal",
    watchNote: null,
    linkedEventId: "",
    lastCheckedAt: "2027-01-12 14:30",
  }));
  roster[2].evidenceLinks = [
    { site: "凤凰网", label: "测试证据报道一", url: "https://example.com/news/1" },
    { site: "腾讯新闻", label: "测试证据报道二", url: "https://example.com/news/2" },
  ];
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
        { date: "01.10", label: "启动", state: "upcoming" },
        { date: "01.15", label: "开赛", state: "upcoming" },
        { date: "01.25", label: "闭幕", state: "upcoming" },
        { date: "01.30", label: "收官", state: "upcoming" },
      ],
    }],
    events: [],
    roster,
  };
}

test("v2.11.1 public files contain no static athlete roster or special events", () => {
  // Store fingerprints so regression checks do not publish protected roster text.
  const crypto = require("node:crypto");
  const protectedFingerprints = new Set(["9f42e37d8a3117595d23", "24351df8e13e040cdc48", "f75e29c9b98870c68388", "239fddac557bb7a711be", "d55837e2fac8fc893a7b", "a56eed60f07e7216fd8d", "acfb2c6aa1c631f85351", "a82988aeaf693d45e41c", "336e5c5b162d54dec06b", "b71b26bb2c02e140f47e", "bef44f3814f40a518161", "268b4717ac8333947d97", "d99467ec9a2bc87b03ef", "e3d7f95a425e576a50fa", "5c8bf8e89a81d2dd319d", "3a9b881037ee6a5982e4", "87611feb52c4b24e510e", "3f0f95da7a3e84adecc8", "beb878b487519f76a228", "f12998d5749ccfe94a03", "5aee34fcac87f4ef3891"]);
  const lengths = {"卯": [3], "吕": [3], "宋": [3], "张": [3], "普": [4], "朱": [3], "杨": [3], "格": [4], "次": [4], "江": [4], "玉": [4], "索": [4], "董": [3], "蔡": [3], "贡": [4], "陈": [3], "韩": [2]};
  for (const file of ["index.html", "src/template.html", "src/storm-eye.json"]) {
    const text = read(file);
    const f = fixture();
    for (const token of [
      "CU-01", "测试选手01", "测试关注依据", "测试专项事件", "测试事件简述", "测试预警简报",
      ...f.roster.map((r) => r.name),
    ]) assert.equal(text.includes(token), false, file + " contains " + token);
    for (const ch of "卯吕宋张普朱杨格次江玉索董蔡贡陈韩") {
      let pos = text.indexOf(ch);
      while (pos !== -1) {
        for (const len of lengths[ch] || []) {
          const hash = crypto.createHash("sha256").update(text.slice(pos, pos + len)).digest("hex").slice(0, 20);
          assert.equal(protectedFingerprints.has(hash), false, file + " contains protected roster data");
        }
        pos = text.indexOf(ch, pos + 1);
      }
    }
    assert.equal(/"(?:riskLevel|triggers|responsePlan|linkedEventId|tier|basis|watchNote|eventId)"\s*:/.test(text), false, file + " contains roster fields");
  }
  const html = read("src/template.html");
  const start = html.indexOf("// ===== 风暴眼专项保障 START =====");
  const end = html.indexOf("// ===== 风暴眼专项保障 END =====");
  assert.ok(start >= 0 && end > start);
  const moduleText = html.slice(start, end);
  assert.equal(/localStorage\s*\./.test(moduleText), false, "protected roster must stay in memory");
  const banned = ["平静盯防", "底账备查", "易引战点", "处置预案", "盯防平台", "高风险", "中风险", "低风险"];
  for (const word of banned) assert.equal(moduleText.includes(word), false, "special view contains " + word);
  const storm = JSON.parse(read("src/storm-eye.json"));
  assert.equal("roster" in storm, false);
  assert.equal("campaigns" in storm, false);
});

test("v2.11.1 progress follows Beijing date boundaries", async () => {
  const html = read("src/template.html");
  const vm = require("node:vm");
  const a = html.indexOf("    function cuProgress(nowMs, campaign)");
  const b = html.indexOf("    function cuUpdateProgress()");
  const c = html.indexOf("    function beijingDateISO(ms)");
  const d = html.indexOf("    function beijingTodayISO()");
  assert.ok(a >= 0 && b > a && c >= 0 && d > c);
  const ctx = { Intl, Date, cu: { activeId: "changchun-2027" }, cuCurrentCampaign: () => null, cuText: (v) => v == null ? "" : String(v) };
  vm.createContext(ctx);
  vm.runInContext(html.slice(c, d) + html.slice(a, b), ctx);
  const cases = [
    ["2026-12-30T12:00:00+08:00", "未启动", [0,0,0,0]],
    ["2027-01-09T23:59:59+08:00", "未启动", [0,0,0,0]],
    ["2027-01-10T00:00:00+08:00", "启动", [1,0,0,0]],
    ["2027-01-14T23:59:59+08:00", "启动", [1,0,0,0]],
    ["2027-01-15T00:00:00+08:00", "开赛", [1,1,0,0]],
    ["2027-01-20T00:00:00+08:00", "开赛", [1,1,0,0]],
    ["2027-01-24T23:59:59+08:00", "开赛", [1,1,0,0]],
    ["2027-01-25T00:00:00+08:00", "闭幕", [1,1,1,0]],
    ["2027-01-29T23:59:59+08:00", "闭幕", [1,1,1,0]],
    ["2027-01-30T00:00:00+08:00", "收官", [1,1,1,1]],
    ["2027-02-02T00:00:00+08:00", "收官", [1,1,1,1]],
  ];
  for (const [time, phase, done] of cases) {
    const p = ctx.cuProgress(Date.parse(time), { campaignId: "changchun-2027", milestones: [] });
    assert.equal(p.phase, phase, time);
    assert.deepEqual(Array.from(p.nodes, (n) => Number(n.done)), done, time);
  }
  const mid = ctx.cuProgress(Date.parse("2027-01-20T00:00:00+08:00"), { campaignId: "changchun-2027" });
  assert.deepEqual(Array.from(mid.nodes.slice(0, 3), (n) => n.segment), [1, .5, 0]);
  const end = ctx.cuProgress(Date.parse("2027-01-30T00:00:00+08:00"), { campaignId: "changchun-2027" });
  assert.deepEqual(Array.from(end.nodes.slice(0, 3), (n) => n.segment), [1,1,1]);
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

test("v2.11.1 storm-eye special: authentication, rendering, filters and navigation", { timeout: 120000 }, async (t) => {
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
                  result.roster = []; result.events = [];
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
        for (const row of main.querySelectorAll("[data-cu-entry], .nv-overview, .nv-sh, .nv-grouph, [data-cu-card], .nv-evidence")) {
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

    async function reloadMock(page) {
      await page.evaluate(async () => { await cuLoad(cu.activeId, true); });
    }
    async function enableEvents(page) {
      await page.evaluate((events) => {
        const m = window.__mock.data;
        m.events = events;
        m.roster[0].status = "alerted";
        m.roster[0].linkedEventId = "CU-01";
        Object.assign(m.roster[1], { status: "watching", discipline: "", gender: "男",
          watchNote: { summary: "测试苗头：评论区出现针对该选手的辱骂。", platform: "微博",
            foundAt: "2027-01-16 19:10", sourceUrl: "https://weibo.com/test/watch" } });
        m.roster[22].status = "alerted";
        m.roster[22].linkedEventId = "CU-02";
      }, eventFixture());
      await reloadMock(page);
    }

    for (const width of [1440, 390, 320]) {
      await t.test(width + "px guest, empty, roster, events and interactions", async () => {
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

          await page.evaluate(() => { history.replaceState(null, "", location.pathname); render(); });
          await mode(page, "empty");
          await login(page);
          await page.waitForSelector("#cu-special .cu-statebox");
          assert.equal(await page.evaluate(() => location.hash), "#storm-eye/special");
          await page.getByText("专项清单待录入，审定后自动同步", { exact: true }).waitFor();
          assert.deepEqual((await calls(page))[0].data, { action: "stormEyeSpecialRoster" });
          assert.equal((await calls(page))[0].name, "steadySeedsApi");
          await layout(page, "empty " + width);

          await mode(page, "full");
          await daily(page);
          await special(page);
          await page.waitForSelector('[data-cu-group="focus"]');
          const f = fixture();
          assert.equal(await page.locator("[data-cu-entry]").count(), 24);
          assert.deepEqual(await page.locator(".nv-stat").allInnerTexts().then(a => a.map(x => x.replace(/\s+/g, " "))), ["专项事件 0", "防网暴清单 24"]);
          assert.equal(await page.locator(".nv-events").innerText().then(x => x.includes("暂无专项预警事件")), true);
          assert.deepEqual(await page.locator(".nv-head [role=columnheader]").allTextContents(), ["运动员", "项目", "关注依据"]);
          assert.deepEqual(await page.locator("[data-cu-level]").allTextContents(), ["全部24", "重点关注9", "其余选手15", "仅看异常0"]);
          assert.equal(await page.locator('[data-cu-filter="sport"] option').first().textContent(), "全部项目");
          assert.equal(await page.locator('[data-cu-group="focus"] > .nv-grouph').innerText(), "重点关注（9）");
          assert.equal(await page.locator('[data-cu-group="other"] strong').innerText(), "其余选手（15）");
          assert.equal(await page.locator('[data-cu-group="abnormal"]').count(), 0);
          assert.equal((await visibleIds(page)).length, 9);
          const others = f.roster.filter(r => r.tier === "other");
          assert.equal((await page.locator('[data-cu-group="other"] .nv-end').innerText()).replace(/\s+/g," "),
            "涉及 " + new Set(others.map(r => r.sport)).size + " 个大项 · 共 15 人 展开");
          const rosterText = await page.locator(".nv-roster").innerText();
          assert.equal(/ENTRY-\d+|CU-\d+|正常|平静盯防|盯防平台|底账备查/.test(rosterText), false);
          assert.equal(await page.locator(".nv-badge").count(), 0);

          for (const d of f.roster) {
            const actual = await page.locator('[data-cu-entry="' + d.code + '"] .nv-name').textContent();
            const expected = d.name + (/[男女]/.test(d.sport + d.discipline) ? "" : "（" + d.gender + "）");
            assert.equal(actual, expected, d.name);
          }
          assert.deepEqual(await page.locator('[data-tier="focus"] .nv-name').first().evaluate(e => [getComputedStyle(e).color,getComputedStyle(e).fontWeight]), ["rgb(139, 30, 30)","600"]);
          assert.equal(await page.locator(".nv-gender").first().evaluate(e => getComputedStyle(e).color), "rgb(107, 114, 128)");

          const links = page.locator('[data-cu-entry="ENTRY-03"] .nv-proof-link');
          assert.equal(await links.count(), 2);
          assert.deepEqual(await links.evaluateAll(els => els.map(e => ({
            text:e.querySelector(".plat-name").textContent, href:e.getAttribute("href"),
            target:e.target, rel:e.rel, svg:!!e.querySelector(".plat svg")
          }))), [
            {text:"凤凰网",href:"https://example.com/news/1",target:"_blank",rel:"noopener noreferrer",svg:true},
            {text:"腾讯新闻",href:"https://example.com/news/2",target:"_blank",rel:"noopener noreferrer",svg:true}
          ]);
          await layout(page, "full " + width);
          await shot(page, width + "-full");

          await page.locator('[data-cu-toggle="other"]').click();
          assert.equal((await visibleIds(page)).length, 24);
          assert.deepEqual(await page.locator('[data-tier="other"] .nv-name').first().evaluate(e => [getComputedStyle(e).color,getComputedStyle(e).fontWeight]), ["rgb(31, 58, 82)","600"]);
          await layout(page, "expanded " + width);
          await page.locator('[data-cu-toggle="other"]').click();
          assert.equal((await visibleIds(page)).length, 9);

          // Drive the displayed timeline without changing the server's stored milestone states.
          for (const [time, phase, count] of [
            ["2027-01-09T15:59:59Z","未启动",0],
            ["2027-01-09T16:00:00Z","启动",1],
            ["2027-01-14T16:00:00Z","开赛",2],
            ["2027-01-19T16:00:00Z","开赛",2],
            ["2027-01-24T16:00:00Z","闭幕",3],
            ["2027-01-29T16:00:00Z","收官",4]
          ]) {
            const actual = await page.evaluate((time) => {
              const original = Date.now;
              try {
                Date.now = () => Date.parse(time);
                cuUpdateProgress();
                return { phase:document.querySelector(".nv-timeline").dataset.phase,
                  done:document.querySelectorAll(".nv-node.done").length,
                  segments:[...document.querySelectorAll(".nv-node")].map(e=>e.style.getPropertyValue("--seg")) };
              } finally { Date.now = original; }
            }, time);
            assert.equal(actual.phase, phase);
            assert.equal(actual.done, count);
            if (time === "2027-01-19T16:00:00Z") assert.equal(actual.segments[1], "50.00%");
            if (count === 4) assert.deepEqual(actual.segments.slice(0,3), ["100.00%","100.00%","100.00%"]);
          }
          await page.evaluate(() => cuUpdateProgress());

          await enableEvents(page);
          assert.equal(await page.locator("[data-cu-card]").count(), 2);
          assert.equal(await page.locator('[data-cu-group="abnormal"] strong').innerText(), "异常（3）");
          assert.equal(await page.locator("#cu-groups > section").first().getAttribute("data-cu-group"), "abnormal");
          assert.equal(await page.locator('[data-cu-group="focus"] strong').innerText(), "重点关注（7）");
          assert.equal(await page.locator('[data-cu-group="other"] strong').innerText(), "其余选手（14）");
          assert.equal(await page.locator('[data-cu-stat="events"]').innerText(), "2");
          const card = page.locator('[data-cu-card="CU-01"]');
          assert.match(await card.innerText(), /CU-01/);
          assert.match(await card.innerText(), /围攻起势/);
          assert.match(await page.locator('[data-cu-card="CU-02"]').innerText(), /已开盒/);
          assert.equal(await card.locator(".nv-athlete").innerText(), "测试选手01（短道速滑）");
          assert.equal(await card.locator(".pcaps .plat svg").count(), 3);
          await page.locator("[data-cu-watch]").click();
          assert.equal(await page.locator("[data-cu-watch]").getAttribute("aria-expanded"), "true");
          assert.match(await page.locator("[data-cu-watch]").innerText(), /有苗头\s*▴/);
          const watch = page.locator(".nv-evidence");
          assert.equal(await watch.isVisible(), true);
          assert.match(await watch.innerText(), /测试苗头/);
          assert.match(await watch.innerText(), /发现于 2027-01-16 19:10/);
          assert.equal(await watch.locator(".plat svg").count(), 1);
          assert.equal(await watch.locator("a").getAttribute("href"), "https://weibo.com/test/watch");
          await layout(page, "events and watch " + width);
          await shot(page, width + "-events");

          const alignment = await page.evaluate(() => {
            const canvas = document.createElement("canvas");
            const c = canvas.getContext("2d");
            const bad = [];
            for (const el of document.querySelectorAll("#cu-special .plat")) {
              if (!el.getClientRects().length) continue;
              const svg=el.querySelector("svg"), name=el.querySelector(".plat-name:not(.sr-only)");
              if (!svg || !name || !/[一-龥]/.test(name.textContent)) continue;
              const cs=getComputedStyle(name);
              c.font=cs.fontWeight+" "+cs.fontSize+" "+cs.fontFamily;
              const metrics=c.measureText("永");
              const marker=document.createElement("span");
              marker.style.cssText="display:inline-block;width:0;height:0;padding:0;margin:0;border:0;vertical-align:baseline";
              name.appendChild(marker);
              const baseline=marker.getBoundingClientRect().bottom;
              marker.remove();
              const desired=baseline-(metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2;
              const b=svg.getBoundingClientRect();
              const delta=Math.abs(desired-(b.top+b.bottom)/2);
              if(delta>1) bad.push(name.textContent+" "+delta.toFixed(2));
            }
            return bad;
          });
          assert.deepEqual(alignment, [], "platform logo alignment at " + width);

          await page.locator("[data-cu-watch]").click();
          assert.equal(await watch.isVisible(), false);
          assert.match(await page.locator("[data-cu-watch]").innerText(), /有苗头\s*▾/);

          await page.locator('[data-cu-level="abnormal"]').click();
          assert.deepEqual(await visibleIds(page), ["ENTRY-01","ENTRY-02","ENTRY-23"]);
          await page.locator('[data-cu-level="other"]').click();
          assert.equal((await visibleIds(page)).length, 15);
          await page.locator('[data-cu-level="focus"]').click();
          assert.equal((await visibleIds(page)).length, 9);
          await page.selectOption('[data-cu-filter="sport"]', "速度滑冰");
          assert.equal((await visibleIds(page)).length, f.roster.filter(d=>d.tier==="focus"&&d.sport==="速度滑冰").length);
          await page.selectOption('[data-cu-filter="sport"]', "冰壶");
          assert.equal((await visibleIds(page)).length, f.roster.filter(d=>d.tier==="focus"&&d.sport==="冰壶").length);
          await page.locator('[data-cu-level="abnormal"]').click();
          await page.selectOption('[data-cu-filter="sport"]', "速度滑冰");
          assert.equal((await visibleIds(page)).length, 0);
          assert.match(await page.locator("#cu-groups").innerText(), /没有符合筛选条件/);
          await page.selectOption('[data-cu-filter="sport"]', "all");
          await page.locator('[data-cu-level="all"]').click();

          await page.evaluate(() => {
            window.__copied = [];
            Object.defineProperty(navigator, "clipboard", { configurable:true, value:{ writeText: async (text) => { window.__copied.push(text); } } });
          });
          const opens = [
            () => card.locator(".j > span").click(),
            () => card.locator(".nv-detail").click(),
            () => card.locator(".nv-event-title").click(),
            () => page.locator('[data-cu-entry="ENTRY-01"] [data-cu-event]').click()
          ];
          for (const action of opens) {
            await action();
            const dialog=page.locator("#cu-dialog");
            assert.equal(await dialog.isVisible(), true);
            assert.equal(await dialog.locator("h2").innerText(), "测试专项事件一");
            assert.match(await dialog.innerText(), /测试事件简述/);
            assert.match(await dialog.innerText(), /扩散时间线/);
            assert.match(await dialog.innerText(), /测试时间线内容一/);
            assert.equal((await dialog.innerText()).includes("测试专项事件二"), false);
            assert.equal(await page.evaluate(() => location.hash), "#storm-eye/special");
            await dialog.locator("[data-cu-copy]").click();
            assert.equal(await page.evaluate(() => window.__copied.at(-1)), "测试预警简报一\n第二行内容");
            const bounds = await dialog.boundingBox();
            const vp = page.viewportSize();
            assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= vp.width + 1 && bounds.y + bounds.height <= vp.height + 1);
            assert.ok(Math.abs(bounds.x + bounds.width / 2 - vp.width / 2) <= 2, "dialog horizontally centered");
            await page.keyboard.press("Escape");
            await dialog.waitFor({state:"detached"});
          }
          await page.locator('[data-cu-entry="ENTRY-23"] [data-cu-event]').click();
          assert.equal(await page.locator("#cu-dialog h2").innerText(), "测试专项事件二");
          await page.evaluate(async () => {
            window.__mock.data.events[1].summary = "测试轮询更新";
            await cuLoad(cu.activeId,true);
          });
          assert.equal(await page.locator("#cu-dialog").isVisible(), true);
          await shot(page,width+"-dialog");
          await page.locator("[data-cu-close]").click();

          const allText=await page.locator("#cu-special").textContent();
          for(const word of ["平静盯防","底账备查","易引战点","处置预案","盯防平台","高风险","中风险","低风险"])
            assert.equal(allText.includes(word),false,word);

          await daily(page);
          const dailyAfter = await page.evaluate(() => [...document.querySelectorAll("#se-filters-wrap,#se-results")].map((e) => e.innerHTML));
          const stripInk = (html) => String(html).replace(/--cp-btn-ink-y:\s*[^;"]+/g, "--cp-btn-ink-y:0").replace(/--cp-ink-y:\s*[^;"]+/g, "--cp-ink-y:0");
          assert.deepEqual(dailyAfter.map(stripInk), dailyBefore.map(stripInk));
          assert.equal((await page.locator("main").innerText()).includes("测试专项事件"), false);

          await special(page);
          await page.waitForSelector("[data-cu-entry]");
          await page.locator('[data-cu-card="CU-01"] .nv-detail').click();
          await page.evaluate(async () => { await logout(); });
          await page.waitForSelector(".cu-gate");
          assert.equal(await page.locator("[data-cu-entry], [data-cu-card], #cu-dialog").count(), 0);
          assert.deepEqual(await page.evaluate(() => [cu.roster.length,cu.events.length]), [0,0]);
          assert.equal((await page.locator("body").innerText()).includes("测试选手01"), false);
          assert.equal((await page.locator("body").innerText()).includes("测试专项事件一"), false);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      });
    }

    await t.test("campaign switching, authorization failures, escaping and stale responses", async () => {
      const { ctx, page, errors } = await open(1440);
      try {
        await page.evaluate((events) => {
          const m = window.__mock;
          m.data.campaigns.push({ campaignId: "second-event", title: "第二场赛事 · 专项保障", milestones: [] });
          m.data.events = events.concat([
            Object.assign({},events[0],{eventId:"WB-014",title:"不应显示的日常事件"}),
            Object.assign({},events[0],{eventId:"CU-09",campaignId:"second-event",title:"不应显示的其他专项事件"})
          ]);
          m.data.roster[0].status="alerted";
          m.data.roster[0].linkedEventId="CU-01";
          m.data.roster[1].name = '<img src=x onerror="window.__xss=1">';
          m.data.roster[1].basis = "关注抖音评论区";
          m.data.roster[2].status="alerted";
          m.data.roster[2].linkedEventId="javascript:alert(1)";
          m.data.roster[2].evidenceLinks.push({site:"微博",label:"无效链接",url:"javascript:alert(1)"});
          m.data.roster[3].basis="";
          m.data.roster[3].triggers="不应显示的旧推演";
        },eventFixture());
        await special(page);
        await page.evaluate(async () => { await handleUser({ anonymous: true, uid: "anon" }); });
        assert.equal((await calls(page)).length, 0);
        await login(page);
        await page.waitForSelector("[data-cu-entry]");
        assert.equal(await page.locator("#cu-special img").count(), 0);
        assert.match(await page.locator('[data-cu-entry="ENTRY-02"]').innerText(), /<img/);
        assert.equal(await page.locator('[data-cu-entry="ENTRY-02"] .plat-inline').count(), 1);
        assert.equal(await page.locator('[data-cu-entry="ENTRY-03"] [data-cu-event]').count(), 0);
        assert.equal(await page.locator('#cu-special a[href^="javascript:"]').count(), 0);
        assert.equal(await page.locator("[data-cu-card]").count(), 2);
        assert.equal((await page.locator("#cu-special").textContent()).includes("不应显示"), false);

        await page.locator("#cu-more").click();
        assert.equal(await page.locator("#cu-menu").isVisible(), true);
        assert.equal(await page.locator("#cu-menu button").count(), 2);
        await page.locator('[data-cu-campaign="second-event"]').click();
        await page.getByText("专项清单待录入，审定后自动同步").waitFor();
        assert.deepEqual((await calls(page)).at(-1).data, { action: "stormEyeSpecialRoster", campaignId: "second-event" });
        assert.equal(await page.locator("[data-cu-card]").count(), 0);
        await page.locator("#cu-more").click();
        await page.locator('[data-cu-campaign="changchun-2027"]').click();
        await page.waitForSelector("[data-cu-entry]");

        await daily(page);
        await mode(page, "error");
        const beforeError = (await calls(page)).length;
        await page.evaluate(() => {
          cu.phase = "idle";
          window.__specialHashChanged = new Promise((resolve) => {
            window.addEventListener("hashchange", () => resolve(), { once: true });
          });
        });
        await special(page);
        await page.locator("[data-cu-retry]").waitFor();
        const retryNode = await page.locator("[data-cu-retry]").elementHandle();
        await mode(page, "unauthorized");
        await page.evaluate(async () => {
          await window.__specialHashChanged;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        assert.equal((await calls(page)).length, beforeError + 1, "opening the special page loads it only once");
        assert.equal(await retryNode.evaluate((node) => node.isConnected), true, "navigation events preserve the retry button");
        assert.equal(await page.evaluate(() => cu.phase), "error");
        await retryNode.dispose();
        await page.locator("[data-cu-retry]").click();
        assert.equal((await calls(page)).length, beforeError + 2, "retry loads the special page again");
        await page.waitForSelector(".cu-gate");
        assert.equal(await page.locator("[data-cu-entry], [data-cu-card]").count(), 0);

        // Browser history must still switch views and standalone hashchange must render.
        await mode(page, "error");
        await page.goBack();
        await page.waitForSelector("#se-results");
        assert.equal(await page.evaluate(() => location.hash), "#storm-eye");
        await page.goForward();
        await page.waitForSelector("main.cu-main");
        assert.equal(await page.evaluate(() => location.hash), "#storm-eye/special");

        await page.evaluate(() => {
          cu.phase = "idle";
          history.replaceState(history.state, "", "#storm-eye");
          window.dispatchEvent(new HashChangeEvent("hashchange", { newURL: location.href }));
        });
        await page.waitForSelector("#se-results");
        await page.evaluate(() => {
          history.replaceState(history.state, "", "#storm-eye/special");
          window.dispatchEvent(new HashChangeEvent("hashchange", { newURL: location.href }));
        });
        await page.waitForSelector("main.cu-main .cu-gate, main.cu-main [data-cu-retry]");

        await page.evaluate(async () => { await logout(); });
        await mode(page, "pending");
        await login(page, "team-2");
        await page.waitForFunction(() => typeof window.__mock.resolve === "function");
        await page.evaluate(async () => {
          await logout();
          window.__mock.resolve({ result: window.__mock.data });
        });
        await page.waitForTimeout(50);
        assert.equal(await page.locator("[data-cu-entry], [data-cu-card]").count(), 0);
        assert.deepEqual(await page.evaluate(() => [cu.roster.length,cu.events.length]), [0,0]);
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
