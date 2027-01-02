"use strict";

// v2.18.0 插红旗 v8 两行筛选、动态平台、群体标与统一大图，以及仿冒专区 / 风暴眼带框数字筛选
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

test("v2.18.0 static: version, v8 structure, signed lightbox kept, no sample leak", () => {
  assert.equal(read("VERSION").trim(), "2.18.0");
  const tpl = read("src/template.html");
  const built = read("index.html");
  assert.match(built, /<span class="site-version">v2\.18\.0<\/span>/);
  for (const content of [tpl, built]) {
    assert.match(content, /rf-v8-filter/);
    assert.match(content, /rf-v8-divider/);
    assert.match(content, /rfDynamicPlatforms/);
    assert.match(content, /rf-group-tag/);
    assert.match(content, /prepareSignedLightbox\("redflag"/);
    assert.match(content, /parseSignedUrlExpireMs/);
    assert.match(content, /window\.openLightboxGallery\(gallery, 0, fresh\.id\)/);
    assert.doesNotMatch(content, /\bRF-\d{3}\b/);
    assert.doesNotMatch(content, /监管指令|私密喂料台/);
  }
  const start = tpl.indexOf("function rfItemHtml");
  const end = tpl.indexOf("function rfBodyHtml");
  const item = tpl.slice(start, end);
  assert.doesNotMatch(item, /rf-tac|rf-sum|rf-brief|rf-shot-zoom|查看大图|rf-btn-copy/);
  assert.match(item, /data-signed-img="redflag"/);
});

test("v2.18.0 browser: redflag v8 filters, cards, lightbox, and boxed filters", async (t) => {
  const pw = loadPlaywright();
  if (!pw) { t.skip("playwright not installed"); return; }
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", (route) => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#nj-page .sg-gate");
    assert.equal((await page.locator("nav.site-nav a[data-nav-new-employment]").textContent()).trim(), "插红旗");
    assert.equal(await page.locator(".rf-item, .rf-flt-wrap").count(), 0);
    const guestHtml = await page.content();
    assert.doesNotMatch(guestHtml, /\bRF-\d{3}\b/);
    assert.doesNotMatch(guestHtml, /监管指令|私密喂料台/);

    const shot = url + "/media/logos/douyin.svg";
    const payload = {
      ok: true,
      schemaVersion: "3.0",
      items: [
        { id: "RF-101", category: "虚假造谣", platform: "抖音", group: "外卖配送员", discoveredAt: "2027-01-01 09:42 北京时间", title: "样本甲标题", summary: "灰色摘要不应出现", brief: "简报不应出现", tactics: ["AI合成"], url: "https://www.douyin.com/video/1", image: { tempUrl: shot } },
        { id: "RF-102", category: "暴力戾气", platform: "微博", group: "货车司机", discoveredAt: "2026-12-31 22:15", title: "样本乙标题", summary: "摘要", brief: "简报", url: "https://weibo.com/1/2", image: { tempUrl: shot } },
        { id: "RF-103", category: "摆拍引流", platform: "知乎", group: "快递员", discoveredAt: "2026-12-30 14:10", title: "样本丙标题", url: "https://www.zhihu.com/question/1", image: { tempUrl: shot } }
      ]
    };
    await page.evaluate((p) => {
      window.__mockRfPayload = p;
      callFn = async (name, data) => {
        if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") return window.__mockRfPayload;
        return { ok: true };
      };
      currentUser = { uid: "test-uid-2180", email: "tester@janus.local", anonymous: false };
      njAuthChanged(currentUser);
    }, payload);
    await page.waitForSelector(".rf-item");

    assert.equal(await page.locator(".rf-v8-filter").count(), 1);
    assert.equal(await page.locator(".rf-v8-fixed .rf-v8-categories").count(), 1);
    assert.equal(await page.locator(".rf-v8-fixed .rf-v8-groups").count(), 1);
    assert.equal(await page.locator(".rf-v8-platforms").count(), 1);
    assert.equal(await page.locator("[data-rf-tactic], .rf-win").count(), 0);
    const plats = await page.locator("[data-rf-platform]").evaluateAll((els) => els.map((el) => el.getAttribute("data-rf-platform")));
    assert.deepEqual(plats, ["全部", "抖音", "微博", "知乎"]);
    assert.equal(await page.locator('[data-rf-platform="快手"]').count(), 0);

    const align = await page.evaluate(() => {
      const cat = document.querySelector(".rf-v8-categories").getBoundingClientRect();
      const plat = document.querySelector(".rf-v8-platforms").getBoundingClientRect();
      const groups = document.querySelector(".rf-v8-groups").getBoundingClientRect();
      const fixed = document.querySelector(".rf-v8-fixed").getBoundingClientRect();
      const filter = document.querySelector(".rf-v8-filter").getBoundingClientRect();
      const btn = document.querySelector(".rf-opt.platform-filter");
      const cs = getComputedStyle(btn);
      const count = btn.querySelector(".rf-n");
      const ccs = getComputedStyle(count);
      return {
        leftDelta: Math.abs(cat.left - plat.left),
        rightDelta: Math.abs(groups.right - fixed.right),
        filterRight: Math.abs(fixed.right - filter.right),
        height: cs.height,
        radius: cs.borderRadius,
        bg: cs.backgroundColor,
        countH: ccs.height,
        countBorder: ccs.borderTopWidth
      };
    });
    assert.ok(align.leftDelta <= 0.5, "platform row left aligns with category: " + JSON.stringify(align));
    assert.ok(align.rightDelta <= 1, "group row fills right edge: " + JSON.stringify(align));
    assert.equal(align.height, "30px");
    assert.equal(align.countH, "18px");
    assert.equal(align.countBorder, "1px");

    assert.equal(await page.locator(".rf-tac, .rf-sum, .rf-brief, .rf-shot-zoom, .rf-shot-cap").count(), 0);
    const card = page.locator('.rf-item[data-rf-item-id="RF-101"]');
    assert.equal((await card.locator(".rf-group-tag").textContent()).trim(), "外卖配送员");
    const groupColor = await card.locator(".rf-group-tag").evaluate((el) => getComputedStyle(el).color);
    assert.equal(groupColor, "rgb(30, 58, 95)");
    const catColor = await card.locator(".rf-cat").evaluate((el) => getComputedStyle(el).color);
    assert.equal(catColor, "rgb(140, 29, 24)");
    const time = (await card.locator(".rf-tm").textContent()).trim();
    assert.equal(time, "1月1日 09:42");
    assert.doesNotMatch(await card.locator(".rf-line").textContent(), /北京时间|发现于|2027/);
    const shotBox = await card.locator(".rf-shot").boundingBox();
    assert.ok(Math.abs(shotBox.width - 192) < 1.5 && Math.abs(shotBox.height - 120) < 1.5, JSON.stringify(shotBox));

    await page.click('[data-rf-cat="虚假造谣"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-cat="全部"]');
    await page.click('[data-rf-group="货车司机"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-group="全部"]');
    await page.click('[data-rf-platform="知乎"]');
    assert.equal(await page.locator(".rf-item").count(), 1);
    await page.click('[data-rf-platform="全部"]');
    assert.equal(await page.locator(".rf-item").count(), 3);

    await page.click('.rf-item[data-rf-item-id="RF-101"] .rf-shot');
    await page.waitForSelector("#lightbox.show");
    assert.equal((await page.locator("#lightbox .lb-id").textContent()).trim(), "RF-101");
    assert.equal(await page.locator("#lightbox [data-lb-zoom]").count() > 0, true);
    await page.keyboard.press("Escape");

    await page.goto(url + "/#impersonation", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".imp-page .seg button");
    const imp = await page.locator(".imp-page .seg > button").first().evaluate((el) => {
      const cs = getComputedStyle(el);
      const n = el.querySelector(".n");
      const ns = n ? getComputedStyle(n) : null;
      return { h: cs.height, r: cs.borderRadius, nb: ns && ns.borderTopWidth, nh: ns && ns.height };
    });
    assert.equal(imp.h, "30px");
    assert.equal(imp.r, "3px");
    assert.equal(imp.nb, "1px");
    assert.equal(imp.nh, "18px");

    await page.goto(url + "/#storm-eye", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".se-filters .time-filter, .cu-tabs .cu-tab");
    const storm = await page.evaluate(() => {
      const btn = document.querySelector(".se-filters .time-filter") || document.querySelector(".cu-tabs .cu-tab");
      const cs = getComputedStyle(btn);
      const n = btn.querySelector(".time-filter-count, .cu-count, .n");
      const ns = n ? getComputedStyle(n) : null;
      return { h: cs.height, r: cs.borderRadius, nb: ns && ns.borderTopWidth, nh: ns && ns.height };
    });
    assert.equal(storm.h, "30px");
    assert.equal(storm.r, "3px");
    if (storm.nb) {
      assert.equal(storm.nb, "1px");
      assert.equal(storm.nh, "18px");
    }

    for (const hash of ["#new-employment", "#impersonation", "#storm-eye"]) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(url + "/" + hash, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(200);
      const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      assert.ok(ov.sw <= ov.cw, hash + " 390px overflow " + JSON.stringify(ov));
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
