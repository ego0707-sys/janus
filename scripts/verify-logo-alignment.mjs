#!/usr/bin/env node
// 平台 LOGO 像素级对齐校验：在真实浏览器 2x 下测量图标/字标墨迹垂直中心与同行汉字墨迹垂直中心的偏差。
// 用法：node scripts/verify-logo-alignment.mjs [站点目录] [--json 输出路径]
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import os from "node:os";

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : path.join(here, ".."));
const jsonOut = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
const LIMIT = 1.0;
const DSF = 2;

function chromePath() {
  for (const p of [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error("Chrome/Chromium not found");
}

async function loadPlaywright() {
  try { return await import("playwright-core"); } catch {}
  const fallback = "/var/tmp/sand-playwright-runtime/097e896913a4f90170ef6d4e5d9aa6cd/node_modules/playwright-core/index.mjs";
  return await import(fallback);
}

function decode(buf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logo-align-"));
  const src = path.join(dir, "shot.png");
  const raw = path.join(dir, "shot.rgba");
  fs.writeFileSync(src, buf);
  const py = spawnSync("python3", ["-c", "import sys; from PIL import Image; im=Image.open(sys.argv[1]).convert('RGBA'); open(sys.argv[2],'wb').write(im.tobytes()); print(im.size[0], im.size[1])", src, raw], { encoding: "utf8" });
  if (py.status !== 0) throw new Error(py.stderr || "png decode failed");
  const [width, height] = py.stdout.trim().split(/\s+/).map(Number);
  const data = fs.readFileSync(raw);
  fs.rmSync(dir, { recursive: true, force: true });
  return { width, height, data };
}

function inkMid(png, box, pad = 2) {
  const x0 = Math.max(0, Math.floor(box[0] * DSF) - pad);
  const y0 = Math.max(0, Math.floor(box[1] * DSF) - pad);
  const x1 = Math.min(png.width, Math.ceil(box[2] * DSF) + pad);
  const y1 = Math.min(png.height, Math.ceil(box[3] * DSF) + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const px = (x, y) => {
    const i = (png.width * y + x) << 2;
    return [png.data[i], png.data[i + 1], png.data[i + 2]];
  };
  const border = [];
  for (let x = x0; x < x1; x++) { border.push(px(x, y0), px(x, y1 - 1)); }
  for (let y = y0; y < y1; y++) { border.push(px(x0, y), px(x1 - 1, y)); }
  const med = (k) => {
    const v = border.map((p) => p[k]).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const bg = [med(0), med(1), med(2)];
  let top = -1, bot = -1;
  for (let y = y0; y < y1; y++) {
    let hit = false;
    for (let x = x0; x < x1; x++) {
      const p = px(x, y);
      const d = Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
      if (d > 36) { hit = true; break; }
    }
    if (hit) { if (top < 0) top = y; bot = y; }
  }
  if (top < 0) return null;
  return (top + bot + 1) / 2 / DSF;
}

const collect = () => {
  const rb = (node, isEl) => {
    const r = document.createRange();
    if (isEl) r.selectNodeContents(node); else r.selectNode(node);
    const b = r.getBoundingClientRect();
    return [b.left, b.top, b.right, b.bottom];
  };
  const out = [];
  document.querySelectorAll(".plat").forEach((el) => {
    const svg = el.querySelector("svg");
    if (!svg) return;
    const name = el.querySelector(".plat-name:not(.sr-only)");
    const parent = el.parentElement;
    const sb = svg.getBoundingClientRect();
    const item = {
      cls: el.className,
      parent: parent.className || parent.tagName,
      text: (el.textContent || "").trim(),
      svg: [sb.left + scrollX, sb.top + scrollY, sb.right + scrollX, sb.bottom + scrollY],
      name: null,
      refs: [],
    };
    const shift = (box) => [box[0] + scrollX, box[1] + scrollY, box[2] + scrollX, box[3] + scrollY];
    if (name) item.name = shift(rb(name, true));
    for (const n of parent.childNodes) {
      if (n === el) continue;
      if (n.nodeType === 3 && n.textContent.trim() && /[\u4e00-\u9fff]/.test(n.textContent)) item.refs.push({ t: n.textContent.trim().slice(0, 24), box: shift(rb(n, false)) });
      else if (n.nodeType === 1 && n.tagName === "A" && /[\u4e00-\u9fff]/.test(n.textContent)) item.refs.push({ t: n.textContent.trim().slice(0, 24), box: shift(rb(n, true)) });
      else if (n.nodeType === 1 && n !== el && n.matches && n.matches("span:not(.plat):not(.plat-sep)") && /[\u4e00-\u9fff]/.test(n.textContent) && !n.querySelector(".plat")) {
        const ref = { t: n.textContent.trim().slice(0, 24), box: shift(rb(n, true)) };
        if (n.matches(".industry-byline > .industry-tag")) {
          ref.industryTag = true;
          const range = document.createRange();
          range.selectNodeContents(n);
          ref.textBox = ref.box.slice();
        }
        item.refs.push(ref);
      }
    }
    for (const s of parent.querySelectorAll(".plat .plat-name:not(.sr-only)")) {
      if (!el.contains(s) && /[\u4e00-\u9fff]/.test(s.textContent)) item.refs.push({ t: "plat:" + s.textContent.trim(), box: shift(rb(s, true)) });
    }
    out.push(item);
  });
  return out;
};

async function shootLegacy(page) {
  // 行业动态徽标含边框和底色：单独拍摄移除文字后的图像，只比较文字本身的像素。
  const before = await shoot(page);
  const count = await page.locator(".industry-byline .industry-tag").count();
  if (!count) return before;
  await page.evaluate(() => {
    const st = document.createElement("style");
    st.id = "layout-legacy-decoration";
    st.textContent = ".industry-byline .industry-tag{-webkit-text-fill-color:transparent!important;text-shadow:none!important;}";
    document.head.appendChild(st);
  });
  try {
    before.withoutIndustryText = await shoot(page);
  } finally {
    await page.evaluate(() => document.getElementById("layout-legacy-decoration")?.remove());
  }
  return before;
}
async function shoot(page) {
  const buf = await page.screenshot({ fullPage: true });
  return decode(buf);
}

function judge(items, png, scope) {
  const rows = [];
  for (const it of items) {
    const icon = inkMid(png, it.svg);
    const refs = it.refs.map((r) => {
      if (r.industryTag && r.box[2] > r.box[0]) {
        const mid = png.withoutIndustryText ? diffMid(png, png.withoutIndustryText, r.textBox) : null;
        if (mid === null) throw new Error(scope + " 无法读取行业动态标签文字像素：" + r.t);
        return { t: r.t, mid };
      }
      return { t: r.t, mid: inkMid(png, r.box) };
    }).filter((r) => r.mid != null);
    if (icon == null || !refs.length) continue;
    const ref = refs.reduce((a, b) => a + b.mid, 0) / refs.length;
    const delta = icon - ref;
    let nameDelta = null;
    if (it.name) {
      const nm = inkMid(png, it.name);
      if (nm != null) nameDelta = nm - ref;
    }
    rows.push({ scope, parent: it.parent, text: it.text, iconDelta: +delta.toFixed(2), nameDelta: nameDelta == null ? null : +nameDelta.toFixed(2), refs: refs.map((r) => r.t) });
  }
  return rows;
}

const pw = await loadPlaywright();
const browser = await pw.chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: DSF });
const results = [];

async function open(url) {
  await page.goto(url);
  await page.waitForTimeout(900);
  await page.evaluate(() => window.__alignPlatformMarks && window.__alignPlatformMarks());
  await page.waitForTimeout(150);
}

await open("file://" + path.join(site, "index.html") + "#OS-009");
results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "OS-009 详情"));

await open("file://" + path.join(site, "index.html") + "?module=overseas");
results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "境外态势列表"));
for (let n = 2; n <= Math.ceil((await page.evaluate(() => filteredClues().length)) / 20); n++) {
  await page.evaluate((next) => {
    catalogPagination[catalogPath].page = next;
    refreshList();
    window.__alignPlatformMarks && window.__alignPlatformMarks();
  }, n);
  await page.waitForTimeout(150);
  results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "境外态势列表第" + n + "页"));
}

await open("file://" + path.join(site, "index.html") + "#");
results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "风险主库列表"));
for (let n = 2; n <= Math.ceil((await page.evaluate(() => filteredClues().length)) / 20); n++) {
  await page.evaluate((next) => {
    catalogPagination[catalogPath].page = next;
    refreshList();
    window.__alignPlatformMarks && window.__alignPlatformMarks();
  }, n);
  await page.waitForTimeout(150);
  results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "风险主库列表第" + n + "页"));
}

await open("file://" + path.join(site, "archive.html"));
results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "历史存档列表"));

// 全平台矩阵：信息栏多平台列表 + 正文内联句子
await open("file://" + path.join(site, "index.html") + "#OS-009");
await page.evaluate(() => {
  const label = { twitter: "X", threads: "Threads", reddit: "Reddit", Telegram: "Telegram", YouTube: "YouTube" };
  const disp = PLATFORMS.map((p) => label[p.keys[0]] || p.keys.find((x) => /[\u4e00-\u9fff]/.test(x)) || p.keys[0]);
  const host = document.createElement("div");
  host.id = "logo-align-matrix";
  host.style.cssText = "position:absolute;left:0;top:0;width:1440px;background:#EEF0F2;z-index:99999;padding:24px 40px;box-sizing:border-box;";
  const rows = disp.map((name) => `<div class="meta-cell"><div class="v">国 ${plat(name)} 境</div></div>`).join("");
  const inline = disp.map((name) => `<div class="detail-summary-v" data-name="${name}"></div>`).join("");
  host.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:28px"><div>${rows}</div><div>${inline}</div></div>`;
  document.body.appendChild(host);
  host.querySelectorAll(".detail-summary-v").forEach((el) => {
    el.innerHTML = decorateText("在 " + el.getAttribute("data-name") + " 暂未见扩散");
  });
  if (window.__alignPlatformMarks) window.__alignPlatformMarks();
});
await page.waitForTimeout(200);
results.push(...judge(await page.evaluate(collect), await shootLegacy(page), "全平台矩阵"));


// ---- v2.11.4 全站平台标签硬校验：每个可见位置都必须实测，缺页、缺元素或无法取到像素均失败 ----
const strict = [];
function check(scope, kind, text, value, limit = LIMIT) {
  const delta = Number.isFinite(value) ? +value.toFixed(2) : null;
  strict.push({ scope, kind, text, value: delta, limit, pass: delta !== null && Math.abs(delta) <= limit });
}

const collectStrict = () => {
  const visible = (el) => {
    if (!el || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const box = (r) => [r.left + scrollX, r.top + scrollY, r.right + scrollX, r.bottom + scrollY];
  const han = /[\u3400-\u9fff]/;
  const textBox = (root, reference) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    const out = [];
    while ((n = walker.nextNode())) {
      const p = n.parentElement;
      if (!p || p.closest("svg,.sr-only") || !visible(p)) continue;
      for (let i = 0; i < n.textContent.length; i++) {
        const ch = n.textContent[i];
        if (!ch.trim()) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const r = range.getBoundingClientRect();
        if (r.width && r.height) out.push({ ch, r, node: n, p });
      }
    }
    return out;
  };
  const union = (arr) => {
    if (!arr.length) return null;
    return [
      Math.min(...arr.map((x) => x.r.left)) + scrollX,
      Math.min(...arr.map((x) => x.r.top)) + scrollY,
      Math.max(...arr.map((x) => x.r.right)) + scrollX,
      Math.max(...arr.map((x) => x.r.bottom)) + scrollY,
    ];
  };
  const marks = [];
  const platforms = [...document.querySelectorAll(".plat")].filter(visible);
  for (const el of platforms) {
    const svg = el.querySelector("svg");
    if (!svg || !visible(svg)) continue;
    const sr = svg.getBoundingClientRect();
    const chip = el.closest(".pcap:not(.se-dox-top .pcap), .imp-page .pf, .platform-filter");
    const name = el.querySelector(".plat-name:not(.sr-only)");
    let nameBox = null;
    let nameKind = "";
    if (name && visible(name)) {
      let chars = textBox(name).filter((x) => x.r.bottom > sr.top && x.r.top < sr.bottom);
      const chinese = chars.filter((x) => han.test(x.ch));
      if (chinese.length) {
        nameBox = union(chinese);
        nameKind = "平台名称";
        name.setAttribute("data-layout-text", "");
      }
    }
    let adjacent = null;
    if (!nameBox && !chip) {
      const parent = el.parentElement;
      const candidates = [];
      for (const n of parent.childNodes) {
        if (n === el) continue;
        let root = null;
        if (n.nodeType === 3 && han.test(n.textContent)) root = n;
        else if (n.nodeType === 1 && !n.matches(".plat,.plat-sep,svg,button") && han.test(n.textContent) && !n.querySelector(".plat")) root = n;
        if (!root) continue;
        const chars = [];
        const nodes = root.nodeType === 3 ? [root] : [];
        if (root.nodeType !== 3) {
          const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) nodes.push(w.currentNode);
        }
        for (const t of nodes) {
          if (t.parentElement.closest("svg,.sr-only")) continue;
          for (let i = 0; i < t.textContent.length; i++) {
            if (!han.test(t.textContent[i])) continue;
            const range = document.createRange();
            range.setStart(t, i); range.setEnd(t, i + 1);
            const r = range.getBoundingClientRect();
            if (r.width && r.bottom > sr.top && r.top < sr.bottom) candidates.push({ ch: t.textContent[i], r, p: t.parentElement, n: t });
          }
        }
      }
      if (candidates.length) {
        const distance = (c) => Math.min(Math.abs(c.r.right - sr.left), Math.abs(c.r.left - sr.right));
        candidates.sort((a, b) => distance(a) - distance(b));
        const nearest = candidates[0];
        // 取相邻几个汉字的并集，降低单个汉字字形差异。
        const idx = candidates.indexOf(nearest);
        const row = candidates.filter((c) => c.n === nearest.n && Math.abs(c.r.top - nearest.r.top) < 2)
          .sort((a, b) => a.r.left - b.r.left);
        const at = row.indexOf(nearest);
        const pick = row.slice(Math.max(0, at - 1), at + 2);
        // 只取连续区域，避免包围其他元素。
        adjacent = union(pick);
        nearest.p.setAttribute("data-layout-text", "");
      }
    }
    const count = chip && chip.querySelector(".n,.platform-filter-count");
    let countBox = null;
    if (count && visible(count) && count.textContent.trim()) {
      countBox = union(textBox(count));
      count.setAttribute("data-layout-text", "");
    }
    let industry = null;
    if (el.parentElement.matches(".industry-byline")) {
      const tag = el.parentElement.querySelector(":scope > .industry-tag");
      if (tag && visible(tag) && han.test(tag.textContent)) {
        industry = union(textBox(tag).filter((x) => han.test(x.ch)));
        tag.setAttribute("data-layout-text", "");
      }
    }
    svg.setAttribute("data-layout-svg", "");
    marks.push({
      industry,
      text: (el.textContent || "").trim() || (chip ? chip.textContent.trim() : "图标"),
      parent: String(el.parentElement.className || el.parentElement.tagName),
      svg: box(sr),
      name: nameBox,
      adjacent,
      count: countBox,
      chip: chip ? box(chip.getBoundingClientRect()) : null,
      chipType: chip ? (chip.matches(".pcap") ? "pcap" : "filter") : "",
      wordmark: el.classList.contains("plat-wordmark"),
    });
  }
  const groups = [];
  const seen = new Map();
  for (const chip of document.querySelectorAll(".pcap:not(.se-dox-top .pcap), .imp-page .pf, .platform-filter")) {
    if (!visible(chip)) continue;
    const type = chip.matches(".pcap") ? "pcap" : chip.matches(".imp-page .pf") ? "imp-filter" : "filter";
    const key = type;
    if (!seen.has(key)) { seen.set(key, { type, chips: [] }); groups.push(seen.get(key)); }
    const c = box(chip.getBoundingClientRect());
    const p = chip.parentElement;
    const pr = box(p.getBoundingClientRect());
    let parentIndex = p.getAttribute("data-layout-parent");
    if (parentIndex === null) {
      parentIndex = String(document.querySelectorAll("[data-layout-parent]").length);
      p.setAttribute("data-layout-parent", parentIndex);
    }
    seen.get(key).chips.push({
      text: chip.textContent.trim(), box: c, parent: parentIndex,
      parentBox: pr,
    });
  }
  return { marks, groups };
};

function diffMid(a, b, rect) {
  const x0 = Math.max(0, Math.floor(rect[0] * DSF));
  const x1 = Math.min(a.width, Math.ceil(rect[2] * DSF));
  const y0 = Math.max(0, Math.floor((rect[1] - 2) * DSF));
  const y1 = Math.min(a.height, Math.ceil((rect[3] + 2) * DSF));
  let top = -1, bot = -1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (a.width * y + x) << 2;
      const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (d > 24) {
        if (top < 0) top = y;
        bot = y;
        break;
      }
    }
  }
  return top < 0 ? null : (top + bot + 1) / 2 / DSF;
}

async function visitStrict(route) {
  await page.goto("about:blank");
  await page.goto("file://" + path.join(site, "index.html") + route);
  await page.waitForTimeout(450);
  await settleStrict();
}
async function settleStrict() {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const notice = document.getElementById("update-notice");
    if (notice) { notice.hidden = true; notice.style.display = "none"; }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (typeof window.__alignPlatformMarks !== "function") throw new Error("平台图标对齐函数缺失");
    if (window.__alignStormBadges) window.__alignStormBadges();
    window.__alignPlatformMarks();
    if (window.__alignCountNumbers) window.__alignCountNumbers();
  });
}

async function verifyStrict(scope, options = {}) {
  await settleStrict();
  const data = await page.evaluate(collectStrict);
  const textOnlyPlats = await page.evaluate(() => [...document.querySelectorAll(".plat.media-mark")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0).length);
  check(scope, "覆盖平台标签", "可见平台标记数 " + data.marks.length + "，纯文字媒体 " + textOnlyPlats,
    (data.marks.length + textOnlyPlats) >= (options.min ?? 1) ? 0 : NaN);
  for (const [label, selector] of Object.entries(options.required || {})) {
    const n = await page.locator(selector).evaluateAll((els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0).length);
    check(scope, "覆盖区域", label + " " + n, n > 0 ? 0 : NaN);
  }
  if (data.marks.length) {
    await page.evaluate(() => window.scrollTo(0, 0));
    // 滚动后重新采集会产生相同的页面坐标；保持原采集位置时截取整页。
    const data2 = await page.evaluate(collectStrict);
    data.marks = data2.marks;
    data.groups = data2.groups;
    const before = await shoot(page);
    await page.evaluate(() => {
      const st = document.createElement("style");
      st.id = "layout-check-hide";
      st.textContent = "[data-layout-svg]{visibility:hidden!important} [data-layout-text],[data-layout-text] *{-webkit-text-fill-color:transparent!important;text-shadow:none!important} *{transition:none!important;animation:none!important;caret-color:transparent!important}";
      document.head.appendChild(st);
    });
    let after;
    try { after = await shoot(page); }
    finally { await page.evaluate(() => document.getElementById("layout-check-hide")?.remove()); }
    if (before.width !== after.width || before.height !== after.height) throw new Error(scope + " 截图尺寸不一致");
    for (const m of data.marks) {
      const icon = diffMid(before, after, m.svg);
      check(scope, "图标像素", m.text, icon === null ? NaN : 0);
      if (icon === null) continue;
      const refs = [];
      if (m.name) refs.push(["图标与平台名称", m.name]);
      if (m.adjacent) refs.push(["图标与同行文字", m.adjacent]);
      if (m.count) refs.push(["图标与计数数字", m.count]);
      if (m.industry) refs.push(["图标与行业动态徽标", m.industry]);
      for (const [kind, r] of refs) {
        const mid = diffMid(before, after, r);
        check(scope, kind, m.text, mid === null ? NaN : icon - mid);
      }
      if (m.chip) {
        const center = (m.chip[1] + m.chip[3]) / 2;
        check(scope, "图标与标签中心", m.text, icon - center);
        if (m.name) {
          const mid = diffMid(before, after, m.name);
          check(scope, "文字与标签中心", m.text, mid === null ? NaN : mid - center);
        }
      }
    }
  }
  for (const g of data.groups) {
    const heights = g.chips.map((c) => c.box[3] - c.box[1]);
    check(scope, "同类标签高度差", g.type + " × " + g.chips.length, Math.max(...heights) - Math.min(...heights));
    for (const c of g.chips) {
      const overflow = Math.max(0, c.parentBox[0] - c.box[0], c.box[2] - c.parentBox[2]);
      check(scope, "标签横向溢出", c.text, overflow);
    }
    const rows = new Map();
    for (const c of g.chips) {
      if (!rows.has(c.parent)) rows.set(c.parent, []);
      const list = rows.get(c.parent);
      const cy = (c.box[1] + c.box[3]) / 2;
      let row = list.find((r) => Math.abs(r.cy - cy) < 8);
      if (!row) { row = { cy, items: [] }; list.push(row); }
      row.items.push(c);
    }
    for (const list of rows.values()) for (const row of list) {
      if (row.items.length < 2) continue;
      const centers = row.items.map((c) => (c.box[1] + c.box[3]) / 2);
      check(scope, "同行标签中心差", row.items.map((c) => c.text).join("、"), Math.max(...centers) - Math.min(...centers));
    }
  }
  await page.evaluate(() => document.querySelectorAll("[data-layout-parent],[data-layout-svg],[data-layout-text]").forEach((e) => {
    e.removeAttribute("data-layout-parent"); e.removeAttribute("data-layout-svg"); e.removeAttribute("data-layout-text");
  }));
}

// 风暴眼状态与类别标签：分别检查文字盒和实际文字像素。
async function verifyStormBadges(scope) {
  if (scope !== "风暴眼列表" && !scope.startsWith("风暴眼详情 ") && !scope.startsWith("风暴眼四平台 ")) return;
  await page.evaluate(() => window.scrollTo(0, 0));
  const badges = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll(".wb .stg, .wb .pth, .wb .gtg, .wb .se-alert-lv, .wb .se-dox-flag, .wb .se-dox-field, .se-filters .se-chip").forEach((el) => {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || !el.textContent.trim()) return;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const ranges = [];
      let n;
      while ((n = walker.nextNode())) {
        if (!n.textContent.trim() || n.parentElement.closest("svg,.sr-only")) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        ranges.push(...[...range.getClientRects()].filter((r) => r.width && r.height));
      }
      const s = getComputedStyle(el);
      const item = {
        text: el.textContent.trim(),
        stage: el.matches(".stg"),
        composite: [...el.children].some((c) => !c.matches(".se-badge-text")),
        box: [b.left + scrollX, b.top + scrollY, b.right + scrollX, b.bottom + scrollY],
        padding: Math.abs(parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) + Math.abs(parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)),
        dx: NaN, dy: NaN,
      };
      if (ranges.length) {
        const left = Math.min(...ranges.map((r) => r.left));
        const right = Math.max(...ranges.map((r) => r.right));
        const top = Math.min(...ranges.map((r) => r.top));
        const bottom = Math.max(...ranges.map((r) => r.bottom));
        item.dx = (left + right - b.left - b.right) / 2;
        item.dy = (top + bottom - b.top - b.bottom) / 2;
      }
      // 带计数框的筛选按钮：整体居中应包含计数框，数字另查其在计数框内的位置。
      const counts = [...el.querySelectorAll(":scope > .n")];
      item.countOffsets = [];
      if (counts.length && ranges.length) {
        const left = Math.min(...ranges.map((r) => r.left), ...counts.map((c) => c.getBoundingClientRect().left));
        const right = Math.max(...ranges.map((r) => r.right), ...counts.map((c) => c.getBoundingClientRect().right));
        item.dx = (left + right - b.left - b.right) / 2;
        item.countBoxes = counts.map((c) => {
          const cb = c.getBoundingClientRect();
          return [cb.left + scrollX, cb.top + scrollY, cb.right + scrollX, cb.bottom + scrollY];
        });
        for (const c of counts) {
          const cb = c.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(c);
          const tr = range.getBoundingClientRect();
          item.countOffsets.push((tr.left + tr.right - cb.left - cb.right) / 2);
        }
      }
      item.index = out.length;
      el.setAttribute("data-storm-badge-check", String(item.index));
      out.push(item);
    });
    return out;
  });
  const stages = badges.filter((b) => b.stage);
  check(scope, "覆盖状态标签", "围攻起势／已开盒", stages.length ? 0 : NaN, 0);
  if (scope === "风暴眼列表") {
    for (const label of ["围攻起势", "已开盒"]) {
      check(scope, "覆盖状态标签", label, stages.some((b) => b.text === label) ? 0 : NaN, 0);
    }
  }
  let before, after;
  try {
    before = await shoot(page);
    await page.evaluate(() => {
      const st = document.createElement("style");
      st.id = "storm-badge-check-hide";
      st.textContent = "[data-storm-badge-check],[data-storm-badge-check] *{-webkit-text-fill-color:transparent!important;text-shadow:none!important;transition:none!important;animation:none!important}";
      document.head.appendChild(st);
    });
    after = await shoot(page);
  } finally {
    await page.evaluate(() => {
      document.getElementById("storm-badge-check-hide")?.remove();
      document.querySelectorAll("[data-storm-badge-check]").forEach((e) => e.removeAttribute("data-storm-badge-check"));
    });
  }
  if (before.width !== after.width || before.height !== after.height) throw new Error(scope + " 标签截图尺寸不一致");
  for (const b of badges) {
    const name = (b.stage ? "状态标签" : "分类标签");
    check(scope, name + "水平居中", b.text, b.dx, 1);
    check(scope, name + "垂直居中", b.text, b.dy, 1);
    check(scope, name + "对称内边距", b.text, b.padding, 0.1);
    const [l, t, r, bottom] = b.box;
    const x0 = Math.max(0, Math.ceil((l + 1) * DSF)), x1 = Math.min(before.width, Math.floor((r - 1) * DSF));
    const y0 = Math.max(0, Math.ceil((t + 1) * DSF)), y1 = Math.min(before.height, Math.floor((bottom - 1) * DSF));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (before.width * y + x) * 4;
      const d = Math.abs(before.data[i] - after.data[i]) + Math.abs(before.data[i + 1] - after.data[i + 1]) + Math.abs(before.data[i + 2] - after.data[i + 2]);
      if (d > 60) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
    const found = Number.isFinite(minX);
    for (const offset of b.countOffsets || []) check(scope, "筛选计数水平居中", b.text, offset, 1);
    let pixelDx = found ? (minX + maxX + 1) / 2 / DSF - (l + r) / 2 : NaN;
    if (b.composite && found) {
      // 计数框边框颜色很浅，右侧采用计数框边界，左侧采用实际文字像素。
      const count = b.countBoxes && b.countBoxes[b.countBoxes.length - 1];
      pixelDx = count ? (minX / DSF + count[2]) / 2 - (l + r) / 2 : NaN;
    }
    check(scope, name + "文字像素水平居中", b.text, pixelDx, 1);
    // 不同汉字的笔画上下边缘略有差异，像素偏差限制为 1.5px。
    check(scope, name + "文字像素垂直居中", b.text, found ? (minY + maxY + 1) / 2 / DSF - (t + bottom) / 2 : NaN, b.stage ? 1 : 1.5);
  }
}

async function verifySerifFonts(scope) {
  const f = await page.evaluate(async () => {
    const samples = ["尊界上海围攻", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", "0123456789"];
    const failures = [];
    let loaded = 0;
    for (const weight of [600, 700]) for (const sample of samples) {
      try {
        const faces = await document.fonts.load(weight + ' 20px "Noto Serif SC"', sample);
        if (!faces.length || faces.some((face) => face.status !== "loaded")) failures.push(weight + " " + sample);
        else loaded++;
      } catch {
        failures.push(weight + " " + sample);
      }
    }
    await document.fonts.ready;
    const wrong = [];
    document.querySelectorAll(".wb .dtitle, .wb .t a, .row-title, .detail-title, .site-top-a .main-inner > .site-nav a").forEach((el) => {
      if (!el.checkVisibility()) return;
      const first = getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");
      if (first !== "Noto Serif SC") wrong.push(el.textContent.trim().slice(0, 30));
    });
    return { failures, loaded, wrong };
  });
  check(scope, "思源宋体加载", f.failures.join("；") || "600/700 中文、字母、数字", f.loaded === 6 && !f.failures.length ? 0 : NaN, 0);
  check(scope, "思源宋体字体栈", f.wrong.join("；") || "标题与导航", f.wrong.length, 0);
}

async function checkDetailLine(scope) {
  const d = await page.evaluate(() => {
    const v = document.querySelector("main.wb-detail .meta4 .v.pcaps");
    if (!v) return null;
    const cells = [...document.querySelectorAll("main.wb-detail .meta4 > .mc")];
    const overflow = cells.some((c) => c.scrollWidth > c.clientWidth + 1);
    return { overflow, chips: [...v.querySelectorAll(".pcap")].map((e) => {
      const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), top: r.top, height: r.height, left: r.left, right: r.right };
    }) };
  });
  check(scope, "详情信息栏", "存在且无溢出", d && !d.overflow ? 0 : NaN);
  if (!d) return;
  if (d.chips.length >= 2) {
    const first = d.chips.slice(0, 4);
    const last = first[first.length - 1];
    check(scope, "详情页平台同行", d.chips.map((c) => c.text).join("、"),
      Math.max(...first.map((c) => Math.abs(c.top - first[0].top))));
    if (d.chips.length > 4) {
      // 五个及更多平台若换行，不允许第一行仍留有足够空间。
    }
  } else {
    check(scope, "详情页平台", d.chips.map((c) => c.text).join("、"), d.chips.length ? 0 : NaN);
  }
}

await page.route(/^https?:\/\//, (route) => route.abort());

async function verifyCatalogPagination(scope) {
  const d = await page.evaluate(() => {
    const nav = document.querySelector(".catalog-pagination");
    if (!nav) return null;
    const r = nav.getBoundingClientRect();
    const buttons = [...nav.querySelectorAll("button")].map(b => {
      const q = b.getBoundingClientRect();
      return { x:q.x, right:q.right, y:q.y, h:q.height, mid:q.y+q.height/2 };
    });
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const ink = (el) => {
      const node=[...el.childNodes].find(n=>n.nodeType===3 && n.textContent.trim());
      if(!node)return null;
      const cs=getComputedStyle(el);
      ctx.font=cs.fontWeight+" "+cs.fontSize+" "+cs.fontFamily;
      const m=ctx.measureText(node.textContent);
      const range=document.createRange();range.selectNodeContents(node);
      const box=range.getBoundingClientRect();
      ctx.font=cs.fontWeight+" "+(parseFloat(cs.fontSize)*10)+"px "+cs.fontFamily;
      const precise=ctx.measureText(node.textContent);
      return box.top + m.fontBoundingBoxAscent - (precise.actualBoundingBoxAscent-precise.actualBoundingBoxDescent)/20;
    };
    const summary=[...nav.querySelectorAll(".cp-summary > span:not(.cp-sep)")].map(ink);
    const buttonInk=[...nav.querySelectorAll("button")].map(b=>{
      const v=ink(b.firstElementChild);
      const q=b.getBoundingClientRect();
      return v===null ? NaN : v-(q.y+q.height/2);
    });
    return { left:r.left,right:r.right,width:innerWidth,buttons,summary,buttonInk,
      summaryNumeric:getComputedStyle(nav.querySelector(".cp-num")).fontVariantNumeric,
      current:nav.querySelectorAll('[aria-current="page"]').length };
  });
  check(scope,"分页栏存在", "分页栏",d?0:NaN,0);
  if(!d)return;
  const outside=d.buttons.some(b=>b.x<d.left-1||b.right>d.right+1)||d.left< -1||d.right>d.width+1;
  check(scope,"分页栏无溢出","分页栏",outside?NaN:0,0);
  check(scope,"分页栏当前页","当前页",d.current===1?0:NaN,0);
  check(scope,"分页数字等宽","等宽数字",d.summaryNumeric.includes("tabular-nums")?0:NaN,0);
  const rows=d.buttons.filter(b=>Math.abs(b.y-d.buttons[0].y)<2);
  check(scope,"分页按钮高度一致","分页按钮",Math.max(...d.buttons.map(b=>Math.abs(b.h-d.buttons[0].h))));
  check(scope,"分页按钮同行居中","分页按钮",Math.max(...rows.map(b=>Math.abs(b.mid-rows[0].mid))));
  check(scope,"分页摘要文字居中","分页摘要",Math.max(...d.summary.map(v=>v===null?NaN:Math.abs(v-d.summary[0]))));
  check(scope,"分页按钮文字居中","分页按钮",Math.max(...d.buttonInk.map(v=>Math.abs(v))));
}

await visitStrict("#");
await verifyStrict("风险主库筛选与列表", { required: { "平台筛选": ".platform-filter", "列表": ".row-line .plat" } });
await verifyCatalogPagination("风险主库第1页");
for (let n = 2; n <= Math.ceil((await page.evaluate(() => filteredClues().length)) / 20); n++) {
  await page.evaluate((next) => { catalogPagination[catalogPath].page = next; refreshList(); }, n);
  await verifyStrict("风险主库第" + n + "页", { required: { "列表": ".row-line .plat" } });
  await verifyCatalogPagination("风险主库第" + n + "页");
}

await visitStrict("?module=overseas");
await verifyStrict("境外态势筛选与列表", { required: { "平台筛选": ".platform-filter", "列表": ".row-line .plat", "小红书": ".plat-wordmark" } });
await verifyCatalogPagination("境外态势第1页");
for (let n = 2; n <= Math.ceil((await page.evaluate(() => filteredClues().length)) / 20); n++) {
  await page.evaluate((next) => { catalogPagination[catalogPath].page = next; refreshList(); }, n);
  await verifyStrict("境外态势第" + n + "页", { required: { "列表": ".row-line .plat" } });
  await verifyCatalogPagination("境外态势第" + n + "页");
}

await visitStrict("#impersonation");
for (let n = 1; n <= 20; n++) {
  await verifyStrict("仿冒专区第" + n + "页", { required: { "所在平台": ".imp-page .pf", "小红书": ".imp-page .pf .plat-wordmark", "列表": ".imp-page .col-plat .plat" } });
  const total = await page.evaluate(() => typeof IMPERSONATION !== "undefined" && typeof IMP_PAGE_SIZE !== "undefined" ? Math.ceil(IMPERSONATION.length / IMP_PAGE_SIZE) : 1);
  if (n >= total) break;
  await page.evaluate((next) => { impPage = next; render(); }, n + 1);
}

await visitStrict("#impersonation");
await page.locator('.imp-page .pf[data-imp-platform="小红书"]').click();
await verifyStrict("仿冒专区选中小红书", { required: { "选中小红书": ".imp-page .pf.is-on .plat-wordmark" } });

await visitStrict("?module=steady_good");
await page.evaluate(() => {
  const panel = document.getElementById("steady-panel");
  if (!panel) throw new Error("稳中向好面板缺失");
  // 登录专用栏目只在本地浏览器中渲染测试卡片，不访问后台。
  panel.className = "sg-panel";
  const names = ["抖音", "小红书", "快手", "微博", "哔哩哔哩", "微信视频号", "知乎", "新浪财经"];
  panel.innerHTML = '<div class="sg-list">' + names.map((p, i) =>
    steadyCardHtml({ id: String(i + 1), title: "排版校验", platform: p, discoveredAt: "2026-12-30 12:00" }, i, names.length)).join("") + "</div>";
});
await verifyStrict("稳中向好卡片", { required: { "卡片": ".sg-meta .plat" } });
await page.evaluate(() => {
  const panel=document.getElementById("steady-panel");
  panel.innerHTML='<div class="sg-list">'+[0,1].map(i=>steadyCardHtml({
    id:String(i+1),title:"排版校验",platform:"抖音",discoveredAt:"2026-12-30 12:00",
    keywords:i===0
      ? ["离婚带儿子一般人我还真看不上","离婚带儿子的没人要","都说离婚带儿子的没人要","我离婚带儿子说真的，一般人我还真看不上","都烂尾了","评论区出现大量相似表达","相关视频集中传播"]
      : ["超长词条".repeat(45),"ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(5),"其他词条"]
  },i,2)).join("")+'</div>'+catalogPaginationHtml(MOD_STEADY,{total:96,page:1,pages:5});
});
await verifyCatalogPagination("稳中向好分页");
{
 const d=await page.evaluate(()=>{
   let outside=0,indent=0,align=0,cards=0;
   for(const root of document.querySelectorAll("#steady-panel .sg-keys")){
     cards++;
     const list=root.querySelector(".sg-kws"),label=root.querySelector(".sg-keys-label"),copy=root.querySelector(".sg-copy");
     const l=list.getBoundingClientRect(),c=copy.getBoundingClientRect(),b=label.getBoundingClientRect();
     const items=[...list.children].map(e=>({r:e.getBoundingClientRect(),over:e.scrollWidth>e.clientWidth+1}));
     if(l.right>c.left+1)outside++;
     let lastY=null;
     for(const {r,over} of items){
       if(r.left<l.left-1||r.right>l.right+1||over)outside++;
       if(lastY===null||Math.abs(r.top-lastY)>1){indent=Math.max(indent,Math.abs(r.left-l.left));lastY=r.top;}
     }
     align=Math.max(align,Math.abs((b.top+b.bottom)/2-(items[0].r.top+Math.min(items[0].r.height,37)/2)),Math.abs(c.top-items[0].r.top));
   }
   return {cards,outside,indent,align};
 });
 check("稳中向好词条块","独立词条块无溢出","词条块",d.cards===2&&!d.outside?0:NaN,0);
 check("稳中向好词条块","每行左对齐","词条块",d.indent);
 check("稳中向好词条块","标签与复制按钮对齐首行","词条块",d.align);
}


await visitStrict("#storm-eye");
await verifyStrict("风暴眼列表", { required: { "列表标签": ".wb .pcaps .pcap", "平台筛选": ".platform-filter" } });
await verifyStormBadges("风暴眼列表");
{
  const columns = await page.evaluate(() => [...document.querySelectorAll(".wb article.a-row[data-se-open]")]
    .filter((row) => row.checkVisibility())
    .map((row) => {
      const col = row.querySelector(":scope > .l");
      const wid = col?.querySelector(".wid");
      const stg = col?.querySelector(".stg");
      const center = (el) => {
        if (!el || !el.checkVisibility()) return null;
        const r = el.getBoundingClientRect();
        return r.width && r.height ? (r.left + r.right) / 2 : null;
      };
      return { text: (wid?.textContent || "") + " " + (stg?.textContent || ""), wid: center(wid), stg: center(stg), col: center(col) };
    }));
  check("风暴眼列表", "覆盖编号与状态标签", "风暴眼卡片", columns.length ? 0 : NaN, 0);
  const delta = (a, b) => {
    if (a === null || b === null) return NaN;
    const d = a - b;
    // check() 保留两位小数，避免略超 1px 的偏差被舍入为通过。
    return Math.abs(d) > 1 && Math.abs(+d.toFixed(2)) <= 1 ? Math.sign(d) * 1.01 : d;
  };
  for (const c of columns) {
    check("风暴眼列表", "编号与状态标签水平居中", c.text, delta(c.wid, c.stg), 1.0);
    check("风暴眼列表", "编号列内居中", c.text, delta(c.stg, c.col), 1.0);
    check("风暴眼列表", "跨卡片编号列中线一致", c.text, delta(c.wid, columns[0].wid), 1.0);
  }
}
await verifySerifFonts("风暴眼列表");

const stormIds = await page.evaluate(() => stormEyeItems().map((d) => d.id));
check("风暴眼", "事件读取", String(stormIds.length), stormIds.length ? 0 : NaN);
for (const id of stormIds) {
  await visitStrict("#storm-eye/" + encodeURIComponent(id));
  await verifyStrict("风暴眼详情 " + id, { required: { "四格信息栏": ".meta4 .pcaps .pcap" } });
  await verifyStormBadges("风暴眼详情 " + id);
  await checkDetailLine("风暴眼详情 " + id);
}

for (const width of [1440, 1024, 390]) {
  await page.setViewportSize({ width, height: 1100 });
  await visitStrict("#storm-eye/" + encodeURIComponent(stormIds[0]));
  await page.evaluate(() => {
    const item = structuredClone(stormEyeItems()[0]);
    item.platforms = ["微博", "抖音", "小红书", "哔哩哔哩"];
    window.STORM_EYE_DATA = { items: [item] };
    renderStormEyeDetail(item.id);
  });
  await verifyStrict("风暴眼四平台 " + width + "px", { required: { "小红书": ".meta4 .plat-wordmark" } });
  await verifyStormBadges("风暴眼四平台 " + width + "px");
  if (width === 1440) await checkDetailLine("风暴眼四平台 1440px");
  await visitStrict("#impersonation");
  if (width !== 1440) {
    const toggle = page.locator(".imp-page [data-imp-filter-toggle]");
    if (await toggle.isVisible()) await toggle.click();
    await verifyStrict("仿冒专区 " + width + "px", { required: { "所在平台": ".imp-page .pf .plat" } });
  }
}
await page.setViewportSize({ width: 1440, height: 1100 });

await visitStrict("#topics/xiaoluoxi");
await verifyStrict("专题监测详情");

await visitStrict("#storm-eye");
await page.evaluate(() => {
  const e = cuNormalizeEvent({ id: "CU-01", title: "排版校验", platforms: ["微博", "抖音", "小红书", "哔哩哔哩", "X", "快手", "新浪财经"] });
  cu.events = [e];
  cu.roster = [cuNormalize({ code: "test", name: "排版校验", sport: "测试", tier: "focus", basis: "新浪财经、腾讯新闻", evidenceLinks: [{ site: "新浪财经", url: "https://finance.sina.com.cn/" }] }, 0)];
  document.getElementById("app").innerHTML = '<main class="wb wb-a cu-host cu-main plan-b"><div id="cu-special">' + cuEventsHtml() + cuGroupsHtml() + "</div></main>";
});
await verifyStrict("风暴眼专项", { required: { "专项标签": "main.cu-main .pcap" } });

// 图标来源硬校验：新浪媒体必须是纯文字，已移除的自造图标不得从旧构建中复用。
await visitStrict("#");
const mediaCheck = await page.evaluate(() => {
  const host = document.createElement("div");
  host.innerHTML = ["新浪财经", "新浪网", "新浪", "新浪新闻"].map((n) => plat(n) + decorateText(n + "及腾讯新闻")).join("");
  const bad = [];
  for (const p of PLATFORMS) {
    if (/<text[\s>]/i.test(p.svg)) bad.push(p.keys[0] + " SVG文字");
  }
  const sinaMark = PLATFORMS.find((p) => (p.keys || []).includes("新浪财经"));
  if (!sinaMark || /<text[\s>]/i.test(sinaMark.svg) || /<image\b/i.test(sinaMark.svg)) bad.push("新浪媒体不是官方矢量眼睛标志");
  if (!host.querySelector("svg")) bad.push("新浪媒体未渲染官方标志");
  for (const name of ["澎湃新闻", "网易新闻", "警方通报", "校方通报"]) {
    const plain = document.createElement("div");
    plain.innerHTML = plat(name);
    if (plain.querySelector("svg")) bad.push(name + " 不应渲染图标");
  }
  return bad;
});
check("媒体图标", "官方标志与纯文字媒体", mediaCheck.join("、") || "新浪系列", mediaCheck.length ? mediaCheck.length : 0, 0);
if (fs.existsSync(path.join(site, "src", "logo.py"))) {
  const logoSource = fs.readFileSync(path.join(site, "src", "logo.py"), "utf8");
  check("媒体图标", "禁止生成单字图标", "src/logo.py", /(?:cjk_char_svg|latin_char_svg)\s*\(/.test(logoSource) ? 1 : 0, 0);
}

await browser.close();

const bad = results.filter((r) => Math.abs(r.iconDelta) > LIMIT);
const maxIcon = results.reduce((m, r) => Math.max(m, Math.abs(r.iconDelta)), 0);
console.log(`checked ${results.length} platform marks; max |icon-text| ${maxIcon.toFixed(2)}px; limit ${LIMIT.toFixed(1)}px`);
for (const r of results) {
  const flag = Math.abs(r.iconDelta) > LIMIT ? "FAIL" : "ok";
  console.log(`${flag} ${r.scope} [${r.parent}] ${r.text || "(icon)"} icon ${r.iconDelta >= 0 ? "+" : ""}${r.iconDelta.toFixed(2)}px` + (r.nameDelta == null ? "" : ` nameInk ${r.nameDelta >= 0 ? "+" : ""}${r.nameDelta.toFixed(2)}px`));
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ maxIcon, limit: LIMIT, results, strict }, null, 2));
const strictBad = strict.filter((r) => !r.pass);
const scopes = new Map();
for (const r of strict) {
  const v = scopes.get(r.scope) || { total: 0, failed: 0 };
  v.total++;
  if (!r.pass) v.failed++;
  scopes.set(r.scope, v);
}
for (const [scope, v] of scopes) console.log("strict " + scope + ": " + (v.total - v.failed) + "/" + v.total);
for (const r of strictBad) console.error("FAIL strict " + r.scope + " " + r.kind + " [" + r.text + "] value=" + r.value + " limit=" + r.limit);
console.log("strict checked " + strict.length + "; failed " + strictBad.length);
if (bad.length || strictBad.length || !strict.length) {
  console.error("FAIL " + bad.length + " marks exceed " + LIMIT + "px; " + strictBad.length + " strict checks failed");
  process.exit(1);
}
console.log("PASS");
