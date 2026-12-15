"use strict";
const { imageSize:dimensions } = require("image-size");

// Only our fixed published catalog and its JPEGs are fetched here. User and search URLs
// must go through inspect.js, which has a different trust boundary.
const root = "https://ego0707-sys.github.io/janus/";
const maxImages = 2 * 1024 * 1024;
const clueId = /^[A-Z]{2,8}-\d{1,8}$/;

function imageSize(data) {
  if (typeof data !== "string" || data.length > 2800000) return 0;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!m || m[2].length % 4) return 0;
  const b = Buffer.from(m[2], "base64");
  if (m[1] === "jpeg" && b.toString("hex", 0, 3) !== "ffd8ff") return 0;
  if (m[1] === "png" && b.toString("hex", 0, 8) !== "89504e470d0a1a0a") return 0;
  if (m[1] === "webp" && (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP")) return 0;
  try {
    const { width, height, type } = dimensions(b);
    if ((type === "jpg" ? "jpeg" : type) !== m[1] ||
        !(width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 32000000)) return 0;
    return b.length;
  } catch { return 0; }
}

// An explicit privacy choice overrides the planner, even for an embedded URL.
function offlineOnly(text) {
  const compact = text.replace(/\s+/g,"").replace(/能不能(?=联网|上网|搜索|检索)/g,"能否");
  return /(?:不要|不用|请勿|无需|别|禁止|严禁|不许|不得|不必|不允许|不能|不准|不需要|不)(?:再|去|进行|使用|做|主动|自行|直接|帮我)*(?:联网|上网|搜索|检索|查网|用网络|(?:访问|打开|点开|浏览|读取|抓取)(?:这个|这些|该|提供的|此|任何|外部|公开)*(?:网址|链接|网络|外网|网站|网页|原页|原帖))/.test(compact)
    || /(?:仅|只)(?:根据|依据|基于|看|用|分析|参考)(?:我|已|已有|本次|当前|现有|给出|上传|提供|的|给你|这|些|张|条|份|下面|以下|上述|上面)*(?:材料|资料|文字|内容|截图|文本|图片|原文|对话)/.test(compact)
    || /\b(?:offline only|do not (?:search|browse)|no web search)\b/i.test(text.replace(/\s+/g," "));
}

function readInput(event) {
  const { text = "", images = [], clueIds = [], model, searchWeb = false } = event;
  const autoSearch = searchWeb === "auto";
  if (typeof text !== "string" || text.length > 4000 || (!autoSearch && typeof searchWeb !== "boolean") ||
      !Array.isArray(images) || images.length > 3 || !Array.isArray(clueIds) || clueIds.length > 3 ||
      clueIds.some(id => typeof id !== "string" || !clueId.test(id)) ||
      !(text.trim() || images.length || clueIds.length)) return null;
  const sizes = images.map(imageSize);
  if (sizes.includes(0) || sizes.reduce((n, size) => n + size, 0) > maxImages) return null;
  return { text: text.trim(), images, clueIds: [...new Set(clueIds)], model,
    web: !!searchWeb && !offlineOnly(text), ...(autoSearch ? {autoSearch:true} : {}) };
}

async function resource(path, maxBytes, signal, fetcher) {
  const res = await fetcher(root + path, {
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
  });
  if (!res.ok) throw new Error("catalog unavailable");
  const chunks = [];
  let length = 0;
  for await (const chunk of res.body) {
    length += chunk.length;
    if (length > maxBytes) throw new Error("catalog limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function loadCatalog(input, signal, fetcher = fetch) {
  const [raw, manifest] = await Promise.all([
    resource("src/clues.json", 10 * 1024 * 1024, signal, fetcher),
    resource("update.json", 64 * 1024, signal, fetcher)
  ]);
  const current = JSON.parse(manifest.toString("utf8"));
  const { meta, clues } = JSON.parse(raw.toString("utf8"));
  if (!meta?.revision || !Array.isArray(clues) || !clues.length || clues.length !== meta.clueCount ||
      current.revision !== meta.revision || current.clueCount !== clues.length || current.topId !== clues[0].id ||
      clues.some(c => !clueId.test(c?.id) || !c.title) || new Set(clues.map(c => c.id)).size !== clues.length)
    throw new Error("invalid catalog");
  const catalog = clues.map(({ id, title, summary, quote, lookupPlatform, foundPlatform, postUrl, links, signal }) =>
    ({ id, title, summary, quote, lookupPlatform, foundPlatform, postUrl, links, signal }));
  const selected = input.clueIds.map(id => clues.find(c => c.id === id));
  if (selected.some(c => !c)) throw new Error("missing clue");
  let bytes = input.images.reduce((n, image) => n + imageSize(image), 0);
  const images = input.images.slice(), warnings = [], imageRefs = images.map(() => "用户上传");
  if (input.vision === false) {
    if (selected.some(c => c.images?.length)) warnings.push({
      status:"restricted", query:"目录配图", reason:"所选模型只支持文字，本轮仅使用目录文字，未核实画面。"
    });
    return { catalog, images:[], imageRefs:[], revision:meta.revision, warnings };
  }
  // When comparing seeds, first use one picture from each, then fill the remaining slots.
  const keys = [0,1,2].flatMap(i => selected.filter(c => c.images?.[i])
    .map(c => ({ key:c.images[i], id:c.id }))).slice(0, 3 - images.length);
  for (const { key, id } of keys) {
    try {
      if (!/^[\w-]+$/.test(key)) throw new Error();
      const buf = await resource("media/" + key + ".jpg", maxImages - bytes, signal, fetcher);
      const data = "data:image/jpeg;base64," + buf.toString("base64");
      if (!imageSize(data)) throw new Error();
      images.push(data);
      imageRefs.push(id);
      bytes += buf.length;
    } catch {
      warnings.push({ status:"failed", query:"目录配图 " + key, reason:"配图未能读取或超出本轮容量，未用作图像证据。" });
    }
  }
  const omitted = selected.filter(c => c.images?.length && !imageRefs.includes(c.id));
  if (omitted.length) warnings.push({ status:"restricted", query:"目录配图 " + omitted.map(c => c.id).join("、"),
    reason:"受图片数量、容量或可用性限制，仅引用这些条目的文字。" });
  return { catalog, images, imageRefs, revision:meta.revision, warnings };
}

async function publishedSkills(db) {
  const { data } = await db.collection("experience_skills").where({ status: "published" })
    .orderBy("confirmedAtMs", "desc").limit(5).get();
  return data.filter(s => s.status === "published").map(s => ({
    name: String(s.name || "").slice(0, 120), description: String(s.description || "").slice(0, 400),
    markdown: String(s.markdown || "").slice(0, 1200)
  }));
}
module.exports = { readInput, loadCatalog, publishedSkills };
