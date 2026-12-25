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
      else if (n.nodeType === 1 && n !== el && n.matches && n.matches("span:not(.plat):not(.plat-sep)") && /[\u4e00-\u9fff]/.test(n.textContent) && !n.querySelector(".plat")) item.refs.push({ t: n.textContent.trim().slice(0, 24), box: shift(rb(n, true)) });
    }
    for (const s of parent.querySelectorAll(".plat .plat-name:not(.sr-only)")) {
      if (!el.contains(s) && /[\u4e00-\u9fff]/.test(s.textContent)) item.refs.push({ t: "plat:" + s.textContent.trim(), box: shift(rb(s, true)) });
    }
    out.push(item);
  });
  return out;
};

async function shoot(page) {
  const buf = await page.screenshot({ fullPage: true });
  return decode(buf);
}

function judge(items, png, scope) {
  const rows = [];
  for (const it of items) {
    const icon = inkMid(png, it.svg);
    const refs = it.refs.map((r) => ({ t: r.t, mid: inkMid(png, r.box) })).filter((r) => r.mid != null);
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

await open("file://" + path.join(site, "index.html") + "#RAD-636");
results.push(...judge(await page.evaluate(collect), await shoot(page), "RAD-636 详情"));

await open("file://" + path.join(site, "index.html") + "?module=overseas");
results.push(...judge(await page.evaluate(collect), await shoot(page), "境外态势列表"));

await open("file://" + path.join(site, "index.html") + "#");
results.push(...judge(await page.evaluate(collect), await shoot(page), "风险主库列表"));

await open("file://" + path.join(site, "archive.html"));
results.push(...judge(await page.evaluate(collect), await shoot(page), "历史存档列表"));

// 全平台矩阵：信息栏多平台列表 + 正文内联句子
await open("file://" + path.join(site, "index.html") + "#RAD-636");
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
results.push(...judge(await page.evaluate(collect), await shoot(page), "全平台矩阵"));

await browser.close();

const bad = results.filter((r) => Math.abs(r.iconDelta) > LIMIT);
const maxIcon = results.reduce((m, r) => Math.max(m, Math.abs(r.iconDelta)), 0);
console.log(`checked ${results.length} platform marks; max |icon-text| ${maxIcon.toFixed(2)}px; limit ${LIMIT.toFixed(1)}px`);
for (const r of results) {
  const flag = Math.abs(r.iconDelta) > LIMIT ? "FAIL" : "ok";
  console.log(`${flag} ${r.scope} [${r.parent}] ${r.text || "(icon)"} icon ${r.iconDelta >= 0 ? "+" : ""}${r.iconDelta.toFixed(2)}px` + (r.nameDelta == null ? "" : ` nameInk ${r.nameDelta >= 0 ? "+" : ""}${r.nameDelta.toFixed(2)}px`));
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ maxIcon, limit: LIMIT, results }, null, 2));
if (bad.length) {
  console.error(`FAIL ${bad.length} marks exceed ${LIMIT}px`);
  process.exit(1);
}
console.log("PASS");
