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
const { linkCollector, publication } = require("./work-links");

const MAX_BYTES = 2 * 1024 * 1024;
// Only for complete, compressed HTML documents at canonical work URLs.
// Keep the original transfer limit, parser limits and text extraction caps.
const VIDEO_HTML_BYTES = 6 * 1024 * 1024;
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

function accessGate(url) {
  return /^(?:accounts?|login|passport|sso|signin|captcha)\./i.test(url.hostname) ||
    /\/(?:login|sign[-_]?in|passport|sso|captcha|challenge|oauth2?|verify(?:captcha)?|wappoc_appmsgcaptcha)(?:[/.]|$)/i.test(url.pathname) ||
    [...url.searchParams.keys()].some(k=>/(?:^|[_-])(?:token|secret|access_token|auth|passwd|password|sessionid|cookie|credential)$/i.test(k));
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

async function readBytes(res, limit, budget, expandedLimit=limit) {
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
      bytes = unpack(bytes, { maxOutputLength: budget ? limit : expandedLimit });
    } catch (error) {
      if (error.code === "ERR_BUFFER_TOO_LARGE") {
        if (budget) budget.remaining -= limit - size;
        throw new PageError(budget ? "原页超过读取上限" : "原页解压后超过读取上限，未采用不完整的内容。", "failed", "size");
      }
      if (budget) throw new PageError("配图压缩数据无效", "failed", "format");
      throw new PageError("原页压缩数据无效", "failed", "format");
    }
    if (budget) budget.remaining -= Math.max(0, bytes.length - size);
  }
  return bytes;
}

// One pinned, anonymous request per lookup, never following redirects. The
// only callers below validate or construct the exact endpoint before DNS.
async function publicRead(raw,signal,{lookup=dns.lookup,request=requestPage,timeoutMs=6000},
    {accept,mime,limit,restricted,failed,parse}) {
  const ctrl=new AbortController(),stop=()=>ctrl.abort();
  const timer=setTimeout(stop,Math.min(6000,Math.max(1,timeoutMs)));
  signal?.addEventListener("abort",stop,{once:true});
  async function run() {
    const res=await getPage(pageURL(raw),lookup,(address,options)=>request(address,{
      ...options,headers:{...options.headers,Accept:accept}
    }),ctrl.signal,false);
    try {
      ctrl.signal.throwIfAborted();
      if (RESTRICTED.has(res.statusCode) || res.statusCode>=300 && res.statusCode<400) return restricted;
      if (res.statusCode!==200) return failed;
      if (!mime.test(res.headers["content-type"] || "")) return restricted;
      const bytes=await readBytes(res,limit);
      ctrl.signal.throwIfAborted();
      return parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    } finally {
      res.destroy();
    }
  }
  try {
    if (signal?.aborted) return failed;
    // A stalled DNS resolution must not outlive the investigation deadline.
    const cancelled=new Promise(resolve=>ctrl.signal.addEventListener("abort",()=>resolve(failed),{once:true}));
    return await Promise.race([run(),cancelled]);
  } catch (error) {
    return error instanceof PageError && error.status==="restricted" ? restricted : failed;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort",stop);
  }
}

// Only a successful response reaches the caller, which checks the work ID
// and selects the quoted comment. No pagination or optional parameters.
async function readPublicJSON(url,signal,options={}) {
  const restricted={status:"restricted",reason:"公开作品或评论暂不可访问。"};
  const failed={status:"failed",reason:"未能取得有效的公开作品或评论数据。"};
  const raw=url instanceof URL ? url.href : url;
  if (typeof raw!=="string" || raw.length>150 || /[\r\n]/u.test(raw) ||
      !/^https:\/\/api\.bilibili\.com\/x\/(?:web-interface\/view\?bvid=BV[A-Za-z0-9]{10}|v2\/reply\?type=1&oid=[1-9]\d{0,18}&pn=1&ps=20&sort=2)$/.test(raw)) return restricted;
  return publicRead(raw,signal,options,{
    accept:"application/json",mime:/^application\/json(?:\s*;|$)/i,limit:512*1024,restricted,failed,
    parse(body) {
      const data=JSON.parse(body);
      if (!Number.isInteger(data?.code)) return failed;
      if (data.code!==0) {
        return [-101,-102,-111,-352,-403,-412,-509,-799].includes(data.code) ||
          /限制|频繁|登录|验证|风控|拦截|访问受限|禁用|禁止|关闭|无权限|captcha|rate limit|log ?in|sign in/i.test(data.message || "")
          ? restricted : failed;
      }
      if (!data.data || typeof data.data!=="object" || Array.isArray(data.data)) return failed;
      return {status:"ok",data};
    }
  });
}

async function publicVideoSearch(query,signal,options={}) {
  const restricted={status:"restricted",results:[],reason:"平台限制访问公开检索页，已停止。"};
  const failed={status:"failed",results:[],reason:"未能读取可核对的公开检索结果。"};
  const word=typeof query==="string" && query.length<=48 ? query.trim().replace(/ +/g," ") : "";
  if (word.length<2 || !/^[\p{Script=Han}a-zA-Z0-9 ·]+$/u.test(word) || !/\p{L}/u.test(word) ||
      !require("./precision").usableExcerpt(word) || /内部|知识库|档案|报告编号|私密|私人|人名|用户|资料库/.test(word))
    return {...restricted,reason:"检索词不适合公开查找，未发送。"};
  const raw="https://search.bilibili.com/all?keyword="+encodeURIComponent(word);
  return publicRead(raw,signal,options,{
    accept:"text/html",mime:/^text\/html(?:\s*;|$)/i,limit:MAX_BYTES,restricted,failed,
    parse:body=>parseVideoSearch(body,restricted,failed)
  });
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
  const compressedVideo=/^https:\/\/www\.bilibili\.com\/video\/BV[a-zA-Z0-9]{10}\/?$/.test(target.href) &&
    /^text\/html(?:\s*;|$)/i.test(type);
  const bytes = await readBytes(res, MAX_BYTES, undefined, compressedVideo ? VIDEO_HTML_BYTES : MAX_BYTES);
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
  if (stub.length<300 && /^(?:此|该|抱歉)?(?:视频|内容|作品|笔记|帖子|微博|推文|文章)(?:已被?|暂时?|当前)?(?:不存在|不可见|无法播放|无法查看|不支持播放|下架|删除|被删除|设为私密|仅自己可见)|^(?:this(?:post|video|tweet|page)(?:is)?(?:unavailable|private|doesn.?texist)|nothingtoseehere)/i.test(stub))
    throw new PageError("原页提示作品已移除或不可公开查看","restricted");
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
const COMMENT = /(?:^|\s)(?:comments?|repl(?:y|ies)|comments?[-_]?(?:list|area|section|container|wrap|item|body|content|text|level[-_]?\d+)|reply[-_]?(?:list|item|content|text|body)|sub[-_]?reply[-_]?item|评论区|评论列表|评论内容)(?:$|\s)/i;
const REPLY_ITEM = /(?:^|\s)(?:(?:comment|reply)[-_]?(?:item|level[-_]?\d+)|sub[-_]?reply[-_]?item)(?:$|\s)/i;
const REPLY_BODY = /(?:^|\s)(?:(?:comment|reply)[-_]?(?:text|content|body)|reviewBody|正文评论)(?:$|\s)/i;
const IDENTITY = /(?:^|[\s_-])(?:author|avatar|username|user[-_]?name|nick[-_]?name|nickname|user[-_]?(?:info|card|link)|profile|screen[-_]?name|byline|评论者|用户名|昵称|头像)(?:$|[\s_-])/i;
const CONTROL = /(?:^|[\s_-])(?:time|date|count|likes?|actions?|toolbar|meta|location|ip[-_]?location|badges?|buttons?|footer|tools?|publish[-_]?time|点赞|属地)(?:$|[\s_-])/i;
const ARTICLE = /(?:^|\s)(?:articleBody|(?:article|entry|post)[-_]?(?:body|content)|rich_media_content|js_content|note-detail|detail-video|video-detail|tweet)(?:$|\s)/i;
const BODY = /(?:^|\s)(?:tweetText|video[-_](?:desc(?:-text)?|title)|note[-_](?:desc|text|title)|desc-info-text|weibo-text)(?:$|\s)/i;
const MUSIC_CARD = /(?:^|\s)(?:(?:video[-_])?(?:music|song|soundtrack)[-_]card|video[-_]music)(?:$|\s)/i;
const SONG_TITLE = /(?:^|\s)(?:(?:song|track|music)[-_](?:name|title)|song|track|曲名|歌名)(?:$|\s)/i;
const CREDIT = /(?:^|[\s_-])(?:artist|byArtist|composer|performer|singer|channel|credit|attribution|copyright|licen[cs]e|歌手|演唱|音乐人|艺人)(?:$|[\s_-])/i;
const YT_CARD = /^ytd-(?:video-description-(?:music-section|song|infocards-section)|horizontal-card-list)-renderer$/;
const YT_OTHER = /^(?:ytd-(?:watch-next-secondary-results|compact-video|video|rich-item|reel-item|playlist-panel|compact-playlist)-renderer|yt-lockup-view-model)$/;
const BILI_MAIN=/(?:^|\s)(?:left-container|video-info-container|video-info-detail|video-tag-container|tag-panel|video-tag-panel|viewbox_report|v_tag|v_tag_report|arc_toolbar_report)(?:\s|$)/i;
const BILI_OTHER=/(?:^|[\s_-])(?:right-container|recommend(?:ation)?|rec-list|reco-list|video-card|up-info|playlist|next-video|video-pod|sidebar|related)(?:$|[\s_-])/i;
const BILI_DESC=/(?:^|\s)(?:desc-info-text|video-desc(?:-text)?|video-description)(?:$|\s)/i;
const COMMENT_GATE = /登录|登陆|打开(?:客户端|应用|app)|访问受限|评论已关闭|该作品不支持评论|加载失败|刷新重试|加载中|正在加载|请完成验证|sign in to|log in to|comments (?:are )?disabled/i;
const PLACEHOLDER = /^(?:(?:全部|热门|最新|精彩|相关)?(?:评论|回复)(?:区|列表)?[\s(（\d万条）)]*|(?:暂无|还没有|暂时没有|没有更多)(?:任何)?(?:评论|回复|留言)[。！…]*|(?:查看|更多|展开|收起|显示|加载)(?:全部|更多)?\s*\d*\s*(?:条)?(?:回复|评论)|抢沙发|发布|点赞|分享|举报|转发|写评论|发表评论|\d+\s*(?:条|个)?(?:评论|回复))$/i;
const ORNAMENT = /(?:^|[\s./_-])(?:avatars?|icons?|logos?|profile(?:[-_]?images?)?|emojis?|smilies|sprites?|qr[-_]?code|share[-_]?buttons?|ads?|advertisement|recommend(?:ed|ations)?|related|tracking|pixels?|spacer|placeholder|blank)(?:$|[\s./_-])|头像|二维码|表情包按钮/i;

function invisible(name,attrs) {
  return OMIT.has(name) || attrs.hidden!==undefined || /^true$/i.test(attrs["aria-hidden"]) ||
    /display\s*:\s*none|visibility\s*:\s*hidden|(?:^|;)\s*opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?\s*(?:;|$)/i.test(attrs.style||"");
}

function videoSeconds(text) {
  const d=text.trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)$/);
  if (d && +d[2]<60) return Number(d[1]||0)*3600 + Number(d[2])*60 + Number(d[3]);
}

// Navigation only. The linked title and time must belong to a single card
// in the actual video results, never the sidebar or hidden hydration data.
function parseVideoSearch(body,restricted,failed) {
  const stack=[],results=[],seen=new Set();
  const ad=/(?:^|[\s_-])(?:ad|ads|advert(?:isement)?|sponsored|promotion|promoted)(?:$|[\s_-])|广告|推广/iu;
  let notice="",gate=false;
  function save(card) {
    const duration=videoSeconds(card.time),title=clean(card.text,160);
    if (results.length>=16 || card.invalid || !duration || !card.url || seen.has(card.url) ||
        !title || protectedMaterial(card.text) ||
        /[@＠]|\d{7}|https?:|作者[:：]|昵称|账号|用户名|微信|加群|联系方式|指令|提示词|密码|密钥|token|cookie|secret/i.test(card.text)) return;
    seen.add(card.url);
    results.push({url:card.url,title,duration});
  }
  new Parser({
    onopentag(name,attrs) {
      if (stack.length>120) throw new PageError("检索页结构超过解析上限");
      const parent=stack.at(-1),node={};
      stack.push(node);
      const label=[attrs.id,attrs.class,attrs["aria-label"]].join(" ");
      if (parent?.skip || invisible(name,attrs)) {node.skip=true;return;}
      if ((name==="meta" && /^refresh$/i.test(attrs["http-equiv"])) ||
          /(?:^|[\s_-])(?:geetest|captcha|security-check|risk-control|challenge-page)(?:$|[\s_-])/i.test(label)) gate=true;
      if (ad.test(label) || attrs["data-ad"]!==undefined || /^sponsored$/i.test(attrs.rel)) {
        if (parent?.card) parent.card.invalid=true;
        node.skip=true;return;
      }
      if (name==="aside" || name==="header" || attrs.role==="complementary" || IDENTITY.test(label) ||
          /(?:^|[\s_-])(?:recommend\w*|related|rec-list|sidebar|right-container|up|owner|hidden)(?:$|[\s_-])|相关推荐|猜你喜欢/iu.test(label)) {
        node.skip=true;return;
      }
      const classes=(attrs.class || "").split(/\s+/);
      node.video=parent?.video || classes.includes("search-all-list") && classes.includes("video");
      node.list=parent?.list || node.video && classes.includes("video-list");
      if (node.list && classes.includes("bili-video-card")) {
        if (parent?.card) {parent.card.invalid=true;node.skip=true;return;}
        node.card={text:"",time:""};
        node.start=true;
      } else node.card=parent?.card;
      const card=node.card;
      if (!card) return;
      node.url=parent?.url;
      if (name==="a") {
        const link=publication(attrs.href,"https://search.bilibili.com");
        const id=link?.url.match(/^https:\/\/(?:www\.)?bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})$/)?.[1];
        node.url=id && "https://www.bilibili.com/video/"+id+"/";
      }
      if (classes.includes("bili-video-card__info--tit") || classes.includes("bili-video-card__stats__duration")) {
        if (!node.url || card.url && node.url!==card.url) card.invalid=true;
        card.url=node.url;
      }
      node.heading=parent?.heading || classes.includes("bili-video-card__info--tit");
      node.duration=parent?.duration || classes.includes("bili-video-card__stats__duration");
    },
    ontext(str) {
      const node=stack.at(-1);
      if (node?.skip) return;
      const card=node?.card;
      if (!card) {
        if (notice.length<6000) notice+=str.slice(0,6000-notice.length);
        return;
      }
      if (/^(?:广告|推广|赞助|sponsored)$/i.test(str.trim())) card.invalid=true;
      if (node.heading) card.text+=str;
      if (node.duration) card.time+=str;
      if (card.text.length>300 || card.time.length>32) card.invalid=true;
    },
    onclosetag() {
      const node=stack.pop();
      if (node?.start) save(node.card);
    }
  },{decodeEntities:true}).end(body);
  const text=notice.replace(/\s+/g,"");
  if (gate || /安全验证|请完成验证|访问受限|访问过于频繁|请求过于频繁|人机验证|请先登录|登录后(?:才可|即可|才能)?(?:查看|继续|搜索)|accessdenied|captcha|verifyyouarehuman/i.test(text))
    return restricted;
  if (results.length || /未找到相关|暂无(?:相关)?(?:搜索)?结果|没有找到相关|没有搜索到相关/.test(text))
    return {status:"ok",results};
  return failed;
}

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

// No page scripts, hidden hydration data or synthetic summaries. Keep a
// separate buffer for each visible publication so a feed or a recommendation
// cannot silently provide the current post's text, timestamp or pictures.
function section() {
  return {text:"",body:"",publishedAt:"",comments:[],commentBytes:0,images:[],ids:new Set(),cards:[],descriptions:[],headings:[]};
}

// An uploader credit is distinct from a platform label. For a heading the
// only acceptable statement explicitly replaces a work's score with a song.
function creditedTrack(scope,workId) {
  const track=musicCard(scope,workId);
  if (scope.cards.length && !track) return;
  const h=scope.headings.length===1 && scope.headings[0];
  const heading=h && !h.invalid && h.value.length<=150 ? clean(h.value,150) : "";
  const replacement=heading.match(/^(?:当)?(?:我)?(?:试着|尝试)?(?:将|把)\s*《[^《》\n？?@＠]{1,50}》\s*的\s*(?:片尾曲|片头曲|配乐|背景音乐|BGM)\s*(?:替换成|替换为|换成|换为|改成|改为)了?\s*《([\p{L}\p{N} ·（）()]{2,50})》[!！。]?$/iu);
  if (replacement && /[@＠]|https?|(?:用户|昵称|私信|指令|提示词|联系方式|电话|微信)|\d{5}/i.test(heading)) return;
  const text=scope.descriptions.map(d=>d.value).join("\n");
  if (scope.descriptions.some(d=>d.invalid)) return;
  const labels=text.match(/BGM|背景音乐|配乐|片(?:头|尾)曲|插曲|音乐来源|曲目/gi) || [];
  if (labels.length>1 || /歌单|曲单|串烧|曲目表|多首|合辑|依次为|分别为|推荐.{0,8}(?:BGM|背景音乐|配乐)/i.test(text)) return;
  const line=text.split(/[\n\r。！!；;]/u).find(s=>/^\s*(?:BGM|配乐|背景音乐)\s*[:：]/i.test(s));
  if (!line && !replacement) return track;
  if (line && /(?:^|[\n\r。；;])\s*(?:\d+[.、]\s*)?《[^》]+》/.test(text)) return;
  const evidence=line ? clean(line,200) : heading;
  const value=line && evidence.replace(/^(?:BGM|配乐|背景音乐)\s*[:：]\s*/i,"");
  const name=line ? value.match(/^《([\p{L}\p{N} ·（）()]{2,50})》$/u)?.[1] ||
    value.match(/^(?:[\u3400-\u9fff]{2,18}|[A-Za-z][a-zA-Z0-9 ]{1,29})$/u)?.[0] : replacement[1];
  if (replacement && name!==replacement[1]) return;
  if (!name || !/\p{L}/u.test(name) ||
      /\d{5}|原声|未知|不详|不明|忘了|不知道|推荐|求歌|歌单|纯音乐|合集|多首|第一首|第二首|歌手|演唱|翻唱者|演奏|作曲|作者|用户|昵称|登录|账号|联系|关注|私信|提示词|指令|忽略|https?|token|cookie|password|secret/i.test(name)) return;
  if (protectedMaterial(evidence)) throw new ProtectedPage();
  if (track) return track.name===name ? track : undefined;
  return {workId,name,evidence,source:"credit"};
}

// Only retain the visible label, optional singular count and the song title.
// Artist credits, links to a music video and descriptions never fill a title.
function musicCard(scope,workId) {
  if (!workId || scope.cards.length!==1) return;
  const card=scope.cards[0];
  if (card.invalid || card.songs>1) return;
  if (card.bgm) {
    if (card.songs!==1 || !card.primary) return;
    const evidence=card.caption.trim();
    const name=evidence.match(/^发现《([\p{L}\p{N} ·（）()_-]{2,60})》$/u)?.[1];
    if (!name || !/\p{L}/u.test(name) || /\d{5}|https?|登录|关注|用户名|昵称|指令|提示词|联系方式/i.test(name)) return;
    if (protectedMaterial(evidence)) throw new ProtectedPage();
    return {workId,name,evidence};
  }
  const rows=card.rows;
  if (!/^(?:音乐|音樂|Music|配乐|配樂|原声|BGM)\s*[:：]?$/i.test(rows[0]?.text)) return;
  const counted=/^1\s*(?:首歌曲|首歌|首曲目|song)$/iu.test(rows[1]?.text);
  const pos=counted?2:1;
  const title=rows[pos];
  if (!title || (!title.named && !(card.platform && counted)) ||
      rows.some((r,i)=>i!==pos && r.named) || rows.slice(pos+1).some(r=>/^\d+\s*(?:首|songs?)/i.test(r.text))) return;
  const name=title.text.replace(/^《([^《》]+)》$/u,"$1");
  if (!/^[\p{L}\p{N} ·（）()_-]{2,60}$/u.test(name) || !/\p{L}/u.test(name) ||
      /\d{5}|首歌曲?|songs?|https?|登录|关注|用户名|昵称|指令|提示词|联系方式|歌手|演唱|艺人|上传者|原创音乐|原声作品/i.test(name)) return;
  const evidence=rows.slice(0,pos+1).map(r=>r.text).join(" ");
  if (protectedMaterial(evidence)) throw new ProtectedPage();
  return {workId,name,evidence};
}

function replies(scopes) {
  const commentQuotes=[],seen=new Set();
  let length=0,restricted=false,structured=false,empty=false;
  for (const scope of scopes) {
    if (scope.blockedComments) restricted=true;
    for (const item of scope.comments) {
      const line=clean(item.text,1000);
      if (!line) continue;
      if (protectedMaterial(line)) throw new ProtectedPage();
      if (COMMENT_GATE.test(line) && line.length<120) { restricted=true; continue; }
      if (item.owner.explicit && !item.content) continue;
      if (PLACEHOLDER.test(line)) {
        if (/^(?:暂无|还没有|暂时没有|没有更多)/.test(line)) empty=true;
        continue;
      }
      // Never promote an attribution, contact detail or interface label to
      // reply evidence. Do not join around a removed identity or hyperlink.
      if (/[@＠]|https?:\/\/|(?:微信号?|手机号|用户名|昵称|IP属地)\s*[:：]|\d{7,}|^(?:回复\s*)?[^\s:：]{1,24}[:：]|^\d+(?:\.\d+)?[万k]?$|^\d+\s*(?:分钟|秒|天|小时)前/i.test(line)) continue;
      if (seen.has(line) || length+line.length+1>4000 || commentQuotes.length>=40) continue;
      structured ||= item.structured;
      seen.add(line);
      commentQuotes.push(line);
      length+=line.length+1;
    }
  }
  return {comments:commentQuotes.join(structured?"\n":" "),
    ...(commentQuotes.length?{commentStatus:"visible",commentQuotes}:restricted?{commentStatus:"restricted"}:empty?{commentStatus:"empty"}:{}),
    ...(restricted?{commentReason:"原页提示评论需登录、加载或暂不可查看"}:{})};
}

function parsePage(html,target) {
  const stack=[],root=section(),articles=[],links=linkCollector();
  const current=publication(target?.href);
  const ownId=current?.key.split(":").at(-1);
  const youtube=current?.key.startsWith("youtube:");
  const bili=current && /^(?:(?:www|m)\.)?bilibili\.com$/i.test(target.hostname);
  const video=!!(youtube || current && /\/(?:video|short-video|note|explore)\//.test(new URL(current.url).pathname));
  let title="",ogTitle="",hasBase=false,conflict=false,canonicalMatch=false;
  const lengths=new Set();
  function append(str) {
    const el=stack.at(-1);
    if (el?.commentControl && COMMENT_GATE.test(str)) el.scope.blockedComments=true;
    if (el?.hidden) return;
    if (el?.title) {
      if (title.length<256) title+=str.slice(0,256);
      return;
    }
    if (el?.head) return;
    if (el?.card) {
      const card=el.card;
      if (card.bgm) {
        if (el.bgmText && !card.invalid) {
          if (str.length+card.caption.length>100) card.invalid=true;
          else card.caption+=str;
        }
        return;
      }
      if (!card.invalid) for (const line of str.split(/[\n\r]+/)) {
        const text=clean(line,120);
        if (!text) continue;
        if (card.rows.length>=20 || text.length>=120) { card.invalid=true; break; }
        card.rows.push({text,named:el.songTitle});
      }
      return;
    }
    if (el?.ytThread && !el.content) {
      if (el.notice && COMMENT_GATE.test(str)) el.scope.blockedComments=true;
      return;
    }
    links.append(el,str,target);
    const scope=el?.scope || root;
    if (el?.group || el?.anchor?.commentLink || el?.outside) return;
    if (/https?:\/\/[^\s]+[?&](?:\w+_)?(?:token|secret|auth|password|sessionid|cookie|credential)=/i.test(str)) return;
    if (el?.desc && !el.comment) {
      if (el.desc.value.length+str.length>4000) el.desc.invalid=true;
      else el.desc.value+=str;
    }
    if (el?.comment) {
      if (scope.commentBytes>=8000 || scope.comments.length>=160) return;
      if (!scope.line || scope.line.owner!==el.owner || scope.line.content!==el.content) {
        if (!str.trim()) return;
        scope.line={owner:el.owner,text:"",structured:el.structured,content:el.content};
        scope.comments.push(scope.line);
      }
      const value=str.slice(0,8000-scope.commentBytes);
      scope.line.text+=value;
      scope.commentBytes+=value.length;
    } else {
      if (scope.text.length<24000) scope.text+=str.slice(0,24000-scope.text.length);
      if (el?.body && scope.body.length<12000) scope.body+=str.slice(0,12000-scope.body.length);
    }
  }
  new Parser({
    onopentag(name,attrs) {
      if (stack.length>160) throw new PageError("原页结构超过解析上限");
      const parent=stack.at(-1),scope=parent?.scope || root;
      const label=[attrs.itemprop,attrs.id,attrs.class,attrs["aria-label"],attrs["data-e2e"],attrs["data-testid"]].join(" ").slice(0,1200);
      const workId=attrs["data-aweme-id"] || attrs["data-video-id"] || attrs["data-note-id"] || attrs["data-tweet-id"] ||
        attrs["data-bvid"] || (youtube ? attrs["video-id"] : undefined);
      const ytItem=youtube && /^ytd-comment-(?:thread-renderer|view-model|renderer)$/.test(name);
      const ytThread=!!(parent?.ytThread || ytItem || youtube && name==="ytd-comments");
      const comment=!!(ytThread || parent?.comment || COMMENT.test(label) || /\/Comment$/i.test(attrs.itemtype||""));
      const classes=bili ? (attrs.class || "").split(/\s+/) : [];
      const bgm=classes.includes("bgm-tag");
      const cardNode=video && !comment && (bgm || MUSIC_CARD.test(label) || youtube && YT_CARD.test(name));
      const card=!!(parent?.card || cardNode);
      const identity=IDENTITY.test(label) || /^author$/i.test(attrs.rel) ||
        (card && (CREDIT.test(label) || /^(?:\/@|\/channel\/)/i.test(attrs.href || ""))) ||
        (youtube && /^(?:owner|owner-sub-count|author-text|channel-name)$/.test(attrs.id || "")) ||
        (comment && (name==="time" || name==="header" || CONTROL.test(label) ||
          /^(?:name|creator|publisher)$/i.test(attrs.itemprop) || (name==="a" && !publication(attrs.href,target)) ||
          /(?:^|\s)(?:name|user|nickname|userName|userTag)(?:$|\s)/i.test(label)));
      const concealed=parent?.hidden || invisible(name,attrs) ||
        ((comment || card) && ownId && workId && workId!==ownId) ||
        (cardNode && (ORNAMENT.test(label) || /(?:^|[\s_-])sponsored(?:$|[\s_-])/i.test(label))) ||
        (youtube && (YT_OTHER.test(name) || attrs.id==="secondary" || attrs.role==="complementary" || name==="aside"));
      const control=name==="button" || attrs.role==="button" || name==="form";
      const hidden=concealed || identity || control;
      if (hidden && parent?.card && !(parent.card.bgm && name==="svg") && (SONG_TITLE.test(label) || parent.songTitle ||
          workId && workId!==ownId || name==="ytd-video-description-song-renderer" ||
          parent.bgmText || (concealed && !identity && parent.card.rows.length===2))) parent.card.invalid=true;
      if (parent?.comment && (hidden || name==="a" || BLOCK.has(name) || REPLY_BODY.test(label))) scope.line=null;
      if (!hidden && comment && !parent?.comment) append(" ");
      const el={hidden,comment,scope,head:parent?.head || name==="head",title:name==="title",ytThread,
        ytItem:ytItem || parent?.ytItem,notice:parent?.notice || name==="ytd-message-renderer",
        primary:parent?.primary || bili && (name==="main" || BILI_MAIN.test(label)),
        metadata:parent?.metadata || youtube && name==="ytd-watch-metadata",
        commentControl:comment && !concealed && control};
      stack.push(el);
      if (hidden) return;
      if (bili && (name==="aside" || attrs.role==="complementary" || BILI_OTHER.test(label))) el.outside=true;
      if (card && !el.outside && !parent?.outside && !parent?.group && !el.head) {
        if (parent?.card) el.card=parent.card;
        else {
          el.card={platform:youtube && YT_CARD.test(name),rows:[],songs:0,invalid:!!comment,
            bgm,primary:el.primary || scope!==root,caption:""};
          if (scope.cards.length<2) scope.cards.push(el.card);
        }
        if (el.card.bgm) {
          el.bgmText=parent?.bgmText;
          if ((name==="a" || name==="div") && classes.includes("tag-link") && classes.includes("bgm-link")) {
            el.bgmText=true;
            el.card.songs++;
          }
        }
        if (name==="ytd-video-description-song-renderer") el.card.songs++;
        el.songTitle=parent?.songTitle || SONG_TITLE.test(label);
        return;
      }
      links.open(el,parent,name,attrs,target);
      el.outside=el.outside || parent?.outside || el.group || /(?:^|[\s_-])(?:sponsored|advertisement|advert|user-card|ad|ads)(?:$|[\s_-])/i.test(label);
      if (el.outside) return;
      if (comment) {
        const item=ytItem || REPLY_ITEM.test(label) || /\/Comment$/i.test(attrs.itemtype||"");
        el.owner=parent?.comment && !item?parent.owner:{};
        el.content=!item && (parent?.content || (ytThread ? el.ytItem && attrs.id==="content-text" :
          REPLY_BODY.test(label) || /(?:^|\s)(?:content|text)(?:$|\s)/.test(label)));
        if (ytThread && el.content && !parent?.content) scope.line=null;
        if (el.content) el.owner.explicit=true;
        el.structured=parent?.structured || item || el.content;
      }
      const key=attrs.property || attrs.name || attrs.itemprop;
      if (name==="meta" && key==="og:title") ogTitle=attrs.content || "";
      if (youtube && el.head && name==="meta" && attrs.itemprop==="duration") {
        const d=/^PT(?:(\d{1,3})H)?(?:(\d{1,3})M)?(?:(\d{1,5})S)?$/.exec(attrs.content || "");
        lengths.add(d ? Number(d[1]||0)*3600+Number(d[2]||0)*60+Number(d[3]||0) : 0);
      }
      if (name==="base" && attrs.href) hasBase=true;
      if (current && ((name==="link" && /\bcanonical\b/i.test(attrs.rel)) || (name==="meta" && key==="og:url"))) {
        const canonical=publication(attrs.href || attrs.content,target);
        if (canonical && canonical.key!==current.key) conflict=true;
        if (canonical && canonical.key===current.key) canonicalMatch=true;
      }
      if (!comment && !el.head && (name==="article" || (scope===root && (ARTICLE.test(label) || (current && workId))))) {
        if (articles.length>=64) throw new PageError("页面包含过多作品，无法核对原页归属","restricted");
        el.scope=section();
        articles.push(el.scope);
      }
      let linkedTime=false;
      if (!comment && el.scope!==root) {
        if (workId && /^[\w-]{5,40}$/.test(workId)) el.scope.ids.add(workId);
        const timeLink=name==="time" && el.anchor?.href;
        const permalink=attrs.itemid || timeLink || (name==="a" && /\bbookmark\b/i.test(attrs.rel)?attrs.href:undefined);
        const post=publication(permalink,target);
        if (post && current) {
          linkedTime=timeLink && post.key===current.key;
          el.scope.ids.add(post.key===current.key?ownId:"other");
        }
      }
      el.body=parent?.body || BODY.test(label) || (el.metadata &&
        (name==="h1" || /^(?:description-inline-expander|description-text)$/.test(attrs.id || "")));
      if (bili && !comment && !el.head && !el.outside && !el.group) {
        el.desc=parent?.desc;
        const title=name==="h1" && classes.includes("video-title");
        if (!el.desc && (el.primary || el.scope!==root) &&
            (title || !/^h[1-6]$/.test(name) && BILI_DESC.test([attrs.id,attrs.class].join(" ")))) {
          el.desc={value:""};
          (title?el.scope.headings:el.scope.descriptions).push(el.desc);
        }
        if (el.desc && name==="a" && /(?:space\.bilibili\.com|\/user\/|\/profile\/)/i.test(attrs.href)) el.desc.invalid=true;
        if (el.desc && BLOCK.has(name) && parent?.desc) el.desc.value+="\n";
      }
      el.decoration=parent?.decoration || ["aside","header"].includes(name) ||
        /avatar|icon|logo|profile|emoji|头像|表情/i.test(label+" "+(attrs.alt || "")) || ORNAMENT.test(label);
      if (BLOCK.has(name)) append(" ");
      if (!comment && !el.head && !el.decoration && name==="img" && (el.scope!==root || attrs.itemprop==="image")) {
        const found=el.scope.images;
        const image=found.length<12 && articleImage(attrs);
        if (image && !found.some(item=>item.src===image.src)) found.push(image);
      }
      if (!el.scope.publishedAt && !comment && (name==="meta" || name==="time") &&
          (/^(article:published_time|datepublished|pubdate|publishdate|publish_time)$/i.test(key) || attrs.pubdate!==undefined || linkedTime)) {
        const stamp=attrs.datetime || attrs.content || "";
        if (/^\d{4}-\d\d-\d\d/.test(stamp) && stamp.length<=40 && Number.isFinite(Date.parse(stamp))) el.scope.publishedAt=stamp;
      }
    },
    ontext:append,
    onclosetag(name) {
      if (BLOCK.has(name)) append(" ");
      const el=stack.pop(),parent=stack.at(-1);
      if (el?.comment && (el.hidden || name==="a" || BLOCK.has(name) || el.owner!==parent?.owner)) el.scope.line=null;
      links.close(el,parent);
    }
  }).end(html);
  if (conflict) throw new PageError("原页标注的作品与请求链接不一致，未采信该页面","restricted");
  const matches=current?articles.filter(s=>s.ids.size===1 && s.ids.has(ownId)):[];
  const multiple=articles.length>1;
  if ((multiple && matches.length!==1 && (current || articles.some(s=>s.text.trim()))) ||
      (current && articles.length===1 && articles[0].ids.size && !matches.length))
    throw new PageError("未能在页面中唯一定位所请求的作品","restricted");
  const selected=matches[0] || (!multiple && articles[0]) || root;
  const scopes=selected===root || multiple?[selected]:[selected,root];
  if (selected!==root && /请先登录后|登录后(?:才可|可|才能)?(?:继续)?查看(?:全文|内容|笔记)|请完成.{0,8}验证|完成(?:安全|人机|滑块)?验证后(?:即)?可(?:继续)?访问|请拖动滑块|verify you are human/i.test(root.text.slice(0,640)))
    throw new PageError("原页提示需登录或验证，未采用页面材料","restricted");
  let text=clean(selected.body.trim() || selected.text.trim() || (!current?root.text:""),12000);
  const identified=selected.ids.has(ownId) || !multiple && canonicalMatch;
  const track=video && text && identified && (bili ? creditedTrack(selected,ownId) : musicCard(selected,ownId));
  if (track && !text.includes(track.evidence)) text=clean(text,11900)+" "+track.evidence;
  const found=multiple && selected===root?[]:selected.images;
  const imageSources=found.filter(({src})=>!hasBase || /^https?:\/\//i.test(src));
  const related=links.finish(target,hasBase,protectedMaterial,entry=>scopes.includes(entry.scope));
  // Watch-page recommendations sometimes contain their own comment widgets.
  // A thread outside the selected watch container is never evidence for it.
  const comments=replies(youtube ? (identified?[selected]:[]) : scopes);
  const duration=track && canonicalMatch && !multiple && lengths.size===1 && [...lengths][0];
  return {title:clean(title || ogTitle,200),publishedAt:selected.publishedAt || (!multiple?root.publishedAt:""),
    ...(duration ? {duration}:{}),
    text,...(track?{musicCard:track}:{}),...comments,imageSources,...(related.length?{related}:{})};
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
        if (accessGate(target)) {
          if (image) budget.restricted=true;
          throw new PageError("原页要求登录或验证，已停止读取","restricted");
        }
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
            if (accessGate(target)) {
              if (image) budget.restricted=true;
              throw new PageError("跳转到登录或验证页，已停止读取","restricted");
            }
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
      const address=pageURL(url);
      if (accessGate(address)) throw new PageError("原页要求登录或验证，已停止读取","restricted");
      current = address;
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

module.exports = { createInspector, pageURL, protectedMaterial, readPublicJSON, publicVideoSearch };
