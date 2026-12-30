"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function stormData(file) {
  const text = read(file);
  if (file.endsWith(".json")) return JSON.parse(text);
  const marker = "const STORM_EYE_RAW = ";
  const start = text.indexOf(marker);
  assert.ok(start >= 0, file);
  const line = text.slice(start + marker.length, text.indexOf("\n", start)).trim();
  return JSON.parse(line.endsWith(";") ? line.slice(0, -1) : line);
}

const HOSTS = {
  X: ["x.com", "twitter.com"],
  微博: ["weibo.com", "weibo.cn"],
  抖音: ["douyin.com", "iesdouyin.com"],
  小红书: ["xiaohongshu.com", "xhslink.com"],
  贴吧: ["tieba.baidu.com"],
  哔哩哔哩: ["bilibili.com", "b23.tv"],
  快手: ["kuaishou.com", "kuaishou.cn", "gifshow.com"],
  Telegram: ["t.me", "telegram.me", "telegram.org"],
  YouTube: ["youtube.com", "youtu.be"],
  知乎: ["zhihu.com"],
  微信视频号: ["channels.weixin.qq.com"],
  Facebook: ["facebook.com", "fb.com", "fb.watch"],
  Instagram: ["instagram.com"],
  Reddit: ["reddit.com", "redd.it"],
  Threads: ["threads.net", "threads.com"],
  豆包: ["doubao.com"],
};

function hostPlatform(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ""); } catch { return ""; }
  let best = "", length = -1;
  for (const [platform, hosts] of Object.entries(HOSTS)) {
    for (const h of hosts) {
      if ((host === h || host.endsWith("." + h)) && h.length > length) {
        best = platform;
        length = h.length;
      }
    }
  }
  return best;
}

function evidenceProblems(items) {
  const problems = [];
  for (const item of items || []) {
    for (const [idx, s] of (Array.isArray(item.doxxing_samples) ? item.doxxing_samples : []).entries()) {
      const where = item.id + " doxxing_samples[" + idx + "]";
      if (!s || typeof s !== "object") { problems.push(where + ": invalid sample"); continue; }
      if (Object.prototype.hasOwnProperty.call(s, "url") || /https?:\/\//i.test(JSON.stringify(s))) {
        problems.push(where + ": public doxxing link");
      }
      if (!s.sampleId) problems.push(where + ": missing sampleId");
    }
    if (item.abuse_samples === undefined) continue;
    if (!Array.isArray(item.abuse_samples)) {
      problems.push(item.id + ": abuse_samples must be an array");
      continue;
    }
    item.abuse_samples.forEach((s, idx) => {
      const where = item.id + " abuse_samples[" + idx + "]";
      if (!s || typeof s !== "object" || Array.isArray(s)) { problems.push(where + ": invalid sample"); return; }
      if (typeof s.platform !== "string" || !s.platform.trim()) problems.push(where + ": platform missing");
      if (typeof s.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) problems.push(where + ": invalid date");
      if (typeof s.note !== "string" || !s.note.trim()) problems.push(where + ": note missing");
      if (typeof s.image !== "string" || !/^media\/storm-eye\/[^/\\?#]+\.(png|jpe?g|webp)$/i.test(s.image)) {
        problems.push(where + ": invalid image");
      }
      if (String(s.sampleId || "").trim()) {
        if (typeof s.sampleId !== "string") problems.push(where + ": invalid sampleId");
        if (Object.prototype.hasOwnProperty.call(s, "url") || /https?:\/\//i.test(JSON.stringify(s))) {
          problems.push(where + ": protected abuse sample contains public link");
        }
      } else if (s.url !== undefined && s.url !== null && s.url !== "") {
        if (typeof s.url !== "string" || !/^https?:\/\/[^/?#\s]+/i.test(s.url)) {
          problems.push(where + ": invalid url");
        } else {
          const actual = hostPlatform(s.url);
          if ((HOSTS[s.platform] || actual) && actual !== s.platform) {
            problems.push(where + ": platform does not match url");
          }
        }
      }
    });
  }
  return problems;
}

const IMG1 = "media/storm-eye/wb-009-doxx-portrait.png";
const IMG2 = "media/storm-eye/wb-009-doxx-2.png";
const publicAbuse = () => ({
  platform: "微博", date: "2026-12-30", note: "评论区出现集中辱骂",
  image: "media/storm-eye/WB-900-abuse-1.png", url: "https://weibo.com/test/public?a=1&b=2",
});
const privateAbuse = () => ({
  platform: "哔哩哔哩", date: "2026-12-30", note: "另一条评论呼吁扩散个人信息",
  image: "media/storm-eye/WB-900-abuse-2.png", sampleId: "WB-900-abuse-2",
});

function runBuildGuard(data) {
  const source = read("src/build.py");
  const start = source.indexOf("    # 公开网暴言论链接可直接展示；");
  const end = source.indexOf('    if "__STORM_EYE__" in html:', start);
  assert.ok(start >= 0 && end > start);
  const code = "import json, re, sys\nstorm_eye=json.load(sys.stdin)\nexec(compile(" +
    JSON.stringify(source.slice(start, end).replace(/^    /gm, "")) + ", 'build-guard', 'exec'))\n";
  return spawnSync("python3", ["-c", code], { input: JSON.stringify(data), encoding: "utf8" });
}

test("v2.11.2 optional abuse samples allow public links while protecting doxxing and controlled links", () => {
  for (const file of ["src/storm-eye.json", "index.html"]) {
    assert.deepEqual(evidenceProblems(stormData(file).items), [], file);
  }
  assert.deepEqual(stormData("index.html"), stormData("src/storm-eye.json"));

  const dox = { platform: "X", date: "2026-12-30", sampleId: "WB-900-1", image: IMG1, leaked_fields: ["真实姓名"] };
  const good = { id: "WB-900", doxxing_samples: [dox], abuse_samples: [publicAbuse(), privateAbuse()] };
  assert.deepEqual(evidenceProblems([good]), []);
  assert.deepEqual(evidenceProblems([{ id: "WB-901" }]), []);
  const built = runBuildGuard({ items: [good, { id: "WB-901" }] });
  assert.equal(built.status, 0, built.stderr);

  const badCases = [
    { id: "WB-900", doxxing_samples: [{ ...dox, url: "https://x.com/test/status/1" }], abuse_samples: [publicAbuse()] },
    { id: "WB-900", doxxing_samples: [{ ...dox, note: "https://x.com/test/status/1" }] },
    { id: "WB-900", doxxing_samples: [{ platform: "X", url: "https://x.com/test/status/1" }] },
    { id: "WB-900", abuse_samples: [{ ...privateAbuse(), url: "https://www.bilibili.com/video/test" }] },
    { id: "WB-900", abuse_samples: [{ ...publicAbuse(), url: "javascript:alert(1)" }] },
    { id: "WB-900", abuse_samples: "invalid" },
  ];
  for (const bad of badCases) {
    if (!bad.abuse_samples || bad.abuse_samples !== "invalid") assert.ok(evidenceProblems([bad]).length > 0);
    assert.notEqual(runBuildGuard({ items: [bad] }).status, 0, JSON.stringify(bad));
  }
  assert.ok(evidenceProblems([{ id: "WB-900", abuse_samples: "invalid" }]).length > 0);
  assert.ok(evidenceProblems([{ id: "WB-900", abuse_samples: [{ ...publicAbuse(), url: "https://x.com/test/status/1" }] }]).length > 0);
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
      if (c.startsWith("file:") && !fs.existsSync(fileURLToPath(c))) continue;
      return await import(c);
    } catch (err) {}
  }
  throw new Error("Playwright is required for storm-eye abuse browser tests");
}

test("v2.11.2 storm-eye detail renders abuse evidence, logos, lightbox and protected links", { timeout: 120000 }, async (t) => {
  const pw = await loadPlaywright();
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff" };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://localhost");
    let file = path.join(ROOT, decodeURIComponent(u.pathname));
    if (u.pathname === "/") file = path.join(ROOT, "index.html");
    if (u.pathname === "/media/storm-eye/WB-900-abuse-1.png") file = path.join(ROOT, IMG1);
    if (u.pathname === "/media/storm-eye/WB-900-abuse-2.png") file = path.join(ROOT, IMG2);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  let browser, page;

  async function open() {
    if (page) await page.context().close();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
    await ctx.route(/^https?:/, (r) => r.request().url().startsWith(base) ? r.continue() : r.abort());
    page = await ctx.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.__errors = errors;
    await page.goto(base + "/index.html#storm-eye/WB-900");
    await page.waitForSelector("#app");
    await page.waitForFunction(() => typeof renderStormEyeDetail === "function" && !!document.querySelector("#app header"));
    await page.evaluate(() => {
      window.__mock = { calls: [], logins: 0, gallery: [], fail: false, links: {
        "WB-900-1": "https://example.com/controlled-dox",
        "WB-900-abuse-2": "https://example.com/controlled-abuse",
      } };
      cbApp = {
        async callFunction({ name, data }) {
          const m = window.__mock;
          m.calls.push({ name, data });
          if (data.action === "stormEyeLinks") {
            if (m.fail) { m.fail = false; throw new Error("test failure"); }
            return { result: { ok: true, links: m.links } };
          }
          return { result: { ok: true, items: [], links: {}, posts: [], methods: [], count: 0 } };
        },
        auth() { return { async signInWithOAuth() { return { data: {} }; }, async signOut() {} }; },
      };
      openLogin = function () { window.__mock.logins++; };
      const originalGallery = window.openLightboxGallery;
      window.openLightboxGallery = function (items, index, label) {
        window.__mock.gallery.push({ items, index, label });
        return originalGallery(items, index, label);
      };
      const notice = document.getElementById("update-notice");
      if (notice) { notice.hidden = true; notice.style.display = "none"; }
    });
  }

  async function show(fields) {
    await page.evaluate((fields) => {
      const baseItem = structuredClone(STORM_EYE_RAW.items[0]);
      delete baseItem.doxxing_samples;
      delete baseItem.abuse_samples;
      const item = Object.assign(baseItem, { id: "WB-900", stage: "围攻起势" }, fields);
      window.STORM_EYE_DATA = { items: [item] };
      history.replaceState(null, "", "/index.html#storm-eye/WB-900");
      renderStormEyeDetail("WB-900");
    }, fields);
  }
  const dox = () => ({ platform: "X", date: "2026-12-28", sampleId: "WB-900-1", image: IMG1, leaked_fields: ["真实姓名"], note: "开盒说明不改变原有展示" });
  const evidence = () => page.evaluate(() => [...document.querySelectorAll("main.wb-detail > section.se-dox")].map((s) => ({
    title: s.querySelector("h2").textContent,
    images: [...s.querySelectorAll("img")].map((i) => i.getAttribute("src")),
  })));
  const linkCalls = () => page.evaluate(() => window.__mock.calls.filter((c) => c.data.action === "stormEyeLinks"));

  try {
    const executablePath = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
    browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });

    await t.test("A: doxxing only preserves existing section and login-only links", async () => {
      await open();
      const settleEvidence = async () => {
        await page.waitForFunction(() => [...document.querySelectorAll("main.wb-detail > section.se-dox img")].every((img) => img.complete));
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          window.__alignPlatformMarks?.();
          seFitEvidenceGrids();
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          window.__alignPlatformMarks?.();
          seFitEvidenceGrids();
        });
      };
      await show({ doxxing_samples: [dox()], stage: "已开盒" });
      await settleEvidence();
      const original = await page.locator("main.wb-detail > section.se-dox").evaluate((e) => e.outerHTML);
      await show({ doxxing_samples: [dox()], abuse_samples: [], stage: "已开盒" });
      await settleEvidence();
      assert.equal(await page.locator("main.wb-detail > section.se-dox").evaluate((e) => e.outerHTML), original);
      assert.deepEqual(await evidence(), [{ title: "开盒样本", images: [IMG1] }]);
      assert.match(original, /登录后查看原链/);
      assert.equal(original.includes("开盒说明不改变原有展示"), false);
      assert.equal((await linkCalls()).length, 0);
      await page.locator(".se-dox-shot").click();
      assert.equal(await page.evaluate(() => window.__mock.gallery.at(-1).label), "开盒样本");
      assert.deepEqual(page.__errors, []);
    });

    await t.test("B: abuse only renders public and protected cards in the same position", async () => {
      await open();
      await show({ abuse_samples: [publicAbuse()] });
      assert.deepEqual(await evidence(), [{ title: "网暴言论", images: ["media/storm-eye/WB-900-abuse-1.png"] }]);
      assert.equal((await linkCalls()).length, 0);
      assert.equal(await page.locator("main.wb-detail .stg.st-dox").count(), 0);

      await show({ doxxing_samples: [], abuse_samples: [publicAbuse(), privateAbuse()] });
      assert.deepEqual(await evidence(), [{ title: "网暴言论", images: ["media/storm-eye/WB-900-abuse-1.png", "media/storm-eye/WB-900-abuse-2.png"] }]);
      assert.deepEqual(await page.evaluate(() => {
        const s = document.querySelector("main.wb-detail > .se-abuse");
        return [s.previousElementSibling.querySelector("h2").textContent, s.nextElementSibling.querySelector("h2").textContent];
      }), ["事件简述", "扩散时间线"]);
      const cards = page.locator(".se-abuse > .se-dox-grid > .se-dox-card");
      assert.equal(await cards.count(), 2);
      for (const platform of ["哔哩哔哩", "微博", "抖音", "小红书", "X"]) {
        const logo = await page.evaluate((p) => {
          const template = document.createElement("template");
          template.innerHTML = seAbuseHtml({ id: "WB-900", abuse_samples: [{ platform: p, date: "2026-12-30", note: "评论区出现辱骂", image: "media/storm-eye/WB-900-abuse-1.png" }] });
          const svg = template.content.querySelector(".pcap .plat > svg");
          return svg ? { viewBox: svg.getAttribute("viewBox"), shapes: svg.children.length } : null;
        }, platform);
        assert.ok(logo && logo.viewBox && logo.shapes, platform + " has vector logo");
      }
      assert.equal(await cards.locator(".pcap .plat > svg").count(), 2);
      assert.equal(await cards.nth(0).locator(".se-dox-time").textContent(), "2026-12-30");
      assert.equal(await cards.nth(0).locator(".se-abuse-note").count(), 0);
      assert.equal(await cards.nth(0).locator(".se-dox-shot").getAttribute("data-se-evidence-note"), "评论区出现集中辱骂");
      const link = cards.nth(0).locator(".se-dox-act a");
      assert.equal(await link.textContent(), "原帖 ↗");
      assert.equal(await link.getAttribute("href"), publicAbuse().url);
      assert.equal(await link.getAttribute("target"), "_blank");
      assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
      assert.equal(await cards.nth(1).locator("[data-se-dox-login]").count(), 1);
      assert.equal((await linkCalls()).length, 0);
      await cards.nth(1).locator("[data-se-dox-login]").click();
      assert.equal(await page.evaluate(() => window.__mock.logins), 1);

      await cards.nth(1).locator(".se-dox-shot").click();
      const gallery = await page.evaluate(() => window.__mock.gallery.at(-1));
      assert.equal(gallery.label, "网暴言论");
      assert.equal(gallery.index, 1);
      assert.deepEqual(gallery.items.map((x) => x.src), ["media/storm-eye/WB-900-abuse-1.png", "media/storm-eye/WB-900-abuse-2.png"]);
      assert.equal(await page.locator(".show img").count() > 0, true);
      await page.keyboard.press("Escape");

      await page.evaluate(async () => {
        window.__mock.fail = true;
        await handleUser({ uid: "team-1", displayName: "团队成员" });
      });
      await show({ abuse_samples: [publicAbuse(), privateAbuse()] });
      await cards.nth(1).locator("[data-se-dox-retry]").click();
      await page.waitForSelector('.se-abuse a[href="https://example.com/controlled-abuse"]');
      const calls = await linkCalls();
      assert.ok(calls.length >= 2);
      for (const c of calls) assert.deepEqual(c, { name: "steadySeedsApi", data: { action: "stormEyeLinks", eventId: "WB-900" } });
      assert.equal(await cards.nth(1).locator(".se-dox-act a").getAttribute("rel"), "noopener noreferrer");
      assert.equal(await cards.nth(0).locator(".se-dox-act a").getAttribute("href"), publicAbuse().url);

      await page.evaluate(async () => { await handleUser(null); });
      assert.equal(await cards.nth(1).locator("a").count(), 0);
      assert.equal(await cards.nth(1).locator("[data-se-dox-login]").count(), 1);
      assert.equal(await cards.nth(0).locator(".se-dox-act a").textContent(), "原帖 ↗");
      assert.deepEqual(page.__errors, []);
    });

    await t.test("logged-in detail automatically loads abuse-only controlled links", async () => {
      await open();
      await page.evaluate(async () => { await handleUser({ uid: "team-1", displayName: "团队成员" }); });
      await show({ abuse_samples: [privateAbuse()] });
      await page.waitForSelector('.se-abuse a[href="https://example.com/controlled-abuse"]');
      assert.equal((await linkCalls()).length, 1);
      assert.deepEqual(page.__errors, []);
    });

    await t.test("C: both kinds render as separate adjacent sections", async () => {
      await open();
      await show({ doxxing_samples: [dox()], abuse_samples: [publicAbuse(), privateAbuse()], stage: "已开盒" });
      assert.deepEqual(await evidence(), [
        { title: "开盒样本", images: [IMG1] },
        { title: "网暴言论", images: ["media/storm-eye/WB-900-abuse-1.png", "media/storm-eye/WB-900-abuse-2.png"] },
      ]);
      assert.equal(await page.evaluate(() => document.querySelector("main.wb-detail > .se-abuse").previousElementSibling.querySelector("h2").textContent), "开盒样本");
      await page.locator(".se-abuse .se-dox-shot").first().click();
      const g = await page.evaluate(() => window.__mock.gallery.at(-1));
      assert.equal(g.label, "网暴言论");
      assert.equal(g.items.length, 2);
      await page.keyboard.press("Escape");
      await page.evaluate(async () => { await handleUser({ uid: "team-1", displayName: "团队成员" }); });
      await page.waitForSelector('main.wb-detail a[href="https://example.com/controlled-dox"]');
      assert.equal(await page.locator('.se-abuse a[href="https://example.com/controlled-abuse"]').count(), 1);
      assert.equal(await page.locator('.se-abuse a[href="https://example.com/controlled-dox"]').count(), 0);
      assert.deepEqual(page.__errors, []);
    });

    await t.test("D: no samples renders no evidence section", async () => {
      await open();
      for (const fields of [{}, { doxxing_samples: [] }, { abuse_samples: [] }, { doxxing_samples: [], abuse_samples: [] }]) {
        await show(fields);
        assert.equal(await page.locator("main.wb-detail .se-dox").count(), 0);
      }
      assert.equal((await linkCalls()).length, 0);
      assert.deepEqual(page.__errors, []);
    });

    await t.test("unsafe links, conflicting controlled links and markup are handled safely", async () => {
      await open();
      const samples = ["javascript:alert(1)", "data:text/html,test", "//example.com/test"].map((url) => ({ ...publicAbuse(), url }));
      samples.push({ ...privateAbuse(), url: "https://example.com/must-not-appear", note: '<img src=x onerror="alert(1)"> 微博出现辱骂' });
      samples.push({ platform: "抖音", date: "2026-12-30", note: "没有链接", image: "media/storm-eye/WB-900-abuse-1.png" });
      await show({ abuse_samples: samples });
      const section = page.locator(".se-abuse");
      assert.equal(await section.locator("a").count(), 0);
      assert.equal((await section.innerHTML()).includes("must-not-appear"), false);
      assert.equal(await section.locator("[data-se-dox-login]").count(), 1);
      assert.equal(await section.locator(".se-abuse-note").count(), 0);
      assert.equal(await section.locator('img[src="x"]').count(), 0);
      assert.match(await section.locator(".se-dox-shot").nth(3).getAttribute("data-se-evidence-note"), /<img src=x/);
      assert.match(await section.locator(".se-dox-shot").nth(3).getAttribute("data-se-evidence-note"), /微博出现辱骂/);
      assert.equal(await section.locator(".se-dox-card").last().locator(".se-dox-act").count(), 0);
      assert.deepEqual(page.__errors, []);
    });
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
