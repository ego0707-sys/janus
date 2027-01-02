"use strict";

// v2.19.0 插红旗、风暴眼、仿冒专区已进主库徽标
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


const modules = [
  { name: "redflag", label: "插红旗", hash: "#new-employment", cards: ".rf-item", attr: "data-rf-item-id" },
  { name: "storm-eye", label: "风暴眼", hash: "#storm-eye", cards: "#se-results .a-row", attr: "data-se-open" },
  { name: "impersonation", label: "仿冒专区", hash: "#impersonation", cards: "[data-imp-row]", attr: "data-imp-row" }
];

let server, url, browser;

test.before(async () => {
  const pw = loadPlaywright();
  assert.ok(pw, "playwright is required for promoted badge browser tests");
  ({ server, url } = await startStaticServer());
  browser = await pw.chromium.launch({ executablePath: chromePath(), headless: true });
});

test.after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

async function rfLoad(page, promoted) {
  const items = [
    { id: "RF-001", category: "暴力戾气", platform: "抖音", group: "外卖配送员", discoveredAt: "2026-12-30 12:00", title: "测试样本一", tactics: [], image: { tempUrl: url + "/media/logos/douyin.svg" } },
    { id: "RF-002", category: "虚假造谣", platform: "微博", group: "货车司机", discoveredAt: "2026-12-30 12:00", title: "测试样本二", tactics: [], image: { tempUrl: url + "/media/logos/douyin.svg" } }
  ];
  if (promoted !== undefined) items[0].promotedId = promoted;
  await page.evaluate(async (items) => {
    const payload = { ok: true, schemaVersion: "3.0", items };
    callFn = async (name, data) => {
      if (name === "steadySeedsApi" && data && data.action === "newEmploymentGraph") return payload;
      return { ok: true, items: [] };
    };
    currentUser = { uid: "test-uid-2190", email: "tester@janus.local", anonymous: false };
    njAuthChanged(currentUser);
    if (typeof njLoad === "function") await njLoad(true);
  }, items);
  await page.waitForFunction(() => document.querySelectorAll(".rf-item").length === 2, null, { timeout: 15000 });
}

async function setPromoted(page, m, id, value) {
  if (m.hash === "#new-employment") {
    await rfLoad(page, value);
    return;
  }
  await page.evaluate(({ hash, id, value }) => {
    const rec = hash === "#storm-eye" ? stormEyeItems().find((x) => x.id === id) : IMPERSONATION.find((x) => x.id === id);
    if (value === undefined) delete rec.promotedId;
    else rec.promotedId = value;
    if (hash === "#storm-eye") seRefreshDynamic();
    else impRefreshResults();
  }, { hash: m.hash, id, value });
}

async function openModule(m, width, errors) {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 1100 } });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url + "/" + m.hash, { waitUntil: "domcontentloaded" });
  if (m.hash === "#new-employment") {
    await page.waitForSelector("#nj-page .sg-gate");
    assert.equal(await page.locator(".rf-item, [data-steady-promoted]").count(), 0);
    assert.doesNotMatch(await page.content(), /\bRF-\d{3}\b/);
    await rfLoad(page, undefined);
  }
  await page.waitForSelector(m.cards);
  await page.evaluate((m) => {
    for (const b of document.querySelectorAll("button")) {
      const t = (b.innerText || "").trim();
      if (b.getClientRects().length && /^(知道了|我知道了|稍后|稍后查看|暂不更新|关闭更新提示)$/.test(t)) b.click();
    }
    // Start each case without promotions, independent of later catalog updates.
    if (m.hash === "#storm-eye") {
      for (const it of stormEyeItems()) delete it.promotedId;
      seRefreshDynamic();
    } else if (m.hash === "#impersonation") {
      for (const it of IMPERSONATION) delete it.promotedId;
      impRefreshResults();
    }
  }, m);
  return page;
}

for (const width of [1440, 390]) {
  for (const m of modules) {
    test("v2.19.0 " + m.label + " promoted badge at " + width + "px", async () => {
      const errors = [];
      const page = await openModule(m, width, errors);
      try {
        const snapshot = (targetId) => page.evaluate(({ m, targetId }) => {
          const cards = [...document.querySelectorAll(m.cards)];
          const id = targetId || cards[0].getAttribute(m.attr);
          const rec = m.hash === "#new-employment" ? njState.items.find((x) => x.id === id)
            : m.hash === "#storm-eye" ? stormEyeItems().find((x) => x.id === id)
            : IMPERSONATION.find((x) => x.id === id);
          const renderTemplate = () => m.hash === "#new-employment" ? rfItemHtml(rec)
            : m.hash === "#storm-eye" ? seLedgerHtml() : impRowHtml(rec);
          // Compare generated markup so asynchronous logo-alignment styles do not affect the result.
          const generated = renderTemplate();
          const had = Object.prototype.hasOwnProperty.call(rec, "promotedId");
          const previous = rec.promotedId;
          delete rec.promotedId;
          const absent = renderTemplate();
          if (had) rec.promotedId = previous;
          return {
            id,
            generated,
            absent,
            helper: promotedBadgeHtml(previous),
            badges: cards.reduce((n, c) => n + c.querySelectorAll(".sg-badge, [data-steady-promoted]").length, 0),
            structure: cards.map((c) => ({
              id: c.getAttribute(m.attr),
              elements: [...c.querySelectorAll("*")].map((e) => e.tagName).join(","),
              text: c.textContent
            }))
          };
        }, { m, targetId });

        const initial = await snapshot(null);
        assert.equal(initial.badges, 0, "no badge without promotedId");
        const id = initial.id;
        const card = page.locator(m.cards + '[' + m.attr + '="' + id + '"]');

        for (const empty of [null, "", "   ", undefined]) {
          await setPromoted(page, m, id, empty);
          const state = await snapshot(id);
          assert.equal(state.badges, 0);
          const same = state.generated === state.absent && state.generated === initial.generated && state.helper === "";
          assert.ok(same, "empty promotedId leaves no placeholder: " + JSON.stringify(empty));
          assert.deepEqual(state.structure, initial.structure, "empty promotedId does not change card structure");
        }

        const pid = await page.evaluate(() => findClue("IR-052") ? "IR-052" : null);
        assert.ok(pid, "main catalog clue exists");
        await setPromoted(page, m, id, pid);
        await page.evaluate(() => document.fonts.ready);

        const badge = card.locator("a.sg-badge[data-steady-promoted]");
        assert.equal(await badge.count(), 1);
        assert.equal((await badge.textContent()).replace(/\s+/g, " ").trim(), "已进主库 · " + pid + " →");
        assert.equal(await badge.getAttribute("href"), "#" + pid);
        assert.equal(await badge.getAttribute("data-steady-promoted"), pid);
        assert.equal(await badge.isVisible(), true);

        const layout = await card.evaluate((c, { m, pid }) => {
          const b = c.querySelector("a.sg-badge");
          const refHost = document.createElement("div");
          refHost.className = "sg-top";
          refHost.style.cssText = "position:fixed;visibility:hidden;width:300px;left:0;top:0";
          refHost.innerHTML = steadyPromotedHtml({ promotedId: pid });
          document.body.appendChild(refHost);
          const ref = refHost.firstElementChild;
          const props = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "color", "backgroundColor", "borderTop", "borderRight", "borderBottom", "borderLeft", "borderRadius", "padding", "textDecorationLine"];
          const styles = (e) => { const s = getComputedStyle(e); return Object.fromEntries(props.map((p) => [p, s[p]])); };
          const result = {
            sameMarkup: ref ? b.outerHTML === ref.outerHTML : false,
            style: styles(b),
            reference: ref ? styles(ref) : null
          };
          refHost.remove();
          const cr = c.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          Object.assign(result, {
            card: { left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom, scrollWidth: c.scrollWidth, clientWidth: c.clientWidth },
            badge: { left: br.left, right: br.right, top: br.top, bottom: br.bottom },
            docScroll: document.documentElement.scrollWidth,
            docClient: document.documentElement.clientWidth,
            bodyScroll: document.body.scrollWidth,
            others: [...document.querySelectorAll(m.cards)].filter((x) => x !== c).reduce((n, x) => n + x.querySelectorAll(".sg-badge, [data-steady-promoted]").length, 0)
          });
          return result;
        }, { m, pid });

        assert.equal(layout.sameMarkup, true);
        assert.deepEqual(layout.style, layout.reference);
        assert.equal(layout.others, 0);
        assert.ok(layout.docScroll <= layout.docClient, JSON.stringify(layout));
        assert.ok(layout.bodyScroll <= layout.docClient, JSON.stringify(layout));
        assert.ok(layout.card.scrollWidth <= layout.card.clientWidth + 1, JSON.stringify(layout));
        assert.ok(layout.badge.left >= layout.card.left - 1 && layout.badge.right <= layout.card.right + 1, JSON.stringify(layout));
        assert.ok(layout.badge.top >= layout.card.top - 1 && layout.badge.bottom <= layout.card.bottom + 1, JSON.stringify(layout));
        assert.ok(layout.badge.left >= 0 && layout.badge.right <= width, JSON.stringify(layout));

        await page.evaluate(() => {
          const original = window.openClue;
          window.__promoCalls = [];
          window.__cardClicks = 0;
          window.openClue = function (id) {
            window.__promoCalls.push(id);
            const result = original.apply(this, arguments);
            window.__firstNav = location.hash;
            return result;
          };
          window.__navLog = [];
          for (const name of ["pushState", "replaceState"]) {
            const fn = history[name];
            history[name] = function (...args) {
              const r = fn.apply(this, args);
              window.__navLog.push(location.hash);
              return r;
            };
          }
          document.addEventListener("click", (e) => {
            if (e.target.closest && e.target.closest(".rf-item, #se-results .a-row, [data-imp-row]")) window.__cardClicks++;
          });
        });

        await badge.click();
        await page.waitForFunction((pid) => location.hash === "#" + pid && !!document.querySelector(".detail-title"), pid);
        await page.waitForTimeout(200);
        const clicked = await page.evaluate((pid) => ({
          calls: window.__promoCalls,
          cardClicks: window.__cardClicks,
          nav: window.__navLog,
          hash: location.hash,
          titles: [...document.querySelectorAll(".detail-title")].map((e) => e.textContent.trim()),
          expected: findClue(pid).title
        }), pid);
        assert.deepEqual(clicked.calls, [pid]);
        assert.equal(clicked.cardClicks, 0, "badge click must not bubble into the original card");
        assert.equal(clicked.hash, "#" + pid);
        assert.ok(clicked.nav.every((h) => h === "#" + pid), JSON.stringify(clicked.nav));
        assert.deepEqual(clicked.titles, [clicked.expected]);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
}
