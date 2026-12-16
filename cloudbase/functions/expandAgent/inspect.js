"use strict";

// 仅核查无登录态即可公开读取的原页。搜索摘要、网页脚本和图片说明均不能替代可见文本。
const dns = require("node:dns").promises;
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { Parser } = require("htmlparser2");
const { imageSize } = require("image-size");

const MAX_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const RESTRICTED = new Set([401, 402, 403, 407, 429, 451]);

class PageError extends Error {
  constructor(message, status = "failed") {
    super(message);
    this.status = status;
  }
}

// 排除 IANA 特殊用途网段、组播和云基础设施地址。IPv6 只接受全球单播中的普通地址。
const excluded = new net.BlockList();
const globalV6 = new net.BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const range of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "168.63.129.16/32", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
  "192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
  "224.0.0.0/4", "240.0.0.0/4", "2001::/23", "2001:db8::/32", "2002::/16",
  "2620:4f:8000::/48", "3fff::/20"
]) {
  const [addr, bits] = range.split("/");
  excluded.addSubnet(addr, Number(bits), net.isIPv6(addr) ? "ipv6" : "ipv4");
}

function isPublic({ address, family }) {
  if (!net.isIP(address) || net.isIP(address) !== family || address.includes("%")) return false;
  if (family === 6 && !globalV6.check(address, "ipv6")) return false;
  return !excluded.check(address, family === 6 ? "ipv6" : "ipv4");
}

function pageURL(value, base) {
  if (typeof value !== "string" || !value || value.length > 4096) throw new PageError("原页链接无效");
  let url;
  try { url = new URL(value, base); } catch { throw new PageError("原页链接无效"); }
  const host = url.hostname;
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port ||
      (base?.protocol === "https:" && url.protocol === "http:") ||
      !host.includes(".") || host.length > 253 || net.isIP(host) ||
      host.split(".").some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)) ||
      /\.(localhost|local|localdomain|internal|lan|home|arpa|onion)$/i.test(host)) {
    throw new PageError("仅支持公共网站的标准 HTTP 或 HTTPS 链接", "restricted");
  }
  url.hash = "";
  return url;
}

function requestPage(url, options) {
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    transport.get(url, options, resolve).on("error", reject);
  });
}

async function getPage(url, lookup, request, signal, image) {
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  signal.throwIfAborted();
  if (!addresses.length) throw new PageError("原页域名解析失败");
  if (!addresses.every(isPublic)) throw new PageError("域名未解析到公共网络", "restricted");
  const pin = addresses.find(item => item.family === 4) || addresses[0];
  // 每跳重新校验并锁定本次解析结果。保留主机名供 Host、SNI 与证书校验使用。
  return request(url, {
    signal, agent: false, family: pin.family, rejectUnauthorized: true,
    lookup(host, options, callback) {
      if (host !== url.hostname) return callback(new PageError("原页域名不一致"));
      if (options.all) return callback(null, [pin]);
      callback(null, pin.address, pin.family);
    },
    headers: {
      "User-Agent": "Janus-Expand/1.0",
      "Accept": image ? "image/jpeg,image/png,image/webp" : "text/html,application/xhtml+xml,text/plain",
      "Accept-Encoding": "gzip, deflate, br"
    }
  });
}

async function readBytes(res, limit) {
  if (Number(res.headers["content-length"]) > limit) throw new PageError("原页超过读取上限");
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > limit) throw new PageError("原页超过读取上限");
    chunks.push(chunk);
  }
  let bytes = Buffer.concat(chunks);
  const encoding = (res.headers["content-encoding"] || "identity").toLowerCase();
  if (encoding !== "identity") {
    const unpack = new Map([["gzip", zlib.gunzipSync], ["deflate", zlib.inflateSync], ["br", zlib.brotliDecompressSync]]).get(encoding);
    if (!unpack) throw new PageError("原页压缩格式不支持");
    bytes = unpack(bytes, { maxOutputLength: limit });
  }
  return bytes;
}

async function readImage(res) {
  const mime = (res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new PageError("不支持的配图格式");
  const bytes = await readBytes(res, 512 * 1024);
  const { type, width, height } = imageSize(bytes);
  if (mime !== "image/" + (type === "jpg" ? "jpeg" : type) ||
      !(width >= 100 && height >= 100 && width <= 8192 && height <= 8192 && width * height <= 16000000)) {
    throw new PageError("配图类型或尺寸不符合核查条件");
  }
  return {
    image: "data:" + mime + ";base64," + bytes.toString("base64"),
    imageHash: crypto.createHash("sha256").update(bytes).digest("hex")
  };
}

async function readBody(res, requireImages) {
  const type = res.headers["content-type"] || "";
  if (!/^(text\/(?:html|plain)|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)) {
    throw new PageError("原页非可核查的文本网页", "restricted");
  }
  const bytes = await readBytes(res, MAX_BYTES);
  const plain = /^text\/plain/i.test(type);
  const charset = /charset\s*=\s*["']?([\w.-]+)/i.exec(type)?.[1] ||
    (!plain && /<meta\s+[^>]*charset\s*=\s*["']?([\w.-]+)/i.exec(bytes.subarray(0, 2048).toString("latin1"))?.[1]) || "utf-8";
  const decoded = new TextDecoder(charset).decode(bytes);
  const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
  const page = plain ? { text: clean(decoded, 12000), title: "", comments: "", publishedAt: "" } : parsePage(decoded);
  // Some sites return an HTTP 200 shell at many distinct post URLs. Its
  // identical body is neither article evidence nor proof of a shared original.
  const stub = page.text.normalize("NFKC").replace(/[\s\u200B-\u200D\uFEFF.。!，,·]+/gu, "");
  if (stub.length <= 100 && /^(?:pleasewait|loading|justamoment|正在加载中?|加载中|请稍候|请稍等|请耐心等待)+$/i.test(stub)) {
    throw new PageError("原页只显示等待或加载提示，未取得正文", "restricted");
  }
  const gate = /请先登录|登录后(?:才可|可|才能)?(?:继续)?查看(?:全文|内容|笔记)|请完成.{0,8}验证|完成(?:安全|人机|滑块)?验证后(?:即)?可(?:继续)?访问|访问过于频繁|出于安全原因|verify you are human|enable javascript|sign in to (?:view|continue)/i;
  if ((!page.text && (!requireImages || !page.imageSources?.length || /登录|验证|sign in|log ?in/i.test(page.title))) ||
      /安全验证|访问受限|登录验证|access denied|just a moment|captcha/i.test(page.title) ||
      gate.test(page.text.slice(0, 640)) || (page.text.length < 160 && /扫码登录|登录后查看|打开.{0,10}查看全文|登录 \/ 注册|^log ?in\b/i.test(page.text))) {
    throw new PageError("未取得公开正文，可能需要登录、验证或动态加载", "restricted");
  }
  return { ...page, contentHash };
}

const clean = (value, max) => value.replace(/\s+/g, " ").trim().slice(0, max);
const OMIT = new Set(["script", "style", "noscript", "template", "iframe", "svg", "canvas", "nav", "footer", "textarea"]);
const BLOCK = new Set(["br", "div", "p", "article", "section", "li", "tr", "h1", "h2", "h3"]);
const COMMENT = /(?:^|\s)(?:comments?|comment[-_](?:list|item|body|content|text)|comments[-_](?:list|container)|reply[-_](?:list|item|content)|评论区|评论列表)(?:$|\s)/i;

function parsePage(html) {
  const stack = [];
  let text = "", comments = "", title = "", ogTitle = "", publishedAt = "";
  const found = [];
  let articles = 0, hasBase = false;
  function append(str) {
    const el = stack.at(-1);
    if (el?.hidden) return;
    if (el?.title) {
      if (title.length < 256) title += str;
      return;
    }
    if (el?.head) return;
    // Keep quotations from replies out of the evidence for the post itself.
    if (el?.comment) {
      if (comments.length < 8000) comments += str;
    } else if (text.length < 24000) text += str;
  }
  new Parser({
    onopentag(name, attrs) {
      if (stack.length > 160) throw new PageError("原页结构超过解析上限");
      const parent = stack.at(-1);
      const hidden = parent?.hidden || OMIT.has(name) || attrs.hidden !== undefined || attrs["aria-hidden"] === "true" ||
        /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style || "");
      const comment = parent?.comment || COMMENT.test([attrs.itemprop, attrs.id, attrs.class, attrs["aria-label"]].join(" "));
      if (!hidden && comment && !parent?.comment) {
        // Even inline comment elements should not join two unrelated fragments.
        append(" ");
        if (comments.length && comments.length < 8000) comments += " ";
      }
      const article = parent?.article || name === "article" || attrs.itemprop === "articleBody";
      const decoration = parent?.decoration || ["aside", "header", "button"].includes(name) ||
        /avatar|icon|logo|profile|emoji|头像|表情/i.test([attrs.class, attrs.id, attrs.alt].join(" "));
      stack.push({ hidden, comment, article, decoration, head: parent?.head || name === "head", title: name === "title" });
      if (hidden) return;
      if (BLOCK.has(name)) append(" ");
      const key = attrs.property || attrs.name || attrs.itemprop;
      if (name === "meta" && key === "og:title") ogTitle = attrs.content || "";
      if (name === "base" && attrs.href) hasBase = true;
      if (article && !parent?.article && !comment) articles++;
      // 只查明确标注的正文图片。分享封面、头像、评论配图及列表页均不作为正文证据。
      const src = attrs.src && !/^(data:|blob:|#)/i.test(attrs.src) ? attrs.src : attrs["data-src"];
      if (found.length < 12 && name === "img" && (article || attrs.itemprop === "image") &&
          !parent?.head && !comment && !decoration && src && !/^(data:|blob:|#)/i.test(src) &&
          ![attrs.width, attrs.height].some(size => /^\d+$/.test(size) && +size < 100)) {
        found.push(src);
      }
      if (!publishedAt && !comment && (name === "meta" || name === "time") &&
          (/^(article:published_time|datepublished|pubdate|publishdate|publish_time)$/i.test(key) || attrs.pubdate !== undefined)) {
        const stamp = attrs.datetime || attrs.content || "";
        if (/^\d{4}-\d\d-\d\d/.test(stamp) && stamp.length <= 40 && Number.isFinite(Date.parse(stamp))) publishedAt = stamp;
      }
    },
    ontext: append,
    onclosetag(name) {
      if (BLOCK.has(name)) append(" ");
      stack.pop();
    }
  }).end(html);
  const imageSources = articles > 1 ? [] : found.filter(src => !hasBase || /^https?:\/\//i.test(src));
  return { title: clean(title || ogTitle, 200), publishedAt, text: clean(text, 12000), comments: clean(comments, 4000), imageSources };
}

function createInspector({ signal, lookup = dns.lookup, request = requestPage, timeoutMs = 9000 } = {}) {
  return async function inspect({ url, requireImages = false, candidate }) {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener("abort", stop, { once: true });
    let current, page;
    async function fetchResource(target, image) {
      for (let hop = 0; hop <= 3; hop++) {
        const res = await getPage(target, lookup, request, ctrl.signal, image);
        try {
          const code = res.statusCode;
          if (REDIRECTS.has(code)) {
            target = pageURL(res.headers.location, target);
            continue;
          }
          if (RESTRICTED.has(code)) throw new PageError("原页限制访问，HTTP " + code, "restricted");
          if (code !== 200) throw new PageError("原页读取失败，HTTP " + code);
          return { target, data: image ? await readImage(res) : await readBody(res,requireImages) };
        } finally {
          res.destroy();
        }
      }
      throw new PageError("原页重定向次数过多");
    }
    async function run() {
      current = pageURL(url);
      const { target, data: { imageSources = [], ...body } } = await fetchResource(current, false);
      current = target;
      page = { status: "ok", ...body };
      if (!requireImages) return page;
      // Only a URL independently present in the article can be verified.
      // A search thumbnail may choose among these, never supply a missing one.
      const declared = imageSources.flatMap(src => {
        try { return [pageURL(src,current)]; } catch { return []; }
      });
      const imageSrc = declared.find(u => u.href === candidate?.imageUrl) || declared[0];
      if (!imageSrc) return { ...page, imageReason: "未找到明确属于正文的可核查配图" };
      const image = await fetchResource(imageSrc, true);
      return { ...page, imageUrl: image.target.href, ...image.data };
    }
    let result;
    try {
      signal?.throwIfAborted();
      // 系统 DNS 查询不可取消，整体截止时间必须涵盖域名解析与全部重定向。
      const cancelled = new Promise((_, reject) => ctrl.signal.addEventListener("abort", () => reject(ctrl.signal.reason), { once: true }));
      result = await Promise.race([run(), cancelled]);
    } catch (error) {
      if (page && !signal?.aborted) result = { ...page, imageReason: "原页配图未通过读取或格式核查" };
      else if (error instanceof PageError) result = { status: error.status, reason: error.message };
      else result = { status: "failed", reason: signal?.aborted ? "调查已中止" : ctrl.signal.aborted ? "原页核查超时" : "原页连接或解析失败" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
    return { ...result, url: current?.href || "", source: current?.hostname || "", checkedAt: new Date().toISOString() };
  };
}

module.exports = { createInspector, pageURL };
