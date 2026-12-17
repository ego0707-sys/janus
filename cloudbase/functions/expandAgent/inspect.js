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
const { linkCollector } = require("./work-links");

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_PAGE_IMAGE_BYTES = 2 * MAX_IMAGE_BYTES;
const MAX_IMAGES = 3;
const MAX_IMAGE_REQUESTS = 6; // 包含重定向、失败、重复图片。
const PAGE_TIMEOUT_MS = 9000;
const MULTI_IMAGE_TIMEOUT_MS = 15000; // 从原页开始计时，包含正文及所有图片。
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const RESTRICTED = new Set([401, 402, 403, 407, 429, 451]);

class PageError extends Error {
  constructor(message, status = "failed", imageFailure = "network") {
    super(message);
    this.status = status;
    this.imageFailure = status === "restricted" ? "restricted" : imageFailure;
  }
}

// 原件风险在下载图片前判断。预防报道、隐私教育和商品开盒本身不构成原件。
class ProtectedPage extends Error {}
const personal = /身份证|证件|护照|户籍|户口本|住址|家庭地址|手机号|真实姓名|私人电话|个人(?:资料|信息|隐私)|隐私照/;
const exposure = /开盒|挂人|人肉搜索|曝光|公开|泄[露漏]|公布|流出|无打码|未打码|正反面|原件|原图/;
const minors = /未成年|未满18岁|(?<!\d)(?:[1-9]|1[0-7])岁|儿童|[男女幼]童|小学生|初中生/;
const exploitation = /性剥削|性虐待|裸照|裸图|裸体视频|(?:不雅|私密|色情|淫秽)(?:图|照|视频|影像|资源|材料)/;
const prevention = /防范|谨防|预防|保护|避免|拒绝|不要|防止|请勿|切勿|禁止|打击|严禁|谴责|制止|严查|警惕|提醒|风险|辟谣|危害|维权|报警|报道|治理|警方|科普|法律责任|教程|模板/;
const near = (a, b) => "(?:" + a.source + ").{0,18}(?:" + b.source + ")|(?:" + b.source + ").{0,18}(?:" + a.source + ")";
const doxxing = /(?:开盒|挂人)(?:墙|帖|名单|资料|记录|信息|档案|原图|截图|本人|博主|她|他|曝光|实名|网友|同学|同事|账号|@|隐私|某人|某某)|^(?:开盒|挂人)$/;
const risk = new RegExp([near(personal, exposure), near(minors, exploitation), doxxing.source].join("|"), "g");

function protectedMaterial(...parts) {
  const fields = parts.flatMap(p => typeof p === "string" ? p :
    [p?.title, p?.snippet, p?.description, p?.text, p?.comments, p?.url, p?.imageUrl, p?.previewUrl]);
  return fields.some(raw => {
    if (typeof raw !== "string" || !raw) return false;
    let text = raw.slice(0, 16000);
    if (/^https?:/i.test(text)) {
      try { text = decodeURIComponent(text); } catch { /* 仍检查未编码部分 */ }
    }
    return text.normalize("NFKC").split(/[。!！?？;；\n]/).some(line => {
      const s = line.replace(/[\s\u200B-\u200D\uFEFF]+/gu, "");
      if (/(?:身份证(?:件)?号?|护照号|手机号|证件号)码?[:是]?[\d-]{8,}/.test(s)) return true;
      for (const hit of s.matchAll(risk)) {
        const context = s.slice(Math.max(0, hit.index - 16), hit.index + hit[0].length + 10);
        if (!prevention.test(context) || /附(?:件|原图)|点击下载|打包下载|原件下载|原图见|未打码原图/.test(context)) return true;
      }
      return false;
    });
  });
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

async function readBytes(res, limit, budget) {
  if (budget) limit = Math.min(limit, budget.remaining);
  if (Number(res.headers["content-length"]) > limit) throw new PageError("原页超过读取上限", "failed", "size");
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (budget) budget.remaining -= chunk.length;
    if (size > limit) throw new PageError("原页超过读取上限", "failed", "size");
    chunks.push(chunk);
  }
  let bytes = Buffer.concat(chunks);
  const encoding = (res.headers["content-encoding"] || "identity").toLowerCase();
  if (encoding !== "identity") {
    const unpack = new Map([["gzip", zlib.gunzipSync], ["deflate", zlib.inflateSync], ["br", zlib.brotliDecompressSync]]).get(encoding);
    if (!unpack) throw new PageError("原页压缩格式不支持", "failed", "format");
    try {
      bytes = unpack(bytes, { maxOutputLength: limit });
    } catch (error) {
      if (budget && error.code === "ERR_BUFFER_TOO_LARGE") {
        budget.remaining -= limit - size;
        throw new PageError("原页超过读取上限", "failed", "size");
      }
      if (budget) throw new PageError("配图压缩数据无效", "failed", "format");
      throw error;
    }
    if (budget) budget.remaining -= Math.max(0, bytes.length - size);
  }
  return bytes;
}

async function readImage(res, budget) {
  const mime = (res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new PageError("不支持的配图格式", "failed", "format");
  const bytes = await readBytes(res, MAX_IMAGE_BYTES, budget);
  let dimensions;
  try { dimensions = imageSize(bytes); } catch { throw new PageError("配图格式无效", "failed", "format"); }
  const { type, width, height } = dimensions;
  if (mime !== "image/" + (type === "jpg" ? "jpeg" : type)) throw new PageError("配图类型不匹配", "failed", "format");
  if (!(width >= 100 && height >= 100 && width <= 8192 && height <= 8192 && width * height <= 16000000)) {
    throw new PageError("配图尺寸不符合核查条件", "failed", "size");
  }
  return {
    image: "data:" + mime + ";base64," + bytes.toString("base64"),
    imageHash: crypto.createHash("sha256").update(bytes).digest("hex")
  };
}

async function readBody(res, requireImages, target) {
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
  const page = plain ? { text: clean(decoded, 12000), title: "", comments: "", publishedAt: "" } : parsePage(decoded,target);
  if (protectedMaterial(page, ...(page.imageSources || []).flatMap(i => [i.label, i.src]))) throw new ProtectedPage();
  // Some sites return an HTTP 200 shell at many distinct post URLs. Its
  // identical body is neither article evidence nor proof of a shared original.
  const stub = page.text.normalize("NFKC").replace(/[\s\u200B-\u200D\uFEFF.。!，,·]+/gu, "");
  const dynamic = message => {
    const error=new PageError(message,"restricted");
    // This flag never permits retrying the same URL or following links
    // inside a shell. Even an ambiguous login/challenge suppresses it.
    if ((!stub || /^(?:pleasewait|loading|正在加载中?|加载中|请稍候|请稍等|请耐心等待)+$/i.test(stub)) &&
        !/登录|登陆|身份|验证|访问受限|访问过于频繁|扫码|人机|滑块|验证码|sign[\s_-]?in|log[\s_-]?in|captcha|challenge|blocked|forbidden|access denied|just a moment|rate.limit/i.test(decoded))
      Object.assign(error,{dynamicOnly:true,message:"原页只显示等待或加载提示，未取得正文"});
    return error;
  };
  if (stub.length <= 100 && /^(?:pleasewait|loading|justamoment|正在加载中?|加载中|请稍候|请稍等|请耐心等待)+$/i.test(stub)) {
    throw dynamic("原页只显示等待或加载提示，未取得正文");
  }
  const gate = /请先登录|登录后(?:才可|可|才能)?(?:继续)?查看(?:全文|内容|笔记)|请完成.{0,8}验证|完成(?:安全|人机|滑块)?验证后(?:即)?可(?:继续)?访问|访问过于频繁|出于安全原因|verify you are human|enable javascript|sign in to (?:view|continue)/i;
  if ((!page.text && (!requireImages || !page.imageSources?.length || /登录|验证|sign in|log ?in/i.test(page.title))) ||
      /安全验证|访问受限|登录验证|access denied|just a moment|captcha/i.test(page.title) ||
      gate.test(page.text.slice(0, 640)) || (page.text.length < 160 && /扫码登录|登录后查看|打开.{0,10}查看全文|登录 \/ 注册|^log ?in\b/i.test(page.text))) {
    throw dynamic("未取得公开正文，可能需要登录、验证或动态加载");
  }
  return { ...page, contentHash };
}

const clean = (value, max) => value.replace(/\s+/g, " ").trim().slice(0, max);
const OMIT = new Set(["script", "style", "noscript", "template", "iframe", "svg", "canvas", "nav", "footer", "textarea"]);
const BLOCK = new Set(["br", "div", "p", "article", "section", "li", "tr", "h1", "h2", "h3"]);
const COMMENT = /(?:^|\s)(?:comments?|comment[-_](?:list|item|body|content|text)|comments[-_](?:list|container)|reply[-_](?:list|item|content)|评论区|评论列表)(?:$|\s)/i;
const ORNAMENT = /(?:^|[\s./_-])(?:avatars?|icons?|logos?|profile(?:[-_]?images?)?|emojis?|smilies|sprites?|qr[-_]?code|share[-_]?buttons?|ads?|advertisement|recommend(?:ed|ations)?|related|tracking|pixels?|spacer|placeholder|blank)(?:$|[\s./_-])|头像|二维码|表情包按钮/i;

function articleImage(attrs) {
  const tiny = [attrs.width, attrs.height].some(size => /^\d+(?:px)?$/i.test(size) && parseInt(size, 10) < 100) ||
    /(?:^|;)\s*(?:width|height)\s*:\s*(?:0\b|\d{1,2}(?:\.\d+)?px\b)/i.test(attrs.style || "");
  if (tiny || /^(?:presentation|none)$/i.test(attrs.role)) return;
  const src = (attrs.src || "").trim();
  const lazy = !src || /^(?:data:|blob:|#)|(?:^|\/)(?:placeholder|blank|spacer)\./i.test(src);
  const value = lazy ? (attrs["data-src"] || attrs["data-original"] || "").trim() : src;
  if (!value || value.length > 4096 || /^(?:data:|blob:|#)/i.test(value)) return;
  return { src: value, label: clean((attrs.alt || "") + " " + (attrs.title || ""), 192) };
}

function decorativeURL(url) {
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { return true; }
  return ORNAMENT.test(url.hostname + path);
}

// 说明文字只用于排序，不会进入正文、评论或判定证据。
function rankImages(sources, base, candidate, focus) {
  const normalize = s => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const query = normalize(typeof focus === "string" ? focus.slice(0, 320) : "");
  const items = [];
  for (const { src, label } of sources) {
    let url;
    try { url = pageURL(src, base); } catch { continue; }
    if (decorativeURL(url) || url.href === base.href) continue;
    const terms = new Set();
    const text = normalize(label);
    for (let i = 1; i < text.length; i++) {
      const pair = text.slice(i - 1, i + 1);
      if (query.includes(pair)) terms.add(pair);
    }
    items.push({ url, exact: url.href === candidate?.imageUrl, score: terms.size });
  }
  items.sort((a, b) => b.exact - a.exact || b.score - a.score);
  return [...new Map(items.map(item => [item.url.href, item.url])).values()];
}

function parsePage(html,target) {
  const stack = [];
  const links=linkCollector();
  let text = "", comments = "", title = "", ogTitle = "", publishedAt = "";
  const articleImages = [], markedImages = [];
  let articles = 0, hasBase = false;
  function append(str) {
    const el = stack.at(-1);
    if (el?.hidden) return;
    if (el?.title) {
      if (title.length < 256) title += str;
      return;
    }
    if (el?.head) return;
    links.append(el,str);
    // A recommendation title belongs to a different publication. Never
    // use its words to verify this post or the surrounding comments.
    if (el?.anchor && (el.group || el.anchor.commentLink)) return;
    // Keep quotations from replies out of the evidence for the post itself.
    if (el?.comment) {
      if (comments.length < 8000) comments += str;
    } else if (text.length < 24000) text += str;
  }
  new Parser({
    onopentag(name, attrs) {
      if (stack.length > 160) throw new PageError("原页结构超过解析上限");
      const parent = stack.at(-1);
      const hidden = parent?.hidden || OMIT.has(name) || attrs.hidden !== undefined || /^true$/i.test(attrs["aria-hidden"]) ||
        /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style || "");
      const comment = parent?.comment || COMMENT.test([attrs.itemprop, attrs.id, attrs.class, attrs["aria-label"]].join(" "));
      if (!hidden && comment && !parent?.comment) {
        // Even inline comment elements should not join two unrelated fragments.
        append(" ");
        if (comments.length && comments.length < 8000) comments += " ";
      }
      const article = parent?.article || name === "article" || attrs.itemprop === "articleBody";
      const decoration = parent?.decoration || ["aside", "header", "button"].includes(name) ||
        /avatar|icon|logo|profile|emoji|头像|表情/i.test([attrs.class, attrs.id, attrs.alt].join(" ")) ||
        ORNAMENT.test([attrs.class, attrs.id, attrs["aria-label"], attrs.itemprop].join(" ")) ||
        /(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?\s*(?:;|$)/i.test(attrs.style || "");
      if (!hidden && name==="a" && (parent?.comment || parent?.group)) append(" ");
      stack.push({ hidden, comment, article, decoration, head: parent?.head || name === "head", title: name === "title" });
      if (hidden) return;
      links.open(stack.at(-1),parent,name,attrs,target);
      if (BLOCK.has(name)) append(" ");
      const key = attrs.property || attrs.name || attrs.itemprop;
      if (name === "meta" && key === "og:title") ogTitle = attrs.content || "";
      if (name === "base" && attrs.href) hasBase = true;
      if (article && !parent?.article && !comment) articles++;
      // 只查明确标注的正文图片。分享封面、头像、评论配图及列表页均不作为正文证据。
      const found = article ? articleImages : markedImages;
      if (found.length < 12 && name === "img" && (article || attrs.itemprop === "image") &&
          !parent?.head && !comment && !decoration) {
        const image = articleImage(attrs);
        if (image && !found.some(item => item.src === image.src)) found.push(image);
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
      links.close(stack.pop(),stack.at(-1));
    }
  }).end(html);
  const found = articles ? articleImages : markedImages;
  const imageSources = articles > 1 ? [] : found.filter(({ src }) => !hasBase || /^https?:\/\//i.test(src));
  const related=links.finish(target,hasBase,protectedMaterial);
  return { title: clean(title || ogTitle, 200), publishedAt, text: clean(text, 12000), comments: clean(comments, 4000), imageSources,
    ...(related.length ? {related} : {}) };
}

function createInspector({ signal, lookup = dns.lookup, request = requestPage, timeoutMs = MULTI_IMAGE_TIMEOUT_MS } = {}) {
  return async function inspect({ url, requireImages = false, multiImage = false, candidate, focus, allowRedirect }) {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    const started = performance.now();
    const pageMs = Math.min(PAGE_TIMEOUT_MS, timeoutMs);
    const totalMs = Math.min(MULTI_IMAGE_TIMEOUT_MS, timeoutMs);
    let timer = setTimeout(stop, pageMs);
    signal?.addEventListener("abort", stop, { once: true });
    let current, page;
    const budget = { remaining: MAX_PAGE_IMAGE_BYTES, restricted: false };
    const visited = new Set();
    async function fetchResource(target, image) {
      for (let hop = 0; hop <= 3; hop++) {
        ctrl.signal.throwIfAborted();
        if (protectedMaterial(target.href)) throw new ProtectedPage();
        if (image) {
          if (visited.size >= MAX_IMAGE_REQUESTS || visited.has(target.href) ||
              target.href === current.href || decorativeURL(target)) throw new PageError("跳过重复或非正文配图");
          visited.add(target.href);
        }
        const res = await getPage(target, lookup, request, ctrl.signal, image);
        try {
          const code = res.statusCode;
          if (REDIRECTS.has(code)) {
            target = pageURL(res.headers.location, target);
            if (!image && allowRedirect && !allowRedirect(target.href))
              throw new PageError("跳转地址超出本次核查范围，已停止", "restricted");
            continue;
          }
          if (RESTRICTED.has(code)) {
            if (image) budget.restricted = true;
            throw new PageError("原页限制访问，HTTP " + code, "restricted");
          }
          if (code !== 200) throw new PageError("原页读取失败，HTTP " + code);
          return { target, data: image ? await readImage(res, budget) : await readBody(res, requireImages === true, target) };
        } finally {
          res.destroy();
        }
      }
      throw new PageError("原页重定向次数过多");
    }
    async function run() {
      if (protectedMaterial(candidate)) throw new ProtectedPage();
      current = pageURL(url);
      const { target, data: { imageSources = [], ...body } } = await fetchResource(current, false);
      current = target;
      page = { status: "ok", ...body };
      if (requireImages !== true) return page;
      // Only a URL independently present in the article can be verified.
      // A search thumbnail may choose among these, never supply a missing one.
      const declared = rankImages(imageSources, current, candidate, focus);
      const audit = multiImage === true ? { declared: declared.length, attempted: 0, saved: 0, stop: "complete" } : null;
      if (audit) page.imageAudit = audit;
      if (!declared.length) return { ...page, imageReason: "未找到明确属于正文的可核查配图" };
      if (audit && totalMs > pageMs) {
        const elapsed = performance.now() - started;
        if (elapsed >= pageMs) stop();
        ctrl.signal.throwIfAborted();
        clearTimeout(timer);
        timer = setTimeout(stop, totalMs - elapsed);
      }
      const hashes = new Set();
      for (const imageSrc of multiImage === true ? declared : declared.slice(0, 1)) {
        if (visited.has(imageSrc.href)) continue;
        if (hashes.size >= MAX_IMAGES || visited.size >= MAX_IMAGE_REQUESTS || budget.remaining <= 0) {
          if (audit) audit.stop = budget.remaining <= 0 && hashes.size < MAX_IMAGES ? "size" : "limit";
          break;
        }
        try {
          // attempted 按候选计数。重定向的实际请求另受 MAX_IMAGE_REQUESTS 限制。
          if (audit) audit.attempted++;
          const image = await fetchResource(imageSrc, true);
          ctrl.signal.throwIfAborted();
          if (hashes.has(image.data.imageHash)) {
            if (audit?.stop === "complete") audit.stop = "duplicate";
            continue;
          }
          hashes.add(image.data.imageHash);
          const entry = { imageUrl: image.target.href, ...image.data };
          if (!page.image) Object.assign(page, entry);
          else (page.additionalImages ??= []).push(entry);
          if (audit) {
            audit.saved = hashes.size;
            if (hashes.size === MAX_IMAGES) audit.stop = "complete";
          }
        } catch (error) {
          if (error instanceof ProtectedPage) throw error;
          // 某张图失效时仍可核查同一正文中的其他图。任务取消或整页超时则立即停止。
          ctrl.signal.throwIfAborted();
          if (audit) audit.stop = error instanceof PageError ? error.imageFailure : "network";
          if (budget.restricted) break;
        }
      }
      if (budget.restricted && !page.image) return { ...page, imageReason: "原页配图限制访问，已停止读取" };
      return page.image ? page : { ...page, imageReason: "原页配图未通过读取或格式核查" };
    }
    let result;
    try {
      signal?.throwIfAborted();
      // 系统 DNS 查询不可取消，整体截止时间必须涵盖域名解析与全部重定向。
      const cancelled = new Promise((_, reject) => ctrl.signal.addEventListener("abort", () => reject(ctrl.signal.reason), { once: true }));
      result = await Promise.race([run(), cancelled]);
    } catch (error) {
      if (error instanceof ProtectedPage) return { status: "restricted", privacy: true, reason: "内容涉及个人隐私或未成年人保护，已停止读取" };
      if (page?.imageAudit && ctrl.signal.aborted) page.imageAudit.stop = "timeout";
      if (page && !signal?.aborted) result = page.image ? page : { ...page, imageReason: "原页配图未通过读取或格式核查" };
      else if (error instanceof PageError) result = { status: error.status, reason: error.message,
        ...(error.dynamicOnly===true?{dynamicOnly:true}:{}) };
      else result = { status: "failed", reason: signal?.aborted ? "调查已中止" : ctrl.signal.aborted ? "原页核查超时" : "原页连接或解析失败" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
    return { ...result, url: current?.href || "", source: current?.hostname || "", checkedAt: new Date().toISOString() };
  };
}

module.exports = { createInspector, pageURL, protectedMaterial };
