"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");
const ROOT = path.join(__dirname, "..", "..");

async function loadPlaywright() {
  for (const c of [
    "playwright-core", "playwright",
    pathToFileURL("/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.mjs").href,
    pathToFileURL("/var/tmp/sand-playwright-runtime/097e896913a4f90170ef6d4e5d9aa6cd/node_modules/playwright-core/index.mjs").href,
  ]) {
    try { return await import(c); } catch (_) {}
  }
  throw new Error("Playwright is required for evidence grid tests");
}

test("v2.11.3 both storm-eye evidence sections adapt to image counts and viewport widths", { timeout: 120000 }, async () => {
  const pw = await loadPlaywright();
  let browser;
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff" };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://localhost");
    const file = path.join(ROOT, decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname));
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const executablePath = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
    browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
    await ctx.route(/^https?:/, (r) => r.request().url().startsWith(base) ? r.continue() : r.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/index.html#storm-eye/WB-004");
    await page.waitForSelector("main.wb-detail");

    for (const kind of ["doxxing_samples", "abuse_samples"]) {
      for (let count = 1; count <= 7; count++) {
        await page.setViewportSize({ width: 1440, height: 1200 });
        await page.evaluate(({ kind, count }) => {
          const dox = STORM_EYE_RAW.items.find((x) => x.id === "WB-004");
          const abuse = STORM_EYE_RAW.items.find((x) => Array.isArray(x.abuse_samples) && x.abuse_samples.length > 0);
          const item = structuredClone(kind === "doxxing_samples" ? dox : abuse);
          item.doxxing_samples = [];
          item.abuse_samples = [];
          item[kind] = Array.from({ length: count }, (_, i) => {
            const s = structuredClone(kind === "doxxing_samples" ? dox.doxxing_samples[i % 2] : abuse.abuse_samples[0]);
            if (kind === "abuse_samples") {
              s.platform = "微博";
              s.url = "https://weibo.com/test/public";
              if (i % 2 === 1) s.note += "长文本验证".repeat(12);
            } else if (i % 2 === 1) {
              delete s.leaked_fields;
            }
            return s;
          });
          window.STORM_EYE_DATA = { items: [item] };
          renderStormEyeDetail(item.id);
          const notice = document.getElementById("update-notice");
          if (notice) { notice.hidden = true; notice.style.display = "none"; }
          document.querySelectorAll(".se-dox img").forEach((i) => { i.loading = "eager"; });
        }, { kind, count });
        await page.waitForFunction(() => [...document.querySelectorAll(".se-dox img")].every((i) => i.complete && i.naturalWidth > 0));

        const widths = count <= 5 ? [1440, 1024, 1023, 900, 769, 768, 390] : [1440, 390];
        for (const width of widths) {
          await page.setViewportSize({ width, height: 1200 });
          const m = await page.evaluate(async () => {
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const sections = [...document.querySelectorAll("main.wb-detail > .se-dox")];
            const sec = sections[0], grid = sec.querySelector(".se-dox-grid");
            const rect = (e) => {
              if (!e) return null;
              const r = e.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
            };
            return {
              sections: sections.length, title: sec.querySelector("h2").textContent,
              count: grid.dataset.count, cls: grid.className,
              columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
              grid: rect(grid),
              overflow: document.documentElement.scrollWidth > innerWidth,
              cards: [...grid.children].map((c) => ({
                card: rect(c), shot: rect(c.querySelector(".se-dox-shot")), meta: rect(c.querySelector(".se-dox-meta")),
                top: rect(c.querySelector(".se-dox-top")),
                fields: rect(c.querySelector(".se-dox-fields")),
                act: rect(c.querySelector(".se-dox-act")),
                img: rect(c.querySelector(".se-dox-shot img")),
                info: rect(c.querySelector(".se-dox-info")),
                naturalRatio: c.querySelector(".se-dox-shot img").naturalWidth / c.querySelector(".se-dox-shot img").naturalHeight,
                time: rect(c.querySelector(".se-dox-time")),
                source: rect(c.querySelector(".se-dox-top .pcap")),
                metaDisplay: getComputedStyle(c.querySelector(".se-dox-meta")).display,
                divider: parseFloat(getComputedStyle(c.querySelector(".se-dox-meta")).borderTopWidth),
                flagRect: rect(c.querySelector(".se-dox-flag")),
                flag: c.querySelector(".se-dox-flag").textContent,
                fit: getComputedStyle(c.querySelector("img")).objectFit,
                overflow: c.scrollWidth > c.clientWidth + 1,
                protected: !!c.querySelector("[data-se-dox-sample]"),
                noteCount: c.querySelectorAll(".se-abuse-note, .se-dox-sum, .se-dox-info").length,
                publicNoteVisible: c.innerText.includes("长文本验证"),
                actionBorder: getComputedStyle(c.querySelector(".se-dox-act .open")).borderTopWidth,
                actionBackground: getComputedStyle(c.querySelector(".se-dox-act .open")).backgroundColor,
                actionText: c.querySelector(".se-dox-act .open").textContent.trim(),
                footerOverflow: c.querySelector(".se-dox-meta").scrollWidth > c.querySelector(".se-dox-meta").clientWidth + 1,
              })),
            };
          });
          const label = kind + " count=" + count + " width=" + width;
          const expectedKind = count >= 5 ? "many" : String(count);
          const expected = width <= 768 || count === 1 ? 1 : width < 1024 ? 2 : (count === 2 || count === 4 ? 2 : 3);
          assert.equal(m.sections, 1, label);
          assert.equal(m.title, kind === "doxxing_samples" ? "开盒样本" : "网暴言论", label);
          assert.equal(m.count, expectedKind, label);
          assert.ok(m.cls.split(" ").includes("se-dox-grid--" + expectedKind), label);
          assert.equal(m.columns, expected, label);
          assert.equal(m.cards.length, count, label);
          assert.equal(m.overflow, false, label + " page overflow");
          const colWidth = (m.grid.width - 14 * (expected - 1)) / expected;
          m.cards.forEach((c, i) => {
            const l = label + " card=" + i;
            assert.equal(c.overflow, false, l);
            assert.equal(c.flag, "已脱敏", l);
            assert.equal(c.fit, "contain", l);
            assert.equal(c.noteCount, 0, l + " notes removed from card");
            assert.equal(c.publicNoteVisible, false, l + " note text absent from card");
            assert.ok(c.card.left >= m.grid.left - 1 && c.card.right <= m.grid.right + 1, l);
            assert.ok(Math.abs(c.shot.bottom - (c.fields || c.meta).top) < 1.5, l + " content directly below image");
            assert.ok(Math.abs(c.meta.bottom - (c.card.bottom - 1)) < 1.5, l + " footer at card bottom");
            if (count === 1) {
              assert.ok(c.card.width <= 821, l + " single card max width");
              assert.ok(Math.abs((c.card.left + c.card.right) - (m.grid.left + m.grid.right)) < 2, l + " single card centered");
              assert.ok(c.img.height <= 481, l + " single image max height");
              assert.ok(Math.abs(c.img.width / c.img.height - c.naturalRatio) < .01, l + " natural image ratio");
              for (const edge of ["left", "right", "top", "bottom"]) {
                assert.ok(Math.abs(c.img[edge] - c.shot[edge]) < 1.5, l + " image fills stage " + edge);
              }
              assert.ok(Math.abs(c.shot.width - (c.card.width - 2)) < 1.5, l + " image fills card width");
              const available = Math.min(820, m.grid.width);
              assert.ok(Math.abs(c.card.width - Math.min(available, 480 * c.naturalRatio + 2)) < 1.5, l + " single card fits image");
            } else {
              assert.ok(Math.abs(c.card.width - colWidth) < 2, l + " equal columns");
              assert.ok(Math.abs(c.card.left - (m.grid.left + (i % expected) * (colWidth + 14))) < 2, l + " column position");
            }
            assert.ok(c.flagRect.left >= c.img.left && c.flagRect.right <= c.img.right &&
              c.flagRect.top >= c.img.top && c.flagRect.bottom <= c.img.bottom, l + " redaction badge on image");
            assert.equal(c.metaDisplay, "flex", l);
            assert.ok(c.meta.height >= 32 && c.meta.height <= 36, l + " compact footer height " + c.meta.height);
            assert.equal(c.divider, 1, l + " footer divider");
            assert.ok(Math.abs((c.source.top + c.source.bottom) - (c.time.top + c.time.bottom)) < 4, l + " source and date aligned");
            assert.ok(c.time.left - c.source.right >= 8 && c.time.left - c.source.right <= 12, l + " source and date spacing");
            assert.ok(c.top.right <= c.act.left + 1, l + " source left, action right");
            assert.ok(c.act.top >= c.meta.top && c.act.bottom <= c.meta.bottom, l);
            assert.ok(Math.abs((c.top.top + c.top.bottom) - (c.act.top + c.act.bottom)) < 2, l + " footer vertical alignment");
            assert.equal(c.actionBorder, "0px", l + " lightweight text link");
            assert.equal(c.actionBackground, "rgba(0, 0, 0, 0)", l + " transparent text link");
            assert.equal(c.footerOverflow, false, l + " footer overflow");
            if (kind === "doxxing_samples") {
              assert.equal(c.protected, true, l);
              assert.equal(c.actionText, "登录后查看原链", l);
              if (i % 2 === 0) {
                assert.ok(c.fields, l + " leaked fields retained");
                assert.ok(c.fields.bottom <= c.meta.top + 1, l);
              } else assert.equal(c.fields, null, l + " no empty fields row");
            } else {
              assert.equal(c.fields, null, l);
              assert.equal(c.actionText, "原帖 ↗", l);
            }
            const rowStart = i - i % expected;
            const first = m.cards[rowStart];
            assert.ok(Math.abs(c.card.top - first.card.top) < 1, l + " row alignment");
            assert.ok(Math.abs(c.card.height - first.card.height) < 1, l + " equal card heights");
            assert.ok(Math.abs(c.meta.bottom - first.meta.bottom) < 1, l + " aligned footers");
            if (rowStart >= expected) assert.ok(first.card.top >= m.cards[rowStart - expected].card.bottom, l + " next row");
          });
        }
      }
    }

    await page.setViewportSize({ width: 1440, height: 1200 });
    const extra = await page.evaluate(() => {
      const parse = (html) => new DOMParser().parseFromString(html, "text/html");
      const list = [{ image: "media/storm-eye/wb-009-doxx-portrait.png" }, { platform: "X" }];
      return {
        counts: [
          parse(seAbuseHtml({ id: "WB-900", abuse_samples: list })).querySelector(".se-dox-grid").dataset.count,
          parse(seDoxxingHtml({ id: "WB-900", doxxing_samples: list })).querySelector(".se-dox-grid").dataset.count,
        ],
        empty: seAbuseHtml({}) + seDoxxingHtml({}),
      };
    });
    assert.deepEqual(extra.counts, ["1", "1"]);
    assert.equal(extra.empty, "");
    const footerLinks = await page.evaluate(() => {
      const item = structuredClone(STORM_EYE_RAW.items.find((x) => Array.isArray(x.abuse_samples) && x.abuse_samples.length > 0));
      const sample = item.abuse_samples[0];
      item.doxxing_samples = [];
      item.abuse_samples = [
        { ...sample, platform: "微博", note: '<img src=x onerror="alert(1)"> 微博评论 <b>说明</b>', url: "https://weibo.com/test/public" },
        { ...sample, platform: "微博", note: "第二条评论说明", url: "https://weibo.com/test/public2" },
      ];
      window.STORM_EYE_DATA = { items: [item] };
      renderStormEyeDetail(item.id);
      const parse = (html) => new DOMParser().parseFromString(html, "text/html");
      return {
        controlled: parse(seDoxOpenHtml("https://example.com/controlled")).querySelector("a").textContent,
      };
    });
    assert.equal(footerLinks.controlled, "原链 ↗");
    const publicLink = page.locator(".se-dox-act a").first();
    await publicLink.hover();
    assert.equal(await publicLink.evaluate((e) => getComputedStyle(e).color), "rgb(140, 58, 50)");

    await page.locator(".se-dox-shot").first().click();
    assert.ok(await page.locator(".show img").count() > 0);
    const caption = page.locator("#lightbox .lb-caption");
    assert.equal(await caption.isVisible(), true);
    assert.equal(await caption.textContent(), '<img src=x onerror="alert(1)"> 微博评论 <b>说明</b>');
    assert.equal(await caption.locator("img, b").count(), 0);
    assert.equal(await caption.locator(".plat > svg").count(), 1);
    await page.keyboard.press("ArrowRight");
    assert.equal(await caption.textContent(), "第二条评论说明");
    await page.evaluate(() => {
      const src = document.querySelector(".se-dox-shot").getAttribute("data-se-dox-shot");
      window.openLightboxGallery([{ src, alt: "其他图片" }], 0, "图片");
    });
    assert.equal(await caption.isVisible(), false, "caption does not leak into other galleries");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise((r) => server.close(r));
  }
});
