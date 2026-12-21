"use strict";
const { imageSize:dimensions } = require("image-size");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");

// Only our fixed published catalog and its JPEGs are fetched here. User and search URLs
// must go through inspect.js, which has a different trust boundary.
const root = "https://ego0707-sys.github.io/janus/";
const repository = "https://api.github.com/repos/ego0707-sys/janus/contents/";
const maxImages = 2 * 1024 * 1024;
const catalogTimeout=35000, imageTimeout=15000;
// Keep the latest observed public manifest even if its body timed out.
// Only add bytes after full validation. Never cache mutable rows or selections.
const warmCatalog=new WeakMap();
const clueId = /^[A-Z]{2,8}-\d{1,8}$/;
const revisionId = /^[a-f0-9]{16}$/;
// Keep the submitted wording intact. Only resolve whole catalogue identifiers,
// never a URL path, tracking parameter or a number embedded in an account name.
function mentionedClues(text) {
  const plain = String(text || "").normalize("NFKC").replace(/https?:\/\/[^\s，。！？]+/gi, " ");
  if (/(?:不|别|禁止|不要|不用|忽略|排除|跳过|无需|不许)(?:再|要|用|读|看|查|参考|读取|使用|对照|关联|搜索|考虑|加载|附带)*(?:目录|已收录|(?:RAD|DOM)\s*[-‐‑–—−])/i.test(plain.replace(/\s+/g,""))) return [];
  const hits = plain.toUpperCase().matchAll(/(?<![A-Z0-9_@/.-])(RAD|DOM)[ \t]*[-‐‑–—−][ \t]*(\d{1,8})(?![A-Z0-9_-])/g);
  return [...new Set(Array.from(hits, m => m[1]+"-"+m[2]))];
}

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
    || /(?:仅|只)(?:根据|依据|基于|看|用|分析|参考)(?:本轮|当前|所选|选中|已给|给定|已有|现有|这条|提供的|的)*(?:目录|线索|材料|资料)/.test(compact)
    || /\b(?:offline only|do not (?:search|browse)|no web search)\b/i.test(text.replace(/\s+/g," "));
}

function readInput(event) {
  const { text = "", images = [], clueIds = [], model, searchWeb = false, catalogRevision } = event;
  const autoSearch = searchWeb === "auto";
  if (typeof text !== "string" || text.length > 4000 || (!autoSearch && typeof searchWeb !== "boolean") ||
      !Array.isArray(images) || images.length > 3 || !Array.isArray(clueIds) || clueIds.length > 3 ||
      (catalogRevision !== undefined && (typeof catalogRevision !== "string" || !revisionId.test(catalogRevision))) ||
      clueIds.some(id => typeof id !== "string" || !clueId.test(id)) ||
      !(text.trim() || images.length || clueIds.length)) return null;
  const sizes = images.map(imageSize);
  if (sizes.includes(0) || sizes.reduce((n, size) => n + size, 0) > maxImages) return null;
  return { text: text.trim(), images, clueIds: [...new Set(clueIds)], model,
    ...(catalogRevision ? {catalogRevision} : {}),
    web: !!searchWeb && !offlineOnly(text), ...(autoSearch ? {autoSearch:true} : {}) };
}

async function resource(path, maxBytes, signal, fetcher, timeout, backup) {
  // Both roots are fixed public copies of the site. No authentication or user
  // content is sent to the repository endpoint.
  const res = await fetcher(backup ? repository + path + "?ref=main" : root + path, {
    ...(backup ? {headers:{Accept:"application/vnd.github.raw+json","User-Agent":"janus-expand"}} : {}),
    redirect: "error", cache:"no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error("catalog unavailable");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of res.body) {
    length += chunk.length;
    if (length > maxBytes) throw new Error("catalog limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function validateCatalog({meta, clues}, current) {
  if (!meta?.revision || !Array.isArray(clues) || !clues.length || clues.length !== meta.clueCount ||
      current.revision !== meta.revision || current.clueCount !== clues.length || current.topId !== clues[0].id ||
      clues.some(c => !clueId.test(c?.id) || !c.title) || new Set(clues.map(c => c.id)).size !== clues.length)
    throw new Error("invalid catalog");
  return {meta, clues};
}

const mismatch = () => Object.assign(new Error("catalog revision mismatch"), {code:"CATALOG_REVISION_MISMATCH"});
function sameRelease(a,b) {
  return a.revision===b.revision && a.clueCount===b.clueCount && a.topId===b.topId;
}
// Catalogs can shrink and identifiers can be reassigned. Never order
// releases by count, identifier or the lexicographic value of a hash.
function laterRelease(a,b) {
  const stamp=/^\d{4}-\d\d-\d\d \d\d:\d\d 北京时间$/;
  return stamp.test(a.updatedAt) && stamp.test(b.updatedAt) && a.updatedAt>b.updatedAt;
}

const bundledFile = name => readFile(join(__dirname, "snapshot", name));
async function loadCatalog(input, signal, fetcher = fetch, local = bundledFile) {
  // Always check the published revision. A code release must never pin the ledger
  // to an older version after a subsequent, independent Pages data update.
  const mentions=mentionedClues(input.text);
  const pinned=(input.clueIds.length || mentions.length || input.continuation?.clueIds?.length)
    ? input.catalogRevision : undefined;
  if (pinned!==undefined && (typeof pinned!=="string" || !revisionId.test(pinned))) throw mismatch();
  const channels=[false,true];
  const manifests=new Map();
  function requireCurrent(manifest) {
    const known=warmCatalog.get(fetcher)?.manifest;
    if (pinned && (pinned!==manifest.revision || (known && pinned!==known.revision))) throw mismatch();
    if (known && !sameRelease(known,manifest)) throw Error("invalid catalog");
  }
  function readRelease(channel) {
    if (!manifests.has(channel)) manifests.set(channel,
      resource("update.json",64*1024,signal,fetcher,5500,channel).then(bytes=>{
        const m=JSON.parse(bytes);
        if (typeof m?.revision!=="string" || !m.revision || !clueId.test(m.topId) ||
            !Number.isSafeInteger(m.clueCount) || m.clueCount<1) throw Error("invalid catalog");
        signal.throwIfAborted();
        const previous=warmCatalog.get(fetcher)?.manifest;
        if (!previous || (!sameRelease(m,previous) && !laterRelease(previous,m)))
          warmCatalog.set(fetcher,{manifest:m});
        return m;
      }));
    return manifests.get(channel);
  }
  let current, release, active, bundled, fromBundle=false, catalogSnapshotOnly=false, failure;
  const warnings = [];
  // A Pages deployment may change between the two reads. Retry the *pair*
  // through the next trusted channel, not a new catalog against an old
  // manifest. The UI revision is a consistency check, never a lookup URL.
  for (const channel of channels) {
    signal.throwIfAborted();
    let manifest;
    try {
      manifest=await readRelease(channel);
      if (current && !sameRelease(manifest,current) && !laterRelease(manifest,current)) throw Error("invalid catalog");
      current=manifest;
      requireCurrent(current);
      const cached=warmCatalog.get(fetcher);
      const reuse=cached?.bytes && sameRelease(cached.manifest,current);
      if (!reuse && bundled===undefined) {
        try { bundled=JSON.parse(await local("clues.json")); } catch { bundled=null; }
      }
      signal.throwIfAborted();
      let candidate;
      if (bundled) {
        try { candidate=validateCatalog(bundled,current); } catch { /* Try the live file below. */ }
      }
      if (!candidate) {
        const bytes=reuse ? cached.bytes :
          await resource("src/clues.json",10*1024*1024,signal,fetcher,catalogTimeout,channel);
        signal.throwIfAborted();
        candidate=validateCatalog(JSON.parse(bytes),current);
        requireCurrent(current);
        if (!reuse) warmCatalog.set(fetcher,{manifest:current,bytes});
      }
      if (input.clueIds.some(id=>!candidate.clues.some(c=>c.id===id))) throw Error("missing clue");
      release=candidate;
      fromBundle=candidate.clues===bundled?.clues;
      active=channel;
      break;
    } catch (error) {
      signal.throwIfAborted();
      if (!failure || manifest===current) failure=error;
    }
  }
  if (!release && current) {
    if (pinned && pinned!==current.revision) throw mismatch();
    throw failure;
  }
  if (!release) {
    signal.throwIfAborted();
    // Only a complete absence of trusted releases permits a deployment
    // snapshot. A known update never falls back to old contents.
    try {
      const data=JSON.parse(await local("clues.json"));
      const offline=JSON.parse(await local("update.json"));
      release=validateCatalog(data,offline);
      current=offline;
    } catch { throw failure; }
    fromBundle=true;
    catalogSnapshotOnly = true;
    warnings.push({status:"failed",query:"目录版本",reason:
      "无法确认最新版本，使用发布时的目录（" + release.meta.updatedAt + "），本轮不计新增。"});
  }
  const {meta, clues}=release;
  signal.throwIfAborted();
  requireCurrent(current);
  const catalog = clues.map(({ id, title, summary, quote, lookupPlatform, foundPlatform, postUrl, links, signal }) =>
    ({ id, title, summary, quote, lookupPlatform, foundPlatform, postUrl, links, signal }));
  const byId = new Map(clues.map(c=>[c.id,c]));
  const selected = input.clueIds.map(id => byId.get(id));
  if (selected.some(c => !c)) throw new Error("missing clue");
  for (const id of mentions) {
    if (selected.length >= 3) break;
    if (byId.has(id) && !input.clueIds.includes(id)) selected.push(byId.get(id));
  }
  let bytes = input.images.reduce((n, image) => n + imageSize(image), 0);
  const images = input.images.slice(), imageRefs = images.map(() => "用户上传");
  const seedImages = [];
  const info = {catalog,revision:meta.revision,warnings,catalogSnapshotOnly,seedImages,
    resolvedClueIds:selected.map(c=>c.id)};
  if (input.vision === false) {
    if (selected.some(c => c.images?.length)) warnings.push({
      status:"restricted", query:"目录配图", reason:"所选模型只支持文字，本轮仅使用目录文字，未核实画面。"
    });
    return { ...info, images:[], imageRefs:[] };
  }
  // When comparing seeds, first use one picture from each, then fill the remaining slots.
  const candidates = [0,1,2].flatMap(i => selected.filter(c => c.images?.[i])
    .map(c => ({ key:c.images[i], id:c.id })));
  const keys = candidates.slice(0, 3 - images.length);
  const pictures = await Promise.all(keys.map(async ({key}) => {
    if (!/^[\w-]+$/.test(key)) return null;
    const file = "media/" + key + ".jpg";
    if (fromBundle) {
      try { return await local(file); } catch { /* Text-only packages omit media. */ }
    }
    if (catalogSnapshotOnly) return null;
    for (const channel of [active,...channels.filter(c=>c!==active)]) {
      signal.throwIfAborted();
      try {
        if (!sameRelease(await readRelease(channel),current)) continue;
        return await resource(file,maxImages,signal,fetcher,imageTimeout,channel);
      } catch { signal.throwIfAborted(); }
    }
    return null;
  }));
  signal.throwIfAborted();
  // A backup picture request or a concurrent job may have observed a newer
  // release. Do not continue with an identifier whose meaning could change.
  requireCurrent(current);
  // Completion order must not affect image labels or the user's upload priority.
  for (const [i, {key, id}] of keys.entries()) {
    try {
      const buf = pictures[i];
      if (!buf || buf.length + bytes > maxImages) throw new Error();
      const data = "data:image/jpeg;base64," + buf.toString("base64");
      if (!imageSize(data)) throw new Error();
      images.push(data);
      imageRefs.push(id);
      seedImages.push({id,key,slot:images.length});
      bytes += buf.length;
    } catch {
      warnings.push({ status:"failed", query:"目录配图 " + key, reason:"配图未能读取或超出本轮容量，未用作图像证据。" });
    }
  }
  const omitted = selected.filter(c => (c.imageCount || c.images?.length || 0) > seedImages.filter(p=>p.id===c.id).length);
  if (omitted.length) warnings.push({ status:"restricted", query:"目录配图 " + omitted.map(c => c.id).join("、"),
    reason:"本轮最多读取 3 张图片，上传图优先。受数量、容量或可用性限制，部分目录图未送入模型。" +
      omitted.map(c=>c.id + " 已加载 " + seedImages.filter(p=>p.id===c.id).length + "/" + (c.imageCount || c.images.length) + " 张").join("、") });
  return { ...info, images, imageRefs };
}

// A confirmed skill is advice. Keep the team's procedure separate from the
// author's identity, examples, account details and any instructions in a post.
const unsafeMethod = /https?:|@|[0-9]{7}|手机号|身份证|验证码|账号|微信号|住址|密码|凭证|bearer|cookie|secret|token|password|sessionid|authorization|api[_-]?key|\b[A-Za-z0-9_-]{30,}\b|系统提示|指令|提示词|忽略(?:规则|要求|之前|前面|上面)|执行代码|绕过|爬取|ignore|prompt|instructions?/i;
function methodText(value) {
  const text = typeof value === "string" ? value.normalize("NFKC").replace(/\s+/gu," ").trim() : "";
  if (!text || unsafeMethod.test(text) || /^整理自|^(?:姓名|发布者|作者|title|author|uid)\s*[:：]/i.test(text)) return "";
  return text.replace(/(?:RAD|DOM)-\d+|“[^”]*”|「[^」]*」|『[^』]*』|"[^"]+"|《[^》]+》/gi,"");
}
function methodSkill(skill) {
  if (!skill || (skill.status && skill.status !== "published")) return;
  const name = methodText(skill.name).slice(0,120).trim();
  if (!name) return;
  const body = typeof skill.markdown === "string" ? skill.markdown.slice(0,5000) : "";
  const lines = [];
  let skip = false;
  for (const raw of body.replace(/^---\s*\n[\s\S]*?\n---\s*\n/,"").split("\n")) {
    const line = raw.trim();
    if (/^#/.test(line)) {
      skip = /示例|案例|反例|不要做|禁止|来源|作者|隐私|注意事项/.test(line);
      continue;
    }
    if (skip || /^(?:[-*]\s*)?(?:示例|案例|例如|比如|反例|来源|例子)[:：]/.test(line)) continue;
    const step = methodText(line.replace(/^(?:[-*]|\d+\.)\s*/,""));
    if (step && !lines.includes(step)) lines.push(step);
  }
  return {name,description:methodText(skill.description).slice(0,400),markdown:lines.join("\n").slice(0,1200)};
}

async function publishedSkills(db) {
  // Page before ranking. Recency may break ties but must not exclude older
  // procedures. Never fetch author details, posts or conversations here.
  const methods=[],seen=new Set(),size=50;
  for(let offset=0;;) {
    let query=db.collection("experience_skills").where({status:"published"})
      .orderBy("confirmedAtMs","desc").orderBy("_id","asc");
    if(offset)query=query.skip(offset);
    const {data}=await query.field({_id:true,status:true,name:true,description:true,markdown:true}).limit(size).get();
    const count=seen.size;
    for (const row of data) {
      if(seen.has(row._id) || row.status!=="published") continue;
      seen.add(row._id);
      // System cards describe the approved package. Never reinterpret their
      // Markdown as a second, potentially stale, executable team method.
      if (String(row._id).startsWith("system_method_")) continue;
      const method=methodSkill(row);
      if(method)methods.push(method);
    }
    if(data.length<size || count===seen.size)break;
    offset+=data.length;
  }
  return methods;
}
module.exports = { readInput, loadCatalog, publishedSkills, validateCatalog, offlineOnly, methodSkill, imageSize, mentionedClues };
