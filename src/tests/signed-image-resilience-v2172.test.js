"use strict";

// v2.17.2 受控临时签名图：过期前静默续期、加载失败自动重拉、防请求风暴、失败占位、窄屏与桌面不溢出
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

function signed(base, file, sign, expireSec) {
  return base + file + "?sign=" + sign + "&t=" + expireSec;
}

test("v2.17.2 static: version, shared signed-url helpers, capture error listener, no inline onerror", () => {
  assert.equal(read("VERSION").trim(), "2.20.0");
  const tpl = read("src/template.html");
  const built = read("index.html");
  for (const [name, html] of [["src/template.html", tpl], ["index.html", built]]) {
    assert.match(html, /function parseSignedUrlExpireMs\(url\)/, name);
    assert.match(html, /function isSignedUrlExpiringSoon\(url, marginMs\)/, name);
    assert.match(html, /document\.addEventListener\("error", function \(e\) \{[\s\S]*?data-signed-img/, name);
    assert.match(html, /data-signed-img="steady"/, name);
    assert.match(html, /data-signed-img="redflag"/, name);
    assert.match(html, /图片暂时无法显示/, name);
    assert.match(html, /重新加载/, name);
    assert.doesNotMatch(html, /<img[^>]+onerror=/i, name + ": no inline onerror");
    if (name === "index.html") assert.match(html, /<span class="site-version">v2\.20\.0<\/span>/, name);
    else assert.match(html, /<span class="site-version">v__SITE_VERSION__<\/span>/, name);
  }
});

async function openSteady(browser, url, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const imageHits = [];
  await page.route("**/*", (route) => {
    const reqUrl = route.request().url();
    if (!reqUrl.startsWith(url)) return route.abort();
    const u = new URL(reqUrl);
    if (u.searchParams.get("sign")) {
      imageHits.push(reqUrl);
      if (u.searchParams.get("sign") === "expired" || u.searchParams.get("sign") === "dead") {
        return route.fulfill({ status: 403, contentType: "text/plain", body: "expired" });
      }
    }
    return route.continue();
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url + "/?module=steady_good", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#steady-panel");
  return { context, page, imageHits, errors };
}

async function loginSteady(page, items) {
  await page.evaluate((rows) => {
    window.__steadyListCalls = 0;
    window.__steadyRows = rows;
    callFn = async (name, data) => {
      if (name === "steadySeedsApi" && data && data.action === "list") {
        window.__steadyListCalls += 1;
        return { ok: true, items: window.__steadyRows, meta: { count: window.__steadyRows.length } };
      }
      if (name === "steadySeedsApi" && data && data.action === "meta") {
        return { ok: true, count: window.__steadyRows.length, updatedAtMs: 1, latestId: "" };
      }
      return { ok: true, items: [], feeds: [], posts: [], methods: [] };
    };
    currentUser = { uid: "signed-test-user", email: "tester@janus.local", anonymous: false };
    steadyState.unauthorized = false;
    const original = callFn;
    callFn = async (name, data) => {
      if (window.__nextRows && name === "steadySeedsApi" && data && data.action === "list" && window.__steadyListCalls >= 1) {
        window.__steadyRows = window.__nextRows;
      }
      return original(name, data);
    };
    return loadSteadyList(true);
  }, items);
  await page.waitForSelector("#steady-panel .sg-card");
}

function steadyRows(base, sign, expireSec, count) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: "SEED-SIGNED-" + (count - i),
      sgCode: "SG-" + String(200 - i).padStart(3, "0"),
      title: "签名图样本 " + (i + 1),
      note: "用于核对受控配图加载。",
      platform: "小红书",
      discoveredAt: "2027-01-02 09:00",
      keywords: ["样本"],
      rawImages: [{ tempUrl: signed(base, "/media/favicon-64.png", sign, expireSec) }],
    });
  }
  return rows;
}

async function imgState(page, selector) {
  return page.$$eval(selector, (imgs) => imgs.map((img) => ({
    src: img.getAttribute("src") || "",
    ok: img.complete && img.naturalWidth > 0,
    hidden: img.classList.contains("is-signed-failed"),
    fallback: !!(img.parentElement && img.parentElement.querySelector(".signed-img-fallback")),
  })));
}

test("v2.17.2 browser: signed images load, 403 heals once, repeated failure shows placeholder, expiry refreshes before view", async (t) => {
  const pw = loadPlaywright();
  if (!pw) { t.skip("playwright not installed"); return; }
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  try {
    const future = Math.floor(Date.now() / 1000) + 40 * 60;
    const expired = Math.floor(Date.now() / 1000) - 30;

    // 1. 正常加载
    {
      const { context, page, errors } = await openSteady(browser, url, { width: 1440, height: 900 });
      await loginSteady(page, steadyRows(url, "fresh", future, 3));
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll("#steady-panel img[data-signed-img='steady']")];
        return imgs.length === 3 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      });
      const state = await imgState(page, "#steady-panel img[data-signed-img='steady']");
      assert.equal(state.length, 3);
      assert.ok(state.every((s) => s.ok && !s.fallback));
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 2. 多张同时 403：只刷新 1 次，随后恢复
    {
      const { context, page } = await openSteady(browser, url, { width: 1440, height: 900 });
      const bad = steadyRows(url, "expired", expired, 4);
      const good = steadyRows(url, "fresh", future, 4);
      await page.evaluate((rows) => { window.__nextRows = rows; }, good);
      await page.evaluate(() => {
        window.__healAfterFirst = true;
      });
      await loginSteady(page, bad);
      await page.evaluate(() => {
        const original = callFn;
        callFn = async (name, data) => {
          if (window.__healAfterFirst && name === "steadySeedsApi" && data && data.action === "list" && window.__steadyListCalls >= 1) {
            window.__steadyRows = window.__nextRows;
          }
          return original(name, data);
        };
      });
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll("#steady-panel img[data-signed-img='steady']")];
        return imgs.length === 4 && imgs.every((img) => img.complete && img.naturalWidth > 0 && (img.getAttribute("src") || "").includes("sign=fresh"));
      }, null, { timeout: 8000 });
      const calls = await page.evaluate(() => window.__steadyListCalls);
      assert.equal(calls, 2, "initial list plus exactly one heal refresh, got " + calls);
      const cards = await page.locator("#steady-panel .sg-card").count();
      assert.equal(cards, 4);
      const pageNo = await page.evaluate(() => catalogPagination[MOD_STEADY].page);
      assert.equal(pageNo, 1);
      await context.close();
    }

    // 3. 刷新后仍失败：占位 + 重新加载，不露裂图
    {
      const { context, page } = await openSteady(browser, url, { width: 1440, height: 900 });
      await loginSteady(page, steadyRows(url, "dead", expired, 2));
      await page.waitForFunction(() => document.querySelectorAll("#steady-panel .signed-img-fallback").length === 2, null, { timeout: 8000 });
      const state = await imgState(page, "#steady-panel img[data-signed-img='steady']");
      assert.ok(state.every((s) => s.hidden && s.fallback));
      const labels = await page.$$eval("#steady-panel .signed-img-fallback", (nodes) => nodes.map((n) => n.textContent.replace(/\s+/g, "")));
      assert.ok(labels.every((t) => t.includes("图片暂时无法显示") && t.includes("重新加载")));
      const visibleBroken = await page.$$eval("#steady-panel img[data-signed-img='steady']", (imgs) => imgs.filter((img) => getComputedStyle(img).visibility !== "hidden").length);
      assert.equal(visibleBroken, 0);
      await context.close();
    }

    // 4. 已过期 ?t=：切回前台、点查看大图时主动静默刷新
    {
      const { context, page } = await openSteady(browser, url, { width: 1440, height: 900 });
      await loginSteady(page, steadyRows(url, "fresh", expired, 2));
      await page.evaluate((rows) => {
        window.__nextRows = rows;
        const original = callFn;
        callFn = async (name, data) => {
          const res = await original(name, data);
          if (name === "steadySeedsApi" && data && data.action === "list" && window.__steadyListCalls >= 2) {
            window.__steadyRows = window.__nextRows;
            return { ok: true, items: window.__nextRows, meta: { count: window.__nextRows.length } };
          }
          return res;
        };
      }, steadyRows(url, "renewed", future, 2));
      const before = await page.evaluate(() => window.__steadyListCalls);
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.waitForFunction((n) => window.__steadyListCalls > n, before, { timeout: 5000 });
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll("#steady-panel img[data-signed-img='steady']")];
        return imgs.length === 2 && imgs.every((img) => (img.getAttribute("src") || "").includes("sign=renewed"));
      });
      const stillThere = await page.locator("#steady-panel .sg-card").count();
      assert.equal(stillThere, 2);

      // 再把当前链接改成即将过期，点查看大图应先刷新
      await page.evaluate((rows) => {
        steadyState.items.forEach((item, i) => {
          item.rawImages[0].tempUrl = rows[i].rawImages[0].tempUrl;
        });
        window.__steadyRows = rows;
        renderSteadyPanel();
      }, steadyRows(url, "soon", Math.floor(Date.now() / 1000) + 30, 2));
      const beforeOpen = await page.evaluate(() => window.__steadyListCalls);
      await page.evaluate((rows) => { window.__nextRows = rows; }, steadyRows(url, "lightbox", future, 2));
      await page.click("#steady-panel [data-steady-img]");
      await page.waitForSelector("#lightbox.show", { timeout: 5000 });
      const afterOpen = await page.evaluate(() => window.__steadyListCalls);
      assert.ok(afterOpen > beforeOpen, "opening large image refreshes expiring signed url");
      const lb = await page.locator("#lightbox img").getAttribute("src");
      assert.match(lb || "", /sign=lightbox/);
      await context.close();
    }

    // 5. 插红旗：403 后自动重拉并恢复
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.route("**/*", (route) => {
        const reqUrl = route.request().url();
        if (!reqUrl.startsWith(url)) return route.abort();
        const u = new URL(reqUrl);
        if (u.searchParams.get("sign") === "expired") return route.fulfill({ status: 403, contentType: "text/plain", body: "expired" });
        return route.continue();
      });
      await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#nj-page");
      const bad = signed(url, "/media/favicon-64.png", "expired", expired);
      const good = signed(url, "/media/favicon-64.png", "fresh", future);
      await page.evaluate(async ({ bad, good }) => {
        window.__rfCalls = 0;
        window.__rfGood = good;
        njFetchPublicGraph = async () => {
          window.__rfCalls += 1;
          const src = window.__rfCalls >= 2 ? window.__rfGood : bad;
          return {
            ok: true,
            schemaVersion: "3.0",
            windowLabel: "近 7 天 · 北京时间",
            items: [{
              id: "RF-001",
              category: "虚假造谣",
              tactics: [],
              platform: "抖音",
              group: "外卖配送员",
              discoveredAt: "2027-01-01 09:42",
              title: "签名图样本",
              summary: "用于核对受控配图。",
              brief: "签名图样本。",
              image: { tempUrl: src, alt: "RF-001 脱敏原图" },
            }],
          };
        };
        currentUser = { uid: "signed-rf-user", email: "tester@janus.local", anonymous: false };
        await njLoad(false);
      }, { bad, good });
      await page.waitForFunction(() => {
        const img = document.querySelector("img[data-signed-img='redflag']");
        return img && img.complete && img.naturalWidth > 0 && (img.getAttribute("src") || "").includes("sign=fresh");
      }, null, { timeout: 8000 });
      const rfCalls = await page.evaluate(() => window.__rfCalls);
      assert.equal(rfCalls, 2, "redflag heal refresh once, got " + rfCalls);
      await context.close();
    }

    // 5b. 未登录访客：插红旗 403 后经公开只读接口静默恢复
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.route("**/*", (route) => {
        const reqUrl = route.request().url();
        if (!reqUrl.startsWith(url)) return route.abort();
        const u = new URL(reqUrl);
        if (u.searchParams.get("sign") === "expired") return route.fulfill({ status: 403, contentType: "text/plain", body: "expired" });
        return route.continue();
      });
      await page.goto(url + "/#new-employment", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#nj-page");
      const bad = signed(url, "/media/favicon-64.png", "expired", expired);
      const good = signed(url, "/media/favicon-64.png", "fresh", future);
      await page.evaluate(({ bad, good }) => {
        window.__rfGuestCalls = 0;
        window.__rfGood = good;
        currentUser = null;
        njFetchPublicGraph = async () => {
          window.__rfGuestCalls += 1;
          const src = window.__rfGuestCalls >= 2 ? window.__rfGood : bad;
          return {
            ok: true,
            schemaVersion: "3.0",
            windowLabel: "近 7 天 · 北京时间",
            items: [{
              id: "RF-001",
              category: "虚假造谣",
              tactics: [],
              platform: "抖音",
              group: "外卖配送员",
              discoveredAt: "2027-01-01 09:42",
              title: "访客签名图样本",
              image: { tempUrl: src, alt: "RF-001 脱敏原图" },
            }],
          };
        };
        return njLoad(false);
      }, { bad, good });
      await page.waitForFunction(() => {
        const img = document.querySelector("img[data-signed-img='redflag']");
        return img && img.complete && img.naturalWidth > 0 && (img.getAttribute("src") || "").includes("sign=fresh");
      }, null, { timeout: 8000 });
      assert.equal(await page.evaluate(() => !currentUser), true);
      assert.equal(await page.locator("#nj-page .sg-gate").count(), 0);
      const rfGuestCalls = await page.evaluate(() => window.__rfGuestCalls);
      assert.equal(rfGuestCalls, 2, "guest redflag heal refresh once, got " + rfGuestCalls);
      await context.close();
    }

    // 6. 390px 与 1440px 不横向溢出
    for (const width of [390, 1440]) {
      const { context, page } = await openSteady(browser, url, { width, height: 844 });
      await loginSteady(page, steadyRows(url, "dead", expired, 2));
      await page.waitForFunction(() => document.querySelectorAll("#steady-panel .signed-img-fallback").length >= 1, null, { timeout: 8000 });
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
        card: Math.max(0, ...[...document.querySelectorAll("#steady-panel .sg-card")].map((el) => el.getBoundingClientRect().right)),
      }));
      assert.ok(overflow.scroll <= overflow.client + 1, width + "px horizontal overflow " + JSON.stringify(overflow));
      assert.ok(overflow.card <= width + 1, width + "px card exceeds viewport " + JSON.stringify(overflow));
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});
