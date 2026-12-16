"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { gzipSync } = require("node:zlib");
const { createInspector } = require("../functions/expandAgent/inspect");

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
