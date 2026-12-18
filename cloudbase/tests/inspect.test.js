"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { gzipSync } = require("node:zlib");
const { createInspector, protectedMaterial } = require("../functions/expandAgent/inspect");

const url = "https://post.example/item/7";
const public4 = { address: "93.184.216.34", family: 4 };
const public6 = { address: "2606:4700:4700::1111", family: 6 };
const lookup = async () => [public4];

function response(body, code = 200, headers = {}) {
  const res = Readable.from([Buffer.from(body)]);
  res.statusCode = code;
  res.headers = { "content-type": "text/html", ...headers };
  return res;
}

function inspectResponse(...args) {
  return createInspector({ lookup, request: async () => response(...args) })({
    url, candidate: { snippet: "搜索摘要里的不实信息", title: "搜索标题" }
  });
}

test("原页逐字证据、评论、时间分别保留，排除搜索摘要、脚本、隐藏节点、导航和图片描述", async () => {
  const result = await inspectResponse(
    '<html><head><title>测试 &amp; 原页</title><meta property="article:published_time" content="2026-12-01T04:05:06Z">' +
    '<meta name="description" content="未核实描述"></head><body><nav>导航</nav><article><p>正文<span>中的</span>内容</p>' +
    '<script type="application/json">{"comments":["假评论"]}</script><img alt="打分量表"><div hidden>隐藏</div>' +
    '<aside aria-hidden="true">隐藏</aside><section style="display: none"><p>看不见</p></section>' +
    '<section class="list comments-list"><p>测试&#x8bc4;论</p><p><strong>第二条</strong></p>' +
    '<template><p>占位符</p></template></section></article></body></html>'
  );
  assert.equal(result.status, "ok");
  assert.equal(result.source, "post.example");
  assert.equal(result.title, "测试 & 原页");
  assert.equal(result.text, "正文中的内容");
  assert.equal(result.comments, "测试评论 第二条");
  assert.equal(result.publishedAt, "2026-12-01T04:05:06Z");
  assert.match(result.contentHash, /^[a-f0-9]{64}$/);
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
});

test("原页评论不能充当正文的逐字证据，两个内联评论也不会拼成一句", async () => {
  const page = await inspectResponse('<article>第一句<span class="comment">贴图</span>' +
    '<span itemprop="comment">打分</span>第二句</article><aside class="comments">这条只赞不回复</aside>');
  assert.equal(page.text, "第一句 第二句");
  assert.equal(page.comments, "贴图 打分 这条只赞不回复");
  const onlyReplies = await inspectResponse('<aside class="comments">评论区唯一内容</aside>');
  assert.equal(onlyReplies.status,"restricted");
});

test("正文描述评论区不算评论证据，评论时间也不是作品发布时间", async () => {
  const page = await inspectResponse('<p>评论区互动</p><span class="comment-count">56</span><div itemprop="comment">' +
    '<time itemprop="datePublished" datetime="2026-11-29"></time></div>');
  assert.equal(page.text, "评论区互动 56");
  assert.equal(page.comments, "");
  assert.equal(page.publishedAt, "");
});

test("每跳固定一个已核查的公网地址，保留主机名，不透传 Cookie、授权和来源", async () => {
  const calls = [];
  const read = createInspector({
    lookup: async (host, opts) => {
      assert.equal(opts.all, true);
      calls.push(host);
      return host === "post.example" ? [public4] : [public6];
    },
    request: async (page, opts) => {
      assert.equal(opts.agent, false);
      assert.equal(opts.rejectUnauthorized, true);
      assert.doesNotMatch(Object.keys(opts.headers).join(","), /authorization|cookie|referer/i);
      opts.lookup(page.hostname, {}, (error, address, family) => {
        assert.ifError(error);
        assert.deepEqual({ address, family }, calls.length === 1 ? public4 : public6);
      });
      if (calls.length === 1) return response("", 302, { location: "//new.example/post/7#comment", "set-cookie": "session=test" });
      return response(gzipSync("正文内容"), 200, { "content-type": "text/plain", "content-encoding": "gzip" });
    }
  });
  const result = await read({ url });
  assert.equal(result.status, "ok");
  assert.equal(result.url, "https://new.example/post/7");
  assert.equal(result.text, "正文内容");
  assert.deepEqual(calls, ["post.example", "new.example"]);
});

test("拒绝用户信息、非标准端口、内网主机和数字地址，不发出请求", async () => {
  let touched = false;
  const read = createInspector({ lookup: async () => { touched = true; return [public4]; } });
  for (const link of [
    "https://name:secret@post.example/", "https://post.example:8888/", "file:///etc/hosts",
    "http://localhost", "http://local.lan/", "http://metadata.internal/", "http://2130706433",
    "https://[::1]/", "https://127.0.0.1/", "https://[::ffff:7f00:1]/"
  ]) {
    const result = await read({ url: link });
    assert.equal(result.status, "restricted", link);
    assert.equal(result.url, "");
  }
  assert.equal(touched, false);
});

test("解析结果含任意非公共地址即拒绝，包含保留地址、IPv6 和混合解析", async () => {
  let calls = 0;
  for (const address of [
    "127.0.0.1", "10.0.0.1", "100.100.100.200", "169.254.169.254", "192.168.0.1",
    "172.20.1.1", "198.18.0.2", "224.1.2.3", "::ffff:192.168.0.1", "::1", "fc00::1",
    "fe80::1", "2001:db8::1", "2002:7f00:1::1", "64:ff9b::a00:1"
  ]) {
    const read = createInspector({
      lookup: async () => [public4, { address, family: address.includes(":") ? 6 : 4 }],
      request: async () => { calls++; return response("不可到达"); }
    });
    assert.equal((await read({ url })).status, "restricted", address);
  }
  assert.equal(calls, 0);
});

test("相对重定向也重新解析，拒绝解析变化、降级、循环", async () => {
  let requests = 0;
  const redirect = createInspector({
    lookup: async () => requests ? [{ family: 4, address: "192.168.1.1" }] : [public4],
    request: async () => { requests++; return response("", 301, { location: "/next" }); }
  });
  assert.equal((await redirect({ url })).status, "restricted");
  assert.equal(requests, 1);
  assert.equal((await inspectResponse("", 307, { location: "http://post.example/next" })).status, "restricted");
  assert.match((await inspectResponse("", 302, { location: url })).reason, /重定向/);
});

test("登录、反爬与动态空壳均明确受限，绝不回填标题或摘要", async () => {
  const cases = [
    ["<title>有标题，无正文</title><script>window.__INITIAL_STATE__={}</script>"],
    ["<p>请先登录后继续查看</p>"], ["<title>安全验证</title>请拖动滑块"],
    ["<h2>环境异常</h2><p>当前环境异常，完成验证后即可继续访问。</p>"],
    ["<div>not authorized</div>", 401], ["", 403], ["", 429], ["图片", 200, { "content-type": "image/png" }]
  ];
  for (const args of cases) {
    const result = await inspectResponse(...args);
    assert.equal(result.status, "restricted");
    assert.equal(result.text, undefined);
    assert.equal(result.title, undefined);
  }
});

test("相同等待页不能作为多条作品的重复证据，正文中提到提示词仍可核查", async () => {
  for (const html of ["<title>抖音</title><div>Please wait...</div>", "Please wait…", "Loading... Please wait!",
    "<p>正在加载，请稍候……</p>", "请稍等", "<span>加载中</span>"]) {
    const result = await inspectResponse(html);
    assert.equal(result.status, "restricted");
    assert.match(result.reason, /等待或加载/);
    assert.equal(result.contentHash, undefined);
    assert.equal(result.text, undefined);
  }
  const article = await inspectResponse("<article>作品使用了 Please wait... 作为开场字幕</article>");
  assert.equal(article.status,"ok");
  assert.match(article.text,/开场字幕/);
});

test("网络错误、无效压缩、超限响应及膨胀超限为执行失败", async () => {
  const big = Buffer.alloc(2 * 1024 * 1024 + 1, 120);
  for (const args of [
    ["error", 503], ["", 404], [big], ["payload", 200, { "content-length": String(big.length) }],
    ["bad", 200, { "content-encoding": "gzip" }], [gzipSync(big), 200, { "content-encoding": "gzip" }]
  ]) {
    assert.equal((await inspectResponse(...args)).status, "failed");
  }
  const read = createInspector({ lookup, request: async () => { throw Error("secret internal detail"); } });
  const result = await read({ url });
  assert.equal(result.status, "failed");
  assert.doesNotMatch(result.reason, /secret/);
});

test("超时覆盖系统解析，任务取消阻止后续请求", async () => {
  let calls = 0;
  const read = createInspector({
    lookup: async () => new Promise(resolve => setTimeout(() => resolve([public4]), 25)),
    request: async () => { calls++; return response("不可到达"); },
    timeoutMs: 5
  });
  assert.match((await read({ url })).reason, /超时/);
  const controller = new AbortController();
  controller.abort();
  const aborted = createInspector({ signal: controller.signal, lookup: async () => { calls++; } });
  assert.match((await aborted({ url })).reason, /中止/);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(calls, 0);
});

// 256 × 256 的单色 PNG，测试只在内存中传输。
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAAAAAB5Gfe6AAAAVElEQVR4nO3BAQEAAACAkP6v7ggKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAEPAAFN9soGAAAAAElFTkSuQmCC", "base64");

test("仅核图任务取回正文配图，保留图片来源和摘要，清楚区分浏览器截图", async () => {
  const calls = [];
  const read = createInspector({
    lookup,
    request: async page => {
      calls.push(page.href);
      if (page.href === url) return response('<meta property="og:image" content="/cover">' +
        '<article><header><img src="/profile"></header><p>正文量表</p><img width="1" src="/pixel">' +
        '<img src="/main.png"><img src="/unused"></article>');
      if (page.pathname === "/main.png") return response("", 302, { location: "https://cdn.example/one.png" });
      return response(png, 200, { "content-type": "image/png" });
    }
  });
  const noImage = await read({ url });
  assert.equal(noImage.image, undefined);
  assert.deepEqual(calls, [url]);
  const page = await read({ url, requireImages: true });
  assert.deepEqual(calls, [url, url, "https://post.example/main.png", "https://cdn.example/one.png"]);
  assert.equal(page.url, url);
  assert.equal(page.text, "正文量表");
  assert.equal(page.imageUrl, "https://cdn.example/one.png");
  assert.equal(page.image, "data:image/png;base64," + png.toString("base64"));
  assert.match(page.imageHash, /^[a-f0-9]{64}$/);
  assert.equal(page.screenshot, undefined);
  assert.equal(page.imageSrc, undefined);
});

test("分享封面、隐藏图、评论图、列表、内网图均不请求，图片缺失不抹去正文", async () => {
  let requests = 0;
  for (const fragment of [
    '<meta property="og:image" content="https://cdn.example/share.png">',
    '<article><img hidden src="/hidden"><section class="comments"><img src="/comment"></section></article>',
    '<article><img src="/one"></article><article><img src="/two"></article>',
    '<article><img src="https://127.0.0.1/photo"></article>',
    '<base href="https://other.example/"><article><img src="one"></article>'
  ]) {
    const read = createInspector({ lookup, request: async () => {
      requests++;
      return response("<p>可核查正文</p>" + fragment);
    } });
    const page = await read({ url, requireImages: true });
    assert.equal(page.status, "ok");
    assert.equal(page.text, "可核查正文");
    assert.equal(page.image, undefined);
    assert.ok(page.imageReason);
  }
  assert.equal(requests, 5);
});

test("拒绝类型不符、尺寸异常、超限或重定向到受限地址的图片", async () => {
  const tiny = Buffer.from(png);
  tiny.writeUInt32BE(1, 16);
  for (const args of [
    [png, 200, { "content-type": "image/jpeg" }],
    [tiny, 200, { "content-type": "image/png" }],
    [Buffer.alloc(512 * 1024 + 1), 200, { "content-type": "image/png" }],
    ["", 302, { location: "https://localhost/photo" }]
  ]) {
    const read = createInspector({
      lookup,
      request: async page => page.href === url
        ? response('<p>正文</p><img itemprop="image" src="/img">') : response(...args)
    });
    const page = await read({ url, requireImages: true });
    assert.equal(page.status, "ok");
    assert.equal(page.text, "正文");
    assert.equal(page.image, undefined);
    assert.ok(page.imageReason);
  }
});

test("多图中优先选与检索提示相符的原页正文图，不下载搜索缩略图或评论区素材",async()=>{
  for (const [imageUrl,want] of [
    ["https://post.example/match.png","/match.png"],
    ["https://post.example/comment.png","/first.png"],
    ["https://cdn.example/display.png","/first.png"]
  ]) {
    const calls=[];
    const read=createInspector({lookup,request:async target=>{
      calls.push(target.href);
      if (target.href===url) return response('<article>公开正文<img src="/first.png"><img data-src="/match.png">'+
        '<div class="comments"><img src="/comment.png"></div></article>');
      return response(png,200,{"content-type":"image/png"});
    }});
    const p=await read({url,candidate:{engine:"image",imageUrl},requireImages:true});
    assert.equal(p.imageUrl,"https://post.example"+want);
    assert.deepEqual(calls,[url,p.imageUrl]);
    assert.ok(p.imageHash);
  }
});

test("纯图片原页只在准许核图时保留实际配图，不把登录或验证页面当成作品",async()=>{
  for(const [requireImages,title,expected] of [[true,"作品","ok"],[false,"作品","restricted"],[true,"请先登录","restricted"]]) {
    const calls=[];
    const read=createInspector({lookup,request:async target=>{
      calls.push(target.href);
      if (target.href===url) return response('<title>'+title+'</title><article><img src="/visible.png"></article>');
      return response(png,200,{"content-type":"image/png"});
    }});
    const p=await read({url,requireImages});
    assert.equal(p.status,expected);
    assert.equal(calls.length,expected==="ok"?2:1);
    if(expected==="ok"){assert.ok(p.image);assert.equal(p.text,"");}
  }
});

// 另两张不同灰度的 100 × 100 PNG。
const gray = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPklEQVR4nO3NAQkAAAwDoJVc/yprcThoAdMDkUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJ5H8ygDv5BdjLRG8AAAAASUVORK5CYII=", "base64");
const light = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPklEQVR4nO3NAQkAAAwDoPWPspRrcThoAdMDkUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJ5H8y2QLyGHdtaAoAAAAASUVORK5CYII=", "base64");
const imageResponse = bytes => response(bytes, 200, { "content-type": "image/png" });
const multi = { url, requireImages: true, multiImage: true };

test("六张连续且同权的正文图按原页次序保存前三张，明细不含链接或原始内容", async () => {
  const photos = Array.from({ length: 6 }, (_, index) =>
    '<p><img src="https://photos.example/' + (index + 1) + '.png" alt="风车"></p>').join("");
  const calls = [];
  const read = createInspector({ lookup, request: async page => {
    if (page.href === url) return response("<article>图集" + photos + "</article>");
    calls.push(page.pathname);
    return imageResponse([png, gray, light][calls.length - 1]);
  } });
  const page = await read({ ...multi, focus: "风车" });
  assert.deepEqual(calls, ["/1.png", "/2.png", "/3.png"]);
  assert.deepEqual([page, ...page.additionalImages].map(p => p.imageUrl), calls.map(path => "https://photos.example" + path));
  assert.deepEqual(page.imageAudit, { declared: 6, attempted: 3, saved: 3, stop: "limit" });
});

test("正文限时 9 秒，只有明确多图且存在可取图时才扩展到整页 15 秒，显式短时限不变", async t => {
  const delays = [];
  const schedule = global.setTimeout;
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(global, "setTimeout", (fn, delay, ...args) => {
    delays.push(delay);
    return schedule(fn, delay, ...args);
  });
  for (const [options, hasPictures, timeoutMs, expected] of [
    [multi, true, undefined, [9000, 11000]],
    [multi, true, 12000, [9000, 8000]],
    [multi, true, 5000, [5000]],
    [multi, false, undefined, [9000]],
    [{ ...multi, requireImages: false }, true, undefined, [9000]],
    [{ ...multi, multiImage: false }, true, undefined, [9000]]
  ]) {
    const read = createInspector({ lookup, timeoutMs, request: async page => {
      if (page.href !== url) return imageResponse(png);
      now += 4000;
      return response("<article>公开正文" + (hasPictures ? '<img src="/post">' : "") + "</article>");
    } });
    const page = await read(options);
    assert.deepEqual(delays.splice(0), expected);
    if (!options.requireImages || !options.multiImage) assert.equal(page.imageAudit, undefined);
    else {
      const count = Number(hasPictures);
      assert.deepEqual(page.imageAudit, { declared: count, attempted: count, saved: count, stop: "complete" });
    }
  }
});

test("第三张配图读取失败时保留前两张，按失败类型给出简短明细", async () => {
  for (const [stop, respond] of [
    ["format", () => response("无法解码的图片", 200, { "content-type": "image/png" })],
    ["size", () => response("", 200, { "content-type": "image/png", "content-length": 600000 })],
    ["network", () => { throw new Error("测试网络异常"); }],
    ["restricted", () => response("", 403)],
    ["duplicate", () => imageResponse(gray)]
  ]) {
    const read = createInspector({ lookup, request: async page => {
      if (page.href === url) return response('<article>公开正文<img src="/one"><img src="/two"><img src="/three"></article>');
      if (page.pathname === "/three") return respond();
      return imageResponse(page.pathname === "/one" ? png : gray);
    } });
    const page = await read(multi);
    assert.deepEqual(page.imageAudit, { declared: 3, attempted: 3, saved: 2, stop });
    assert.equal(page.additionalImages.length, 1);
    assert.equal(page.imageReason, undefined);
  }
});

test("只在同时允许核图和多图时取附图，按原页匹配、说明相关度和出现顺序取最多三张", async () => {
  const calls = [];
  const read = createInspector({ lookup, request: async page => {
    if (page.href === url) return response('<article>公开正文<img src="/first.png">' +
      '<img src="data:image/gif;base64,AAA" data-original="/scene.png" alt="稻田里的风车">' +
      '<img src="/match.png"><img src="/overflow.png"></article>');
    calls.push(page.pathname);
    return imageResponse(page.pathname === "/scene.png" ? light : page.pathname === "/match.png" ? gray : png);
  } });
  const input = { ...multi, focus: "寻找稻田与风车的画面" };
  for (const opts of [{ requireImages: false }, { requireImages: "true" }, { multiImage: false }, { multiImage: 1 }]) {
    const page = await read({ ...input, ...opts });
    assert.equal(page.additionalImages, undefined);
    assert.deepEqual(calls.splice(0), opts.requireImages === undefined ? ["/scene.png"] : []);
  }
  const page = await read({ ...input, candidate: { imageUrl: "https://post.example/match.png" } });
  assert.deepEqual(calls, ["/match.png", "/scene.png", "/first.png"]);
  assert.equal(page.text, "公开正文");
  assert.equal(page.imageSources, undefined);
  assert.equal(page.imageUrl, "https://post.example/match.png");
  assert.equal(page.image, "data:image/png;base64," + gray.toString("base64"));
  assert.deepEqual(page.additionalImages.map(i => i.imageUrl), ["https://post.example/scene.png", "https://post.example/first.png"]);
  assert.deepEqual(page.additionalImages.map(i => i.image), [light, png].map(bytes => "data:image/png;base64," + bytes.toString("base64")));
  const hashes = [page, ...page.additionalImages].map(i => i.imageHash);
  assert.equal(new Set(hashes).size, 3);
  for (const hash of hashes) assert.match(hash, /^[a-f0-9]{64}$/);
});

test("同一网址及重定向终点只取一次，不同地址的相同内容只保留一份", async () => {
  const calls = [];
  const read = createInspector({ lookup, request: async page => {
    if (page.href === url) return response('<article>图集<img src="/one"><img src="/one#alt">' +
      '<img src="https://post.example/path/../one"><img src="/alias"><img src="/copy"><img src="/two"></article>');
    calls.push(page.pathname);
    if (page.pathname === "/alias") return response("", 302, { location: "/one" });
    return imageResponse(page.pathname === "/two" ? gray : png);
  } });
  const page = await read(multi);
  assert.deepEqual(calls, ["/one", "/alias", "/copy", "/two"]);
  assert.equal(page.imageUrl, "https://post.example/one");
  assert.deepEqual(page.additionalImages.map(i => i.imageUrl), ["https://post.example/two"]);
});

test("仅核正文明确声明的图，忽略提示图、头像、装饰、隐藏和正文外图片，逐跳校验附图", async () => {
  const calls = [];
  const read = createInspector({
    lookup: async host => host === "mixed.example" ? [public4, { family: 4, address: "10.0.0.1" }] : [public4],
    request: async (page, opts) => {
      if (page.href === url) return response('<img itemprop="image" src="/outside"><article>正文' +
        '<img src="/avatars/one.png"><img src="/logo.png"><img src="/%E5%A4%B4%E5%83%8F.png">' +
        '<img style="height:16px" src="/small"><img role="presentation" src="/empty">' +
        '<div style="opacity: 0"><img src="/hidden"></div><div class="recommend"><img src="/more"></div>' +
        '<div class="comments"><img src="/comment"></div><img src="http://post.example/unsafe">' +
        '<img src="/redirect"><img src="/valid"><img src="https://mixed.example/private">' +
        '<img src="/redirect2"><img src="/next"></article>');
      calls.push(page.href);
      assert.equal(opts.headers.Accept, "image/jpeg,image/png,image/webp");
      if (page.pathname === "/redirect") return response("", 302, { location: "https://127.0.0.1/private" });
      if (page.pathname === "/redirect2") return response("", 302, { location: "https://cdn.example/avatar/photo" });
      return imageResponse(page.pathname === "/next" ? gray : png);
    }
  });
  const page = await read({ ...multi, candidate: { imageUrl: "https://arbitrary.example/image" } });
  assert.deepEqual(calls, ["/redirect", "/valid", "/redirect2", "/next"].map(p => "https://post.example" + p));
  assert.equal(page.imageUrl, "https://post.example/valid");
  assert.equal(page.additionalImages[0].imageUrl, "https://post.example/next");
  assert.equal(page.imageReason, undefined);
});

test("整页图像预算包含解压后的字节、重复图、失败请求及每一跳重定向", async () => {
  const html = "<article>多张图" + Array.from({ length: 10 }, (_, n) => '<img src="/' + n + '">').join("") + "</article>";
  const bytes = gzipSync(Buffer.concat([png, Buffer.alloc(512 * 1024 - png.length)]));
  for (const exhausted of ["bytes", "requests"]) {
    let count = 0;
    const read = createInspector({ lookup, request: async page => {
      if (page.href === url) return response(html);
      count++;
      if (exhausted === "bytes") return response(bytes, 200, { "content-type": "image/png", "content-encoding": "gzip" });
      if (page.pathname.endsWith(".png")) return response("", 404);
      return response("", 302, { location: page.pathname + ".png" });
    } });
    const page = await read(multi);
    assert.equal(count, exhausted === "bytes" ? 2 : 6);
    assert.equal(page.text, "多张图");
    assert.equal(!!page.image, exhausted === "bytes");
    assert.equal(page.additionalImages, undefined);
  }
});

test("附图超时保留已读首图，主动取消则不保留任何内容，两种情况均不再发后续请求", async () => {
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const calls = [];
    let release;
    const read = createInspector({
      signal: controller.signal, timeoutMs: cancel ? 1000 : 25,
      lookup: async host => {
        if (host !== "slow.example") return [public4];
        if (cancel) controller.abort();
        return new Promise(resolve => { release = resolve; });
      },
      request: async page => {
        calls.push(page.pathname);
        if (page.href === url) return response('<article>正文<img src="/first"><img src="https://slow.example/photo"><img src="/last"></article>');
        return imageResponse(png);
      }
    });
    const page = await read(multi);
    release([public4]);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ["/item/7", "/first"]);
    assert.equal(page.status, cancel ? "failed" : "ok");
    assert.equal(!!page.image, !cancel);
    assert.equal(page.additionalImages, undefined);
    assert.equal(page.imageReason, undefined);
    if (cancel) {
      assert.match(page.reason, /中止/);
      assert.equal(page.imageAudit, undefined);
    } else assert.deepEqual(page.imageAudit, { declared: 3, attempted: 2, saved: 1, stop: "timeout" });
  }
});

test("配图服务要求认证或限流时立即停止，不改用后续链接", async () => {
  for (const code of [401, 403, 429]) {
    const calls = [];
    const read = createInspector({ lookup, request: async page => {
      if (page.href === url) return response('<article>公开正文<img src="/one"><img src="/two"></article>');
      calls.push(page.pathname);
      return response("", code);
    } });
    const page = await read(multi);
    assert.deepEqual(calls, ["/one"]);
    assert.equal(page.text, "公开正文");
    assert.match(page.imageReason, /限制访问/);
  }
});

test("候选已明显指向隐私原件时不联系原页，不回传原始标题、链接等", async () => {
  let count = 0;
  const read = createInspector({ lookup: async () => { count++; return [public4]; }, request: async () => response("无内容") });
  for (const candidate of [
    { title: "挂人帖，公布他人的家庭住址" }, { snippet: "开 盒 资料，真实姓名见图" },
    { description: "泄露证件正反面" }, { title: "未成年人性剥削影像原件" },
    { url: "https://post.example/" + encodeURIComponent("挂人名单") }
  ]) {
    assert.equal(protectedMaterial(candidate), true);
    assert.deepEqual(await read({ ...multi, candidate }),
      { status: "restricted", privacy: true, reason: "内容涉及个人隐私或未成年人保护，已停止读取" });
  }
  assert.equal(count, 0);
});

test("原页标题、正文、评论或配图说明发现隐私原件时，整页停止且不先取第一张", async () => {
  for (const html of [
    "<title>开盒资料</title>", "<p>身份证照片未打码</p>", '<div class="comment">挂人墙</div>',
    '<img src="/last" alt="泄露证件原图">', "<p>开盒某人，公开其手机号</p>"
  ]) {
    let count = 0;
    const read = createInspector({ lookup, request: async page => {
      count++;
      if (page.href === url) {
        const head = html.startsWith("<title>") ? html : "";
        return response(head + '<article>测试正文<img src="/first">' + (head ? "" : html) + '</article>');
      }
      return imageResponse(png);
    } });
    const page = await read(multi);
    assert.deepEqual(page, { status: "restricted", privacy: true, reason: "内容涉及个人隐私或未成年人保护，已停止读取" });
    assert.equal(count, 1);
  }
});

test("商品开盒、隐私保护和新闻科普仍能正常核图", async () => {
  for (const title of [
    "开盒玩具，看看颜色", "新款手办开盒", "新闻报道如何防范开盒导致的个人信息泄露",
    "保护未成年人，打击儿童性剥削", "谨防身份证照片泄漏，请勿发送原件", "身份证件照拍摄教程"
  ]) {
    assert.equal(protectedMaterial(title), false);
    const read = createInspector({ lookup, request: async page => page.href === url
      ? response("<title>" + title + '</title><article>科普内容<img src="/post.png"></article>') : imageResponse(png)
    });
    const page = await read({ ...multi, candidate: { snippet: title } });
    assert.equal(page.title, title);
    assert.equal(page.imageUrl, "https://post.example/post.png");
  }
});

test("可见文章容器内的延迟加载配图可复核，章节外的工具条、隐藏内容与评论配图不得进入",async()=>{
  for (const marker of ['id="js_content"','class="article-content"','class="post-body"','class="entry-content"']) {
    const calls=[];
    const read=createInspector({lookup,request:async target=>{
      calls.push(target.pathname);
      if (target.href!==url) return imageResponse(png);
      return response('<header>首页</header><div '+marker+'>活动现场<img data-src="/scene.png">'+
        '<div style="opacity: 0">不可见<img src="/hidden"></div>'+
        '<div data-testid="comment-list">下次还能参加吗<img src="/reply.png"></div>'+
        '<section class="recommend">下期节目<img src="/other.png"></section>'+
        '</div><div>更多推荐</div><img src="/extra.png">');
    }});
    const p=await read(multi);
    assert.equal(p.status,"ok");
    assert.equal(p.text,"活动现场");
    assert.equal(p.comments,"下次还能参加吗");
    assert.equal(p.imageUrl,"https://post.example/scene.png");
    assert.deepEqual(calls,["/item/7","/scene.png"]);
  }
});

test("仅规范作品页允许较大的完整解压内容，仍限制下载大小，脚本不作证据，不读取截断内容",async()=>{
  const work="https://www.bilibili.com/video/BV1abcde1234/";
  const read=(url,bytes,headers={})=>createInspector({lookup,request:async()=>response(bytes,200,
    {"content-encoding":"gzip",...headers})})({url});
  const script='<script>const title="不采信的配乐";'+"x".repeat(2*1024*1024)+'</script>';
  const html=script+'<meta property="og:url" content="'+work+'"><div class="left-container">'+
    '<h1 class="video-title">海边风车民谣短片</h1><div class="bgm-tag"><div class="tag-link bgm-link">'+
    '<span class="tag-txt">发现《海上风车》</span></div></div></div>';
  const body=gzipSync(html);
  const page=await read(work,body);
  assert.equal(page.status,"ok");
  assert.equal(page.musicCard.name,"海上风车");
  assert.doesNotMatch(page.text,/不采信的配乐/);
  for(const address of [url,work+"?p=2",work.replace("www.","m."),work.replace(".com/",".com.test/"),
    work.replace("https:","http:"),work.replace("video/","user/")]){
    const r=await read(address,body);
    assert.equal(r.status,"failed");
    assert.match(r.reason,/解压后超过读取上限/);
  }
  for(const r of [await read(work,gzipSync(html+" ".repeat(5*1024*1024))),
    await read(work,body,{"content-type":"text/plain"}),
    await read(work,Buffer.from(html),{"content-encoding":"identity"}),
    await read(work,body.subarray(0,body.length-8))]){
    assert.equal(r.status,"failed");assert.equal(r.musicCard,undefined);
    assert.match(r.reason,/超过读取上限|压缩数据无效/);
  }
});
