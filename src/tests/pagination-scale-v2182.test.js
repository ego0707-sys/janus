"use strict";

// v2.18.2 插红旗方案 2 比例，以及风暴眼 / 插红旗分页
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
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json; charset=utf-8", ".woff2": "font/woff2" };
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

test("v2.18.2 static: version and per-module page sizes", () => {
  assert.equal(read("VERSION").trim(), "2.18.2");
  const tpl = read("src/template.html");
  assert.match(tpl, /return module === MOD_REDFLAG \? 15 : CATALOG_PAGE_SIZE;/);
  assert.match(tpl, /const CATALOG_PAGE_SIZE = 20;/);
  assert.match(tpl, /catalogPageSlice\(MOD_STORM, rows, JSON\.stringify\(seFilter\)\)/);
  assert.match(tpl, /catalogPageSlice\(MOD_REDFLAG, list, JSON\.stringify\(njState\.filters\)\)/);
  assert.match(tpl, /font-size: 18\.5px;/);
  assert.match(tpl, /min-height: 192px;/);
});

async function dismiss(page) {
  await page.evaluate(() => {
    for (const b of document.querySelectorAll("button")) {
      const t = (b.innerText || "").trim();
      if (b.getClientRects().length && /^(知道了|我知道了|稍后|稍后查看|暂不更新|关闭更新提示)$/.test(t)) b.click();
    }
  });
}

function rfItems(n, shot) {
  const cats = ["虚假造谣", "暴力戾气", "摆拍引流", "挑动对立"];
  const groups = ["外卖配送员", "货车司机", "快递员", "网约车司机", "出租车司机"];
  return Array.from({ length: n }, (_, i) => ({
    id: "RF-" + String(i + 1).padStart(3, "0"),
    category: cats[i % cats.length],
    platform: i % 2 ? "微博" : "抖音",
    group: groups[i % groups.length],
    discoveredAt: "2026-12-30 12:00",
    title: "分页样本标题" + (i + 1),
    tactics: [],
    url: "https://www.douyin.com/video/" + (i + 1),
    image: { tempUrl: shot }
  }));
}

async function loginRedflag(page, payload) {
  await page.evaluate(async (p) => {
    window.__mockRfPayload = p;
    callFn = async (name, data) => {
      if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") return window.__mockRfPayload;
      return { ok: true, items: [] };
    };
    currentUser = { uid: "test-uid-2182", email: "tester@janus.local", anonymous: false };
    njAuthChanged(currentUser);
    if (typeof njLoad === "function") await njLoad(true);
  }, payload);
  await page.waitForFunction((n) => document.querySelectorAll(".rf-item").length === Math.min(n, 15) || (n <= 15 && document.querySelectorAll(".rf-item").length === n), payload.items.length, { timeout: 15000 });
}

test("v2.18.2 browser: scheme 2, storm and redflag pagination, silent refresh keeps page", async (t) => {
  const pw = loadPlaywright();
  if (!pw) { t.skip("playwright not installed"); return; }
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#nj-page .sg-gate");
    assert.equal(await page.locator(".catalog-pagination, .rf-item").count(), 0);
    const guest = await page.content();
    assert.doesNotMatch(guest, /\bRF-\d{3}\b/);

    const shot = url + "/media/logos/douyin.svg";
    await loginRedflag(page, { ok: true, schemaVersion: "3.0", items: rfItems(5, shot) });
    await dismiss(page);
    const size = await page.locator(".rf-item").first().evaluate((c) => {
      const shot = c.querySelector(".rf-shot").getBoundingClientRect();
      const title = getComputedStyle(c.querySelector(".rf-title"));
      return { w: shot.width, h: shot.height, card: c.getBoundingClientRect().height, font: title.fontSize, weight: title.fontWeight, lh: title.lineHeight };
    });
    assert.ok(Math.abs(size.w - 272) < 1.5 && Math.abs(size.h - 162) < 1.5, JSON.stringify(size));
    assert.ok(Math.abs(size.card - 192) < 2, JSON.stringify(size));
    assert.equal(size.font, "18.5px");
    assert.equal(size.weight, "600");
    assert.ok(Math.abs(parseFloat(size.lh) - 18.5 * 1.42) < 0.2, size.lh);
    assert.equal(await page.locator(".rf-item").count(), 5);
    assert.equal(await page.locator(".catalog-pagination").count(), 0);

    await loginRedflag(page, { ok: true, schemaVersion: "3.0", items: rfItems(16, shot) });
    assert.equal(await page.locator(".rf-item").count(), 15);
    assert.equal(await page.locator('.catalog-pagination[data-pagination="new-employment"]').count(), 1);
    const summary1 = (await page.locator(".catalog-pagination .cp-summary").innerText()).replace(/\s+/g, "");
    assert.match(summary1, /第1\/2页/);
    assert.match(summary1, /共16条/);
    const allCount = await page.locator('[data-rf-cat="全部"] .rf-n').textContent();
    assert.equal(allCount.trim(), "16");

    await page.locator('.catalog-pagination button[aria-label="第 2 页"]').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator(".rf-item").count(), 1);
    assert.equal((await page.locator(".rf-rid").first().textContent()).trim(), "RF-016");

    await page.evaluate(async () => {
      const next = JSON.parse(JSON.stringify(window.__mockRfPayload));
      next.items.forEach((it, i) => { it.image = { tempUrl: it.image.tempUrl + "?r=" + i }; });
      window.__mockRfPayload = next;
      await refreshRedflagSigned();
    });
    await page.waitForTimeout(200);
    assert.equal(catalogPageSafe(await page.locator(".catalog-pagination .cp-summary").innerText()), "2");
    assert.equal((await page.locator(".rf-rid").first().textContent()).trim(), "RF-016");

    await page.click('[data-rf-cat="暴力戾气"]');
    await page.waitForTimeout(150);
    const filtered = await page.locator(".rf-item").count();
    assert.ok(filtered <= 15);
    const catCount = (await page.locator('[data-rf-cat="暴力戾气"] .rf-n').textContent()).trim();
    assert.equal(Number(catCount), await page.evaluate(() => njState.items.filter((it) => it.category === "暴力戾气").length));
    if (await page.locator(".catalog-pagination").count()) {
      assert.match((await page.locator(".catalog-pagination .cp-summary").innerText()).replace(/\s+/g, ""), /第1\//);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('[data-rf-cat="全部"]');
    await page.waitForTimeout(150);
    const mobileRf = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      pager: !!document.querySelector(".catalog-pagination"),
      pagerRight: document.querySelector(".catalog-pagination") ? document.querySelector(".catalog-pagination").getBoundingClientRect().right : 0
    }));
    assert.ok(mobileRf.scroll <= mobileRf.client + 1, JSON.stringify(mobileRf));
    assert.ok(mobileRf.pager);
    assert.ok(mobileRf.pagerRight <= mobileRf.client + 1, JSON.stringify(mobileRf));
    await page.close();

    const se = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    se.on("pageerror", (e) => errors.push(String(e)));
    await se.goto(url + "/#storm-eye", { waitUntil: "domcontentloaded" });
    await se.waitForSelector("#se-results .a-row");
    await dismiss(se);
    const storm = await se.evaluate(() => ({
      total: stormEyeItems().length,
      rows: document.querySelectorAll("#se-results .a-row").length,
      pager: document.querySelectorAll('#se-results .catalog-pagination[data-pagination="storm-eye"]').length,
      summary: (document.querySelector("#se-results .catalog-pagination .cp-summary") || {}).innerText || ""
    }));
    assert.equal(storm.total, 36);
    assert.equal(storm.rows, 20);
    assert.equal(storm.pager, 1);
    assert.match(storm.summary.replace(/\s+/g, ""), /第1\/2页/);
    assert.match(storm.summary.replace(/\s+/g, ""), /共36条/);

    await se.locator('#se-results .catalog-pagination button[aria-label="第 2 页"]').click();
    await se.waitForTimeout(250);
    assert.equal(await se.locator("#se-results .a-row").count(), 16);
    const page2id = await se.locator("#se-results .a-row").first().getAttribute("data-se-open");
    await se.locator("#se-results .a-row").first().click();
    await se.waitForTimeout(300);
    assert.match(se.url(), /storm-eye\//);
    const back = se.locator("a.se-back").first();
    if (await back.count()) await back.click();
    else await se.goBack();
    await se.waitForSelector("#se-results .a-row");
    await se.waitForTimeout(250);
    assert.equal(await se.locator("#se-results .a-row").first().getAttribute("data-se-open"), page2id);
    assert.match((await se.locator("#se-results .catalog-pagination .cp-summary").innerText()).replace(/\s+/g, ""), /第2\/2页/);

    const beforeFilter = await se.locator("[data-se-category]").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, "")));
    await se.locator("[data-se-category]").nth(1).click();
    await se.waitForTimeout(200);
    const after = await se.evaluate(() => ({
      rows: document.querySelectorAll("#se-results .a-row").length,
      summary: (document.querySelector("#se-results .catalog-pagination .cp-summary") || {}).innerText || "",
      pager: document.querySelectorAll("#se-results .catalog-pagination").length,
      filtered: seFiltered().length
    }));
    if (after.filtered > 20) assert.match(after.summary.replace(/\s+/g, ""), /第1\//);
    else assert.equal(after.pager, 0);
    assert.ok(after.rows <= 20);
    assert.ok(beforeFilter.length > 1);

    await se.goto(url + "/#storm-eye/special", { waitUntil: "domcontentloaded" });
    await se.waitForTimeout(400);
    assert.equal(await se.locator(".catalog-pagination[data-pagination='storm-eye']").count(), 0);

    await se.goto(url + "/#storm-eye", { waitUntil: "domcontentloaded" });
    await se.evaluate(() => {
      seFilter.q = "";
      seFilter.time = "all";
      seFilter.category = "all";
      seFilter.platform = "all";
      seFilter.stage = "all";
      seFilter.path = "all";
      catalogPagination[MOD_STORM].page = 1;
      catalogPagination[MOD_STORM].signature = null;
      seRefreshDynamic();
    });
    await se.waitForSelector("#se-results .catalog-pagination");
    await se.setViewportSize({ width: 390, height: 844 });
    await se.waitForTimeout(200);
    const mobileSe = await se.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      pagerRight: document.querySelector("#se-results .catalog-pagination").getBoundingClientRect().right
    }));
    assert.ok(mobileSe.scroll <= mobileSe.client + 1, JSON.stringify(mobileSe));
    assert.ok(mobileSe.pagerRight <= mobileSe.client + 1, JSON.stringify(mobileSe));
    await se.close();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

function catalogPageSafe(text) {
  const m = String(text).replace(/\s+/g, "").match(/第(\d+)\//);
  return m ? m[1] : "";
}
