"use strict";

// v2.20.0 插红旗免登录公开可见：访客完整浏览，受控模块门禁保持不变
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.join(__dirname, "..", "..");
const PUBLIC = "https://janus-d7gifeeqt48ea7361-1545126340.ap-shanghai.app.tcloudbase.com/steadySeedsApi";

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

function rfItems(n, shot, promoted) {
  const cats = ["虚假造谣", "暴力戾气", "摆拍引流", "挑动对立"];
  const groups = ["外卖配送员", "货车司机", "快递员", "网约车司机", "出租车司机"];
  return Array.from({ length: n }, (_, i) => {
    const row = {
      id: "RF-" + String(i + 1).padStart(3, "0"),
      category: cats[i % cats.length],
      platform: i % 2 ? "微博" : "抖音",
      group: groups[i % groups.length],
      discoveredAt: "2026-12-30 12:00",
      title: "公开样本标题" + (i + 1),
      tactics: [],
      url: "https://www.douyin.com/video/" + (i + 1),
      image: { tempUrl: shot }
    };
    if (i === 0 && promoted) row.promotedId = promoted;
    return row;
  });
}

async function installPublicMock(page, url, payloadFactory) {
  await page.route("**/*", async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.startsWith(PUBLIC)) {
      const body = typeof payloadFactory === "function" ? payloadFactory() : payloadFactory;
      return route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body)
      });
    }
    if (reqUrl.startsWith(url) || reqUrl.startsWith("data:")) return route.continue();
    return route.abort();
  });
}

test("v2.20.0 static: public read endpoint and no redflag login gate", () => {
  const tpl = fs.readFileSync(path.join(ROOT, "src/template.html"), "utf8");
  const built = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.equal(fs.readFileSync(path.join(ROOT, "VERSION"), "utf8").trim(), "2.20.0");
  assert.match(built, /<span class="site-version">v2\.20\.0<\/span>/);
  for (const html of [tpl, built]) {
    assert.match(html, /async function njFetchPublicGraph\(\)/);
    assert.match(html, /credentials: "omit"/);
    assert.match(html, /cache: "no-store"/);
    assert.doesNotMatch(html, /data-nj-login/);
    assert.doesNotMatch(html, /正在加载受控简报/);
    assert.match(html, /正在加载简报/);
  }
  const start = tpl.indexOf("v2.17.0 插红旗（方案 A 情报简报流） START");
  const end = tpl.indexOf("v2.17.0 插红旗（方案 A 情报简报流） END");
  const block = tpl.slice(start, end);
  assert.doesNotMatch(block, /isNewEmpLoggedIn/);
  assert.doesNotMatch(block, /callFn\("steadySeedsApi"/);
});

test("v2.20.0 guest sees redflag feed, filters, pagination, lightbox and promoted jump", { timeout: 120000 }, async () => {
  const pw = loadPlaywright();
  assert.ok(pw, "playwright is required");
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const shot = url + "/media/logos/douyin.svg";
    const payload = { ok: true, schemaVersion: "3.0", windowLabel: "近 7 天 · 北京时间", items: rfItems(16, shot, "IR-052") };
    await installPublicMock(page, url, () => payload);
    await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".rf-item", { timeout: 15000 });
    assert.equal(await page.evaluate(() => !!(window.currentUser)), false);
    assert.equal(await page.locator("#nj-page .sg-gate, [data-nj-login]").count(), 0);
    assert.equal(await page.locator(".rf-flt-wrap").count(), 1);
    assert.equal(await page.locator(".rf-item").count(), 15);
    assert.equal(await page.locator('.catalog-pagination[data-pagination="new-employment"]').count(), 1);
    assert.ok(await page.locator("[data-rf-cat] .rf-n").count() > 0);
    const badge = page.locator('.rf-item[data-rf-item-id="RF-001"] a.sg-badge[data-steady-promoted="IR-052"]');
    assert.equal(await badge.count(), 1);
    assert.equal((await badge.textContent()).replace(/\s+/g, " ").trim(), "已进主库 · IR-052 →");

    await page.locator('.catalog-pagination[data-pagination="new-employment"] button[aria-label="第 2 页"]').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator(".rf-item").count(), 1);
    assert.equal((await page.locator(".rf-rid").first().textContent()).trim(), "RF-016");

    await page.locator('.catalog-pagination[data-pagination="new-employment"] button[aria-label="第 1 页"]').click();
    await page.waitForSelector('.rf-item[data-rf-item-id="RF-001"]');
    await page.click('.rf-item[data-rf-item-id="RF-001"] .rf-shot');
    await page.waitForSelector("#lightbox.show");
    await page.keyboard.press("Escape");

    await page.locator('.rf-item[data-rf-item-id="RF-001"] a.sg-badge[data-steady-promoted="IR-052"]').click();
    await page.waitForFunction(() => location.hash === "#IR-052");
    assert.match(await page.locator(".detail-title").first().textContent(), /\S/);

    await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".rf-item");
    await page.evaluate(() => { currentUser = null; njLogout(); njAuthChanged(null); });
    await page.waitForSelector(".rf-item");
    assert.equal(await page.locator("#nj-page .sg-gate").count(), 0);
    assert.ok(await page.locator(".rf-item").count() > 0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    const mobile = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth
    }));
    assert.ok(mobile.scroll <= mobile.client + 1, JSON.stringify(mobile));
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
    server.close();
  }
});

test("v2.20.0 guest and unapproved member stay blocked on controlled modules", { timeout: 120000 }, async () => {
  const pw = loadPlaywright();
  assert.ok(pw, "playwright is required");
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  const memberScript = [
    "window.cloudbase = {",
    "  init() {",
    "    const user = { uid: 'u-member', email: 'member@example.com', nickName: '成员甲' };",
    "    return {",
    "      auth() {",
    "        return {",
    "          getSession: async () => ({ data: { session: { user } } }),",
    "          getUserInfo: async () => ({ user }),",
    "          signOut: async () => {},",
    "          signInWithOAuth: async () => ({ data: {} })",
    "        };",
    "      },",
    "      async callFunction({ name, data }) {",
    "        if (name === 'evolutionApi' && data && (data.action === 'getDashboard' || data.action === 'getEvolutionData')) {",
    "          return { result: { ok: true, authenticated: true, authorized: false, requestStatus: 'none', isAdmin: false } };",
    "        }",
    "        return { result: { ok: true, items: [] } };",
    "      }",
    "    };",
    "  }",
    "};"
  ].join("\n");
  try {
    const guest = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await guest.goto(url + "/?module=steady_good", { waitUntil: "domcontentloaded" });
    await guest.waitForSelector("#steady-panel");
    assert.match(await guest.locator("#steady-panel").innerText(), /此栏目仅对已登录团队成员开放/);
    assert.equal(await guest.locator('.path-tab[data-catalog-path="steady_good"] .path-tab-count').count(), 0);

    await guest.goto(url + "/#rsi", { waitUntil: "domcontentloaded" });
    await guest.waitForSelector(".rsi-gate h1");
    assert.equal((await guest.locator(".rsi-gate h1").textContent()).trim(), "受限访问");
    assert.equal(await guest.locator("[data-rsi-open-intake], [data-rsi-open-drawer]").count(), 0);

    await guest.goto(url + "/#intake", { waitUntil: "domcontentloaded" });
    await guest.waitForTimeout(400);
    assert.equal(await guest.locator("main[aria-label='Intake']").count(), 0);
    assert.doesNotMatch(await guest.locator("body").innerText(), /监管指令|私密喂料台/);

    await guest.goto(url + "/#storm-eye/special", { waitUntil: "domcontentloaded" });
    await guest.waitForSelector(".cu-gate, [data-cu-login]");
    assert.match(await guest.locator("main").innerText(), /此栏目仅对已登录团队成员开放/);
    assert.equal(await guest.locator(".cu-tabs > [data-cu-view='special'] .cu-count").count(), 0);

    await guest.goto(url + "/#storm-eye/WB-004", { waitUntil: "domcontentloaded" });
    await guest.waitForTimeout(500);
    const dox = guest.locator("[data-se-dox-login]");
    if (await dox.count()) assert.match(await dox.first().innerText(), /登录后查看原链/);
    assert.doesNotMatch(await guest.content(), /data-se-dox-open/);
    await guest.close();

    const member = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await member.addInitScript(memberScript);
    await member.goto(url + "/#rsi", { waitUntil: "domcontentloaded" });
    await member.waitForSelector(".rsi-gate h1, [data-rsi-submit-request]", { timeout: 15000 });
    assert.equal((await member.locator(".rsi-gate h1").textContent()).trim(), "受限访问");
    assert.equal(await member.locator("[data-rsi-open-intake]").count(), 0);
    await member.goto(url + "/#intake", { waitUntil: "domcontentloaded" });
    await member.waitForTimeout(600);
    assert.equal(await member.locator("main[aria-label='Intake']").count(), 0);
    assert.equal(await member.locator("[data-rsi-open-intake]").count(), 0);
    await member.close();
  } finally {
    await browser.close();
    server.close();
  }
});
