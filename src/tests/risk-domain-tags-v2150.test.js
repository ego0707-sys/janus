"use strict";

// v2.15.0 风险领域新增「涉文革」标签与双模块筛选回归测试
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
const ORIGINAL = ["涉政","涉军","涉警","历史虚无主义","未成年人网络保护","性别对立","“饭圈”乱象","网络暴力","隐私开盒·PII","AI应用乱象","网络谣言和虚假信息","淫秽色情和低俗信息","宣扬邪教和封建迷信","恶意挑动负面情绪","LGBT","涉稳","涉外","民族宗教","美化纳粹主义","不婚不育","反婚反育"];
const EXPECTED = [...ORIGINAL.slice(0, 4), "涉文革", ...ORIGINAL.slice(4)];
const OS037 = ["涉政", "历史虚无主义", "涉文革", "AI应用乱象"];
const NEW = '[data-risk-filter="涉文革"]';

test("22 risk domain tags preserve the original 21 and place 涉文革 after 历史虚无主义", () => {
  const d = JSON.parse(read("src/risk-tags.json"));
  assert.equal(d.values.length, 22);
  assert.equal(d.values[3], "历史虚无主义");
  assert.equal(d.values[4], "涉文革");
  assert.deepEqual(d.values, EXPECTED);
  assert.deepEqual(d.values.filter((v) => v !== "涉文革"), ORIGINAL);
  assert.match(d.note, /锁定 22 名/);
  for (const f of ["src/template.html", "index.html"]) {
    const m = read(f).match(/const DOMAIN_TAGS = (\[[^\n]*\]);/);
    assert.ok(m, f);
    assert.deepEqual(JSON.parse(m[1]), EXPECTED, f);
  }
});

test("OS-037 has 涉文革 and retains its original domain tags", () => {
  const d = JSON.parse(read("src/risk-tags.json"));
  assert.deepEqual(d.tags["OS-037"].domainTags, OS037);
  for (const f of ["src/clues.json", "ledger.json"]) {
    const c = JSON.parse(read(f)).clues.find((x) => x.id === "OS-037");
    assert.deepEqual(c.domainTags, OS037, f);
  }
});

function layoutIssues() {
  const issues = [];
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) issues.push("horizontal overflow: " + document.documentElement.scrollWidth + " > " + vw);
  const boxes = document.querySelectorAll(".risk-filters");
  for (const box of boxes) {
    const br = box.getBoundingClientRect();
    const els = [...box.querySelectorAll(".risk-filter, .risk-more-toggle")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden";
    });
    const rects = els.map((e) => e.getBoundingClientRect());
    els.forEach((e, i) => {
      const r = rects[i];
      const name = e.textContent.trim();
      if (r.left < br.left - 1 || r.right > br.right + 1) issues.push("filter outside container: " + name);
      if (e.scrollWidth > e.clientWidth + 1) issues.push("filter text clipped: " + name);
      for (let j = i + 1; j < els.length; j++) {
        const q = rects[j];
        const w = Math.min(r.right, q.right) - Math.max(r.left, q.left);
        const h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
        if (w > 1 && h > 1) issues.push("overlapping filters: " + name + " / " + els[j].textContent.trim());
      }
    });
  }
  for (const group of document.querySelectorAll(".risk-badges")) {
    const gr = group.getBoundingClientRect();
    if (!gr.width) continue;
    const badges = [...group.querySelectorAll(".risk-badge")];
    badges.forEach((b) => {
      const r = b.getBoundingClientRect();
      if (r.left < -1 || r.right > vw + 1) issues.push("badge outside viewport: " + b.textContent);
    });
  }
  return issues;
}

test("built index filters 涉文革 in 风险主库 and 境外态势 on desktop and mobile", { timeout: 120000 }, async (t) => {
  const pw = loadPlaywright();
  if (!pw) { t.skip("playwright not installed"); return; }
  const { server, url } = await startStaticServer();
  const browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
  const shots = process.env.JANUS_TAG_SCREENSHOTS;
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1 });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.route("**/*", (route) => route.request().url().startsWith(url) ? route.continue() : route.abort());
      const size = viewport.width;
      const shot = async (name) => {
        if (shots) await page.screenshot({ path: path.join(shots, name + "-" + size + ".png") });
      };
      const checkLayout = async (name) => {
        await page.evaluate(() => document.fonts.ready);
        assert.deepEqual(await page.evaluate(layoutIssues), [], name + " " + size);
      };
      const rows = () => page.locator(".row[data-open]").evaluateAll((els) => els.map((e) => e.getAttribute("data-open")));
      const select = async (tag) => {
        const btn = page.locator('[data-risk-filter="' + tag + '"]');
        if (!(await btn.isVisible())) await page.locator(".risk-more-toggle").click();
        await btn.click();
        assert.equal(await page.locator('[data-risk-filter="' + tag + '"]').getAttribute("aria-pressed"), "true");
      };

      await page.goto(url + "/", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".risk-filters");

      for (const mod of ["risk_main", "overseas"]) {
        await page.goto(url + "/?module=" + mod, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".risk-filters");
        await page.locator('.path-tab[data-catalog-path="' + mod + '"]').first().click();
        await page.waitForFunction((m) => document.querySelector('.path-tab[data-catalog-path="' + m + '"]')?.getAttribute("aria-selected") === "true", mod);

        const moduleData = await page.evaluate((m) => CLUES.filter((c) => c.module === m).map((c) => ({ id: c.id, domainTags: c.domainTags || [] })), mod);
        const expected = moduleData.filter((c) => c.domainTags.includes("涉文革")).map((c) => c.id);
        if (mod === "overseas") assert.ok(expected.includes("OS-037"));
        const labels = await page.locator(".risk-filters [data-risk-filter]").evaluateAll((els) => els.map((e) => e.getAttribute("data-risk-filter")));
        assert.deepEqual(labels.slice(1, -1), EXPECTED, mod);
        assert.equal(labels[0], "all");
        assert.equal(Number(await page.locator(NEW + " .risk-filter-count").textContent()), expected.length);
        await checkLayout(mod + " default");

        const toggle = page.locator(".risk-more-toggle");
        if (await toggle.isVisible()) {
          if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
          await page.waitForSelector(NEW, { state: "visible" });
        }
        assert.ok(await page.locator(NEW).isVisible(), mod);
        await checkLayout(mod + " expanded");
        await page.locator(".risk-filters").scrollIntoViewIfNeeded();
        await shot(mod + "-filters");

        await select("涉文革");
        if (expected.length) {
          assert.deepEqual((await rows()).sort(), expected.slice(0, 20).sort());
          for (const id of await rows()) {
            assert.ok((await page.locator('.row[data-open="' + id + '"] .risk-badge').allTextContents()).includes("涉文革"));
          }
        } else {
          assert.deepEqual(await rows(), []);
          assert.equal((await page.locator(".empty").first().textContent()).trim(), "没有匹配的记录");
        }
        await checkLayout(mod + " filtered");
        await shot(mod + "-filtered");

        await select("历史虚无主义");
        const history = await rows();
        const historyIds = moduleData.filter((c) => c.domainTags.includes("历史虚无主义")).map((c) => c.id);
        assert.equal(history.length, Math.min(20, historyIds.length), mod + " historical nihilism remains available");
        for (const id of history) {
          const c = moduleData.find((x) => x.id === id);
          assert.ok(c && c.domainTags.includes("历史虚无主义"));
        }
        await select("all");
        assert.equal((await rows()).length, Math.min(20, moduleData.length));

        if (mod === "risk_main" && expected.length === 0) {
          // 主库当前没有涉文革条目；仅在浏览器内存中补标一条，验证正向筛选。
          const id = moduleData[0].id;
          await page.evaluate((id) => {
            const c = CLUES.find((x) => x.id === id);
            c.domainTags = DOMAIN_TAGS.filter((tag) => tag === "涉文革" || c.domainTags.includes(tag));
            render();
          }, id);
          await page.waitForSelector(".risk-filters");
          assert.equal(Number(await page.locator(NEW + " .risk-filter-count").textContent()), 1);
          await select("涉文革");
          assert.deepEqual(await rows(), [id]);
          assert.ok((await page.locator('.row[data-open="' + id + '"] .risk-badge').allTextContents()).includes("涉文革"));
          await page.locator('.row[data-open="' + id + '"] .row-title').click();
          await page.waitForSelector(".detail-idline");
          assert.ok((await page.locator(".detail-idline .risk-badge").allTextContents()).includes("涉文革"));
          await checkLayout("main tagged detail");
        }
      }

      await page.goto(url + "/?module=overseas", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".risk-filters");
      await select("涉文革");
      const card = page.locator('.row[data-open="OS-037"]');
      assert.deepEqual(await card.locator(".risk-badge").allTextContents(), OS037);
      assert.ok(await card.locator(".risk-point").count() > 0);
      assert.ok(await card.locator(".plat svg, .plat").count() > 0);
      await card.locator(".row-title").click();
      await page.waitForSelector(".detail-idline");
      assert.equal((await page.locator(".detail-id").textContent()).trim(), "OS-037");
      assert.deepEqual(await page.locator(".detail-idline .risk-badge").allTextContents(), OS037);
      await checkLayout("OS-037 detail");
      await shot("OS-037-detail");
      assert.equal((await page.locator(".site-version").textContent()).trim(), "v" + read("VERSION").trim());
      assert.deepEqual(errors, [], "page errors");
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
