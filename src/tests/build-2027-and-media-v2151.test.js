"use strict";

// v2.15.1 回归：2027 跨年排序、显式高清配图不被缩略图覆盖、既有 896 条零回归
// 夹具全部在测试内生成，不读取仓库外的巡查目录。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");
const STATUS = "2134168863105228979";

const OS042 = {
  id: "OS-9999",
  module: "overseas",
  title: "模拟 2027 年境外态势线索",
  dekBrief: "用于回归跨年排序与显式配图的模拟条目。",
  scaleBrief: "用于回归跨年排序与显式配图的模拟条目。",
  scaleDetail: "模拟条目，不写入正式目录。",
  nature: "模拟回归条目",
  domainTags: ["涉政", "涉文革"],
  riskPoints: ["模拟回归风险点"],
  status: "境外态势",
  discoveredAt: "2027-01-02 13:21",
  lastUpdated: "2027-01-02 13:21 北京时间",
  sourcePlatform: "X",
  reviewPlatforms: ["抖音"],
  foundPlace: "境外平台公开帖。",
  signal: "模拟信号。",
  imageNote: "",
  publishTime: "境外原帖发布于2026-12-19 14:08 北京时间。",
  domesticAccounts: "",
  quotes: "",
  summary: "模拟 2027 年境外态势线索，用于核对发现时间排序。",
  summaryBlocks: [],
  searchTerms: [],
  verification: "",
  domesticPosts: "",
  history: [],
  related: [],
  links: [
    {
      title: "境外原帖",
      href: "https://x.com/example/status/" + STATUS,
      site: "X",
      date: "2026-12-19 14:08",
    },
  ],
  pending: [
    {
      reason: "公开站配图路径（请构建脚本收录）： media/r9999-os9999-01.jpg 。源尺寸，未缩小。",
      source: "境外帖所附截图",
      collectedAt: "2027-01-02 13:21 北京时间",
      kind: "境外帖所附截图",
    },
  ],
};

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function copyRepo(dest) {
  fs.mkdirSync(dest, { recursive: true });
  const r = spawnSync("cp", ["-a", ROOT + "/.", dest], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || "copy failed");
}

function runBuild(cwd, args, env) {
  return spawnSync("python3", ["src/build.py", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 180000,
  });
}

function writeJpeg(file, width, height, color) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const script = [
    "from PIL import Image",
    "import sys",
    "Image.new('RGB', (int(sys.argv[2]), int(sys.argv[3])), tuple(int(x) for x in sys.argv[4].split(','))).save(sys.argv[1], 'JPEG', quality=90)",
  ].join("\n");
  const r = spawnSync("python3", ["-c", script, file, String(width), String(height), color.join(",")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || "jpeg generation failed");
}

function jpegSize(file) {
  const buf = fs.readFileSync(file);
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    i += 2 + len;
  }
  throw new Error("no jpeg size " + file);
}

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

function startStaticServer(root) {
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".json": "application/json; charset=utf-8",
    ".woff2": "font/woff2",
  };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]);
    const rel = url === "/" ? "/index.html" : url;
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end("missing"); return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function readJsonConst(html, name) {
  const marker = "const " + name + " = ";
  const start = html.indexOf(marker);
  assert.ok(start >= 0, "missing " + name);
  const i = start + marker.length;
  const opener = html[i];
  const closer = opener === "[" ? "]" : "}";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = i; j < html.length; j++) {
    const ch = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === opener) depth++;
    else if (ch === closer) {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(i, j + 1));
    }
  }
  throw new Error("unterminated " + name);
}

function injectOs042(dir, pendingReason) {
  const rawPath = path.join(dir, "src/clues-raw.json");
  const raw = JSON.parse(fs.readFileSync(rawPath, "utf8"));
  assert.equal(raw.clues.some((c) => c.id === "OS-9999"), false);
  const copy = JSON.parse(JSON.stringify(OS042));
  if (pendingReason) {
    copy.pending = [{
      reason: pendingReason,
      source: "境外帖所附截图",
      collectedAt: "2027-01-02 13:21 北京时间",
      kind: "境外帖所附截图",
    }];
  }
  raw.clues.push(copy);
  fs.writeFileSync(rawPath, JSON.stringify(raw, null, 2) + "\n");

  const tagsPath = path.join(dir, "src/risk-tags.json");
  const tags = JSON.parse(fs.readFileSync(tagsPath, "utf8"));
  tags.tags["OS-9999"] = {
    domainTags: ["涉政", "涉文革"],
    riskPoints: ["模拟回归风险点"],
  };
  fs.writeFileSync(tagsPath, JSON.stringify(tags, null, 2) + "\n");
}

function seedPatrol(patrol) {
  writeJpeg(path.join(patrol, "pulse", "orig", STATUS + "_1.jpg"), 1080, 2412, [30, 60, 90]);
  writeJpeg(path.join(patrol, "pulse", "thumbs", "25_" + STATUS + ".jpg"), 304, 679, [180, 40, 40]);
}

test("v2.15.1 regression fixture does not depend on external patrol paths", () => {
  const src = fs.readFileSync(__filename, "utf8");
  assert.equal(src.includes("/workspace/" + "radar-patrol"), false);
});

test("v2.15.1 unchanged catalog rebuild keeps 896 clues, images, update.json and archive.html", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "janus-v2151-base-"));
  copyRepo(dir);
  const before = {
    clues: sha256(path.join(dir, "src/clues.json")),
    ledger: sha256(path.join(dir, "ledger.json")),
    update: sha256(path.join(dir, "update.json")),
    archive: sha256(path.join(dir, "archive.html")),
  };
  const beforeClues = JSON.parse(fs.readFileSync(path.join(dir, "src/clues.json"), "utf8")).clues;
  const r = runBuild(dir, ["--keep-update"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /0 warning/);
  assert.equal(sha256(path.join(dir, "src/clues.json")), before.clues);
  assert.equal(sha256(path.join(dir, "ledger.json")), before.ledger);
  assert.equal(sha256(path.join(dir, "update.json")), before.update);
  assert.equal(sha256(path.join(dir, "archive.html")), before.archive);
  const afterClues = JSON.parse(fs.readFileSync(path.join(dir, "src/clues.json"), "utf8")).clues;
  const rawCount = JSON.parse(fs.readFileSync(path.join(dir, "src/clues-raw.json"), "utf8")).clues.length;
  assert.equal(afterClues.length, rawCount);
  assert.deepEqual(afterClues.map((c) => c.id), beforeClues.map((c) => c.id));
  assert.deepEqual(afterClues.map((c) => c.images), beforeClues.map((c) => c.images));
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.equal(html.includes("OS-9999"), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("v2.15.1 simulated 2027 OS-9999 sorts first and keeps explicit HD media", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "janus-v2151-os042-"));
  copyRepo(dir);
  const mediaFile = path.join(dir, "media", "r9999-os9999-01.jpg");
  injectOs042(dir, "公开站配图路径（请构建脚本收录）： " + mediaFile + " 。源尺寸，未缩小。");
  writeJpeg(mediaFile, 1080, 2412, [20, 40, 80]);
  const beforeBytes = fs.readFileSync(mediaFile);
  assert.deepEqual(jpegSize(mediaFile), { width: 1080, height: 2412 });
  const patrol = fs.mkdtempSync(path.join(os.tmpdir(), "janus-v2151-patrol-"));
  seedPatrol(patrol);

  const kept = runBuild(dir, ["--keep-update"], { JANUS_PATROL: patrol });
  assert.notEqual(kept.status, 0, "keep-update must refuse a changed clue count");
  assert.match((kept.stdout || "") + (kept.stderr || ""), /clueCount/);

  const built = runBuild(dir, [], { JANUS_PATROL: patrol });
  assert.equal(built.status, 0, (built.stdout || "") + (built.stderr || ""));

  const clues = JSON.parse(fs.readFileSync(path.join(dir, "src/clues.json"), "utf8")).clues;
  const baseCount = JSON.parse(fs.readFileSync(path.join(ROOT, "src/clues-raw.json"), "utf8")).clues.length;
  assert.equal(clues.length, baseCount + 1);
  const overseas = clues.filter((c) => String(c.id).startsWith("OS-"));
  assert.equal(overseas[0].id, "OS-9999", "OS-9999 should be first overseas clue, got " + overseas.map((c) => c.id).slice(0, 3).join(","));
  const os042 = overseas.find((c) => c.id === "OS-042");
  assert.ok(os042, "overseas should still contain OS-042, got " + overseas.map((c) => c.id).slice(0, 6).join(","));
  assert.equal(os042.id, "OS-042");
  assert.ok(String(os042.title || "").length > 0, "OS-042 keeps its title");
  assert.ok(String(os042.foundPlatform || os042.platform || "").length > 0, "OS-042 keeps its source platform");
  assert.notEqual(overseas[overseas.length - 1].id, "OS-9999");
  const os9999 = clues.find((c) => c.id === "OS-9999");
  assert.deepEqual(os9999.images, ["r9999-os9999-01"]);
  assert.equal(os9999.foundAt, "1月2日 13:21");

  const update = JSON.parse(fs.readFileSync(path.join(dir, "update.json"), "utf8"));
  assert.equal(update.modules.overseas.latestId, "OS-9999");
  assert.equal(update.modules.overseas.count, overseas.length);

  const generated = fs.readdirSync(path.join(dir, "media")).filter((n) => /^os-9999-/.test(n));
  assert.deepEqual(generated, []);
  assert.equal(Buffer.compare(beforeBytes, fs.readFileSync(mediaFile)), 0);
  assert.deepEqual(jpegSize(mediaFile), { width: 1080, height: 2412 });

  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.equal(html.includes("media/r9999-os9999-01.jpg"), true);
  assert.equal(/os-9999-0[123]/.test(html), false);
  const publicClues = readJsonConst(html, "CLUES");
  const pub = publicClues.find((c) => c.id === "OS-9999");
  assert.equal(pub.discoveredAt, "2027-01-02 13:21");
  const old = publicClues.find((c) => c.id === "OS-041");
  assert.equal(Object.prototype.hasOwnProperty.call(old, "discoveredAt"), false);

  const pw = loadPlaywright();
  const chrome = chromePath();
  if (!pw || !chrome) {
    t.diagnostic("browser unavailable; checked built data only");
  } else {
    const server = await startStaticServer(dir);
    const { port } = server.address();
    const browser = await pw.chromium.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
      await page.clock.install({ time: new Date("2027-01-02T14:00:00+08:00") });
      await page.goto("http://127.0.0.1:" + port + "/?module=overseas", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".row-id");
      const ids = await page.locator(".row-id").allTextContents();
      assert.equal(ids[0].trim(), "OS-9999", "rendered overseas first id " + ids.slice(0, 4).join(","));
      const today = page.locator("button.time-filter", { hasText: "今日" }).first();
      assert.ok(await today.count(), "今日 filter missing");
      await today.click();
      await page.waitForTimeout(300);
      const todayIds = await page.locator(".row-id").allTextContents();
      assert.equal(todayIds.map((s) => s.trim()).includes("OS-9999"), true, "今日 filter dropped 2027 clue: " + todayIds.join(","));
    } finally {
      await browser.close();
      server.close();
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(patrol, { recursive: true, force: true });
});

test("v2.15.1 relative media/ path is kept and link thumbnails are not mixed in", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "janus-v2151-rel-"));
  copyRepo(dir);
  injectOs042(dir, "公开站配图路径（请构建脚本收录）： media/r9999-os9999-01.jpg 。源尺寸，未缩小。");
  const mediaFile = path.join(dir, "media", "r9999-os9999-01.jpg");
  writeJpeg(mediaFile, 1080, 2412, [20, 40, 80]);
  const before = fs.readFileSync(mediaFile);
  const patrol = fs.mkdtempSync(path.join(os.tmpdir(), "janus-v2151-patrol-rel-"));
  seedPatrol(patrol);
  const built = runBuild(dir, [], { JANUS_PATROL: patrol });
  assert.equal(built.status, 0, (built.stdout || "") + (built.stderr || ""));
  const os042 = JSON.parse(fs.readFileSync(path.join(dir, "src/clues.json"), "utf8")).clues.find((c) => c.id === "OS-9999");
  assert.deepEqual(os042.images, ["r9999-os9999-01"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "media")).filter((n) => /^os-9999-/.test(n)), []);
  assert.equal(Buffer.compare(before, fs.readFileSync(mediaFile)), 0);
  assert.deepEqual(jpegSize(mediaFile), { width: 1080, height: 2412 });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(patrol, { recursive: true, force: true });
});
