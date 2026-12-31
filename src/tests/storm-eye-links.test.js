"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PRIVATE_SOURCE_HASHES = new Set(['1af31a914fa0d5e883c29d046d52256fffadcf56f6bbe2cf6406c6810e142f2f', 'b88268a87728376ecb285882ea57b7d24d8cd85541056628a9d02f30fbcdc2a6']);

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function slice(html, startText, endText) {
  const start = html.indexOf(startText);
  const end = html.indexOf(endText, start + startText.length);
  assert.ok(start >= 0 && end > start, startText);
  return html.slice(start, end);
}

function stormData(file) {
  const text = read(file);
  if (file.endsWith(".json")) return JSON.parse(text);
  const marker = "const STORM_EYE_RAW = ";
  const start = text.indexOf(marker);
  assert.ok(start >= 0, file);
  const end = text.indexOf("\n", start);
  const line = text.slice(start + marker.length, end).trim();
  return JSON.parse(line.endsWith(";") ? line.slice(0, -1) : line);
}

test("v2.10.0 public static storm-eye samples use sampleId without exposing original links", () => {
  for (const file of ["src/storm-eye.json", "index.html"]) {
    const text = read(file);
    const data = stormData(file);
    const crypto = require("node:crypto");
    for (const token of new Set(text.match(/[A-Za-z0-9_]{7,}/g) || [])) {
      const digest = crypto.createHash("sha256").update(token.toLowerCase()).digest("hex");
      assert.equal(PRIVATE_SOURCE_HASHES.has(digest), false, file + " exposes a protected source identifier");
    }
    for (const item of data.items) {
      for (const sample of item.doxxing_samples || []) {
        const serialized = JSON.stringify(sample);
        assert.equal(serialized.includes("willsinginH"), false, file + " " + item.id);
        assert.equal(Object.prototype.hasOwnProperty.call(sample, "url"), false, file + " " + item.id);
        assert.equal(/https?:\/\//i.test(serialized), false, file + " " + item.id);
        assert.ok(sample.sampleId, file + " " + item.id + " has sampleId");
      }
    }
    const item = data.items.find((x) => x.id === "WB-004");
    assert.deepEqual(item.doxxing_samples.map((s) => s.sampleId), ["WB-009-1", "WB-009-2"]);
    assert.deepEqual(item.doxxing_samples[0].leaked_fields, ["大头证件照", "真实姓名", "性别", "民族", "出生日期", "身份证号", "户口地址"]);
    assert.deepEqual(item.doxxing_samples[1].leaked_fields, ["病历/医疗隐私", "家属回应信息"]);
  }
});

function runtime(file) {
  const html = read(file);
  const item = stormData("src/storm-eye.json").items.find((x) => x.id === "WB-004");
  const listeners = [];
  const store = new Map();
  const calls = [];
  let slots = [];
  let cardHtml = "";
  let opened = 0;

  const document = {
    addEventListener(type, fn) { if (type === "click") listeners.push(fn); },
    getElementById() { return null; },
    querySelectorAll(sel) { return sel === "[data-se-dox-sample]" ? slots : []; },
    querySelector(sel) { return sel === "[data-se-dox-sample]" ? slots[0] || null : null; },
  };
  const ctx = {
    document,
    window: {},
    location: { hash: "#storm-eye/WB-004", pathname: "/", search: "" },
    history: { state: null, replaceState() {} },
    sessionStorage: {
      getItem: (k) => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    esc: (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    seIsSocialPlatform: () => true,
    telegramPreviewUrl: (u) => u,
    sePlatOne: (p) => p,
    seMediaMark: (p) => p,
    openLogin: () => { opened += 1; },
    callFn: (name, data) => new Promise((resolve, reject) => calls.push({ name, data, resolve, reject })),
    currentUser: null,
    expandUI: { setUser() {} },
    NOTIFICATIONS_ENABLED: false,
    STEADY_POST_LOGIN_KEY: "steady",
    MOD_STEADY: "steady",
    steadyState: {},
    stopNotices() {},
    resetSteadyState() {},
    syncOverlays() {},
    startSteadyPolling() {},
    ensureUser: async () => {},
    listenNotices() {},
    topicPath: () => null,
    expandPath: () => null,
    sharePath: () => null,
    render() {},
    catalogPath: "",
    cbApp: {},
    authOf: () => ({ signOut: () => new Promise((resolve) => { ctx.finishSignOut = resolve; }) }),
  };
  vm.createContext(ctx);
  vm.runInContext(
    slice(html, "    let profileUid = ", "    function loadSdk()") +
    "\n" +
    slice(html, "    async function logout()", "    function siteNavHtml(") +
    "\n" +
    slice(html, "    function seDoxxingSamples(item)", "    const SE_BRIEF_FIELDS") +
    "\n" +
    slice(html, "    function seTimelineLinkCaption(link, social)", "    function seCopyPlainText(text)") +
    `
    this.api = {
      seDoxxingHtml, seTimelineLinksHtml, seSyncVisibleDoxLinks, handleUser, logout, seDoxLinkCache
    };`,
    ctx
  );

  function render(data = item) {
    cardHtml = ctx.api.seDoxxingHtml(data);
    slots = [];
    const re = /<div class="se-dox-act" data-se-dox-event="([^"]*)" data-se-dox-sample="([^"]*)">([\s\S]*?)<\/div>/g;
    let m;
    while ((m = re.exec(cardHtml))) {
      const attrs = { "data-se-dox-event": m[1], "data-se-dox-sample": m[2] };
      slots.push({ innerHTML: m[3], getAttribute: (k) => attrs[k] });
    }
    cardHtml = ctx.api.seDoxxingHtml(data);
    ctx.api.seSyncVisibleDoxLinks();
    return cardHtml;
  }
  function click(kind, eventId) {
    const el = { getAttribute: () => eventId };
    const selector = kind === "login" ? "[data-se-dox-login]" : "[data-se-dox-retry]";
    const target = { closest: (sel) => sel === selector ? el : null };
    for (const fn of listeners) fn({ target, preventDefault() {} });
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { ctx, render, click, calls, item, tick, slots: () => slots, opened: () => opened };
}

for (const file of ["src/template.html", "index.html"]) {
  test("v2.10.0 protected storm-eye links load, cache, retry and clear on logout: " + file, async () => {
    const r = runtime(file);
    const guest = r.render();
    assert.match(guest, /data-se-dox-login[\s\S]*登录后查看原链/);
    assert.equal(r.calls.length, 0);
    r.click("login");
    assert.equal(r.opened(), 1);

    await r.ctx.api.handleUser({ uid: "user-a" });
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].name, "steadySeedsApi");
    assert.deepEqual(JSON.parse(JSON.stringify(r.calls[0].data)), { action: "stormEyeLinks", eventId: "WB-009" });
    for (const slot of r.slots()) assert.match(slot.innerHTML, /加载原链中…/);

    r.render();
    assert.equal(r.calls.length, 1, "pending request is reused");
    r.calls[0].reject(new Error("network"));
    await r.tick();
    for (const slot of r.slots()) assert.match(slot.innerHTML, /原链加载失败，点击重试/);

    r.click("retry", "WB-004");
    assert.equal(r.calls.length, 2);
    r.calls[1].resolve({ ok: true, links: {
      "WB-009-1": "https://example.com/one",
      "WB-009-2": "https://example.com/two",
    } });
    await r.tick();
    assert.match(r.slots()[0].innerHTML, /<a class="open" href="https:\/\/example\.com\/one" target="_blank" rel="noopener noreferrer" aria-label="打开开源原链" title="打开开源原链">原链 ↗<\/a>/);
    assert.match(r.slots()[1].innerHTML, /https:\/\/example\.com\/two/);
    r.render();
    assert.equal(r.calls.length, 2, "successful result is cached by event");

    const signingOut = r.ctx.api.logout();
    assert.equal(r.ctx.api.seDoxLinkCache.size, 0);
    for (const slot of r.slots()) {
      assert.match(slot.innerHTML, /登录后查看原链/);
      assert.equal(slot.innerHTML.includes("href="), false);
    }
    r.ctx.finishSignOut();
    await signingOut;
    for (const slot of r.slots()) assert.match(slot.innerHTML, /登录后查看原链/);

    await r.ctx.api.handleUser({ uid: "user-a" });
    assert.equal(r.calls.length, 3);
    const late = r.ctx.api.logout();
    r.calls[2].resolve({ ok: true, links: { "WB-009-1": "https://example.com/late" } });
    await r.tick();
    assert.equal(r.ctx.api.seDoxLinkCache.size, 0, "late response after logout is discarded");
    for (const slot of r.slots()) assert.equal(slot.innerHTML.includes("example.com"), false);
    r.ctx.finishSignOut();
    await late;

    const legacy = r.ctx.api.seDoxxingHtml({ id: "WB-900", doxxing_samples: [{ platform: "X", url: "https://example.com/public" }] });
    assert.match(legacy, /href="https:\/\/example\.com\/public" target="_blank" rel="noopener noreferrer" aria-label="打开开源原链" title="打开开源原链">原链 ↗/);

    await r.ctx.api.handleUser({ uid: "anonymous", anonymous: true });
    assert.equal(r.calls.length, 3);
    await r.ctx.api.handleUser({ uid: "user-b" });
    assert.equal(r.calls.length, 4);
    r.calls[3].resolve({ ok: true, links: { "WB-009-1": "javascript:alert(1)", "WB-009-2": "https://example.com/two" } });
    await r.tick();
    assert.equal(r.slots()[0].innerHTML.includes("javascript:"), false);
    assert.match(r.slots()[0].innerHTML, /原链加载失败，点击重试/);
  });
}

test("v2.10.0 protected doxxing and medical sources are absent from public data and built page", () => {
  const crypto = require("node:crypto");
  const protectedIds = new Set([
    "b88268a87728376ecb285882ea57b7d24d8cd85541056628a9d02f30fbcdc2a6",
    "ba86e9618577a3179f87fd88771362862e97f485217de0d2494f763803b2d5f8",
    "c879bf05bbeda5e98da2fe1aa903b63e6b5741533b9d4de0a868a9910e85092b",
    "e551567ab9015320f3315521148b5ac6cd91fbc1b68e574235d90627f1ae58db",
    "10211be7199fbf81e57d629a4ae79f03bce6163bfa2baa12aa6c497246c312f6",
    "cbaf5c3a72c996741f063129473f78d7766887e7e9590b604cec5fe4c0e6807e"
  ]);
  for (const file of ["src/storm-eye.json", "index.html"]) {
    const text = read(file);
    let normalized = text.replace(/\\u002f/gi, "/").replace(/\\\//g, "/");
    try { normalized = decodeURIComponent(normalized); } catch (_) {
      normalized = normalized.replace(/%[0-9a-f]{2}/gi, (m) => {
        try { return decodeURIComponent(m); } catch (_) { return m; }
      });
    }
    for (const id of new Set(normalized.match(/\d{15,}/g) || [])) {
      const digest = crypto.createHash("sha256").update(id).digest("hex");
      assert.equal(protectedIds.has(digest), false, file + " exposes a protected timeline or sample source");
    }
    // Also detect identifiers embedded next to other digits.
    const allDigits = normalized.match(/\d{19,}/g) || [];
    for (const run of allDigits) {
      for (let i = 0; i + 19 <= run.length; i += 1) {
        const digest = crypto.createHash("sha256").update(run.slice(i, i + 19)).digest("hex");
        assert.equal(protectedIds.has(digest), false, file + " exposes an embedded protected source");
      }
    }

    const item = stormData(file).items.find((x) => x.id === "WB-004");
    const links = item.timeline.flatMap((n) => n.links || []);
    const protectedLinks = links.filter((l) => l.sampleId);
    assert.deepEqual(protectedLinks.map((l) => l.sampleId), [
      "WB-009-TL-1", "WB-009-TL-2", "WB-009-TL-3", "WB-009-TL-4", "WB-009-2"
    ]);
    for (const link of protectedLinks) {
      assert.equal(Object.prototype.hasOwnProperty.call(link, "url"), false);
      assert.equal(/https?:\/\//i.test(JSON.stringify(link)), false);
    }
    assert.deepEqual(links.filter((l) => l.url).map((l) => l.platform), [
      "澎湃新闻", "腾讯新闻", "凤凰网", "正义网", "抖音", "哔哩哔哩", "X"
    ]);
  }
});

for (const file of ["src/template.html", "index.html"]) {
  test("v2.10.0 protected timeline links share login, cache, retry and logout: " + file, async () => {
    const r = runtime(file);
    const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    function render() {
      r.render();
      let publicLinks = 0;
      for (const node of r.item.timeline) {
        const html = r.ctx.api.seTimelineLinksHtml(node, r.item.id);
        publicLinks += (html.match(/<a class="se-tl-link" href="[^"]*"/g) || []).filter((a) => !a.includes('href="https://example.com/')).length;
        const re = /<span class="se-tl-protected" data-se-dox-event="([^"]*)" data-se-dox-sample="([^"]*)" data-se-tl-link="([^"]*)">([\s\S]*?<\/(?:button|a)>)<\/span>/g;
        let m;
        while ((m = re.exec(html))) {
          const attrs = {
            "data-se-dox-event": decode(m[1]),
            "data-se-dox-sample": decode(m[2]),
            "data-se-tl-link": decode(m[3])
          };
          r.slots().push({ innerHTML: m[4], getAttribute: (k) => attrs[k] || null });
        }
      }
      assert.equal(publicLinks, 7);
      r.ctx.api.seSyncVisibleDoxLinks();
      return r.slots().slice(2);
    }
    let timeline = render();
    assert.equal(timeline.length, 5);
    assert.equal(r.calls.length, 0);
    for (const slot of timeline) {
      assert.match(slot.innerHTML, /^<button type="button" class="se-tl-link" data-se-dox-login/);
      assert.match(slot.innerHTML, /<svg[\s\S]*登录后查看原链/);
      assert.equal(slot.innerHTML.includes("href="), false);
    }
    r.click("login");
    assert.equal(r.opened(), 1);

    await r.ctx.api.handleUser({ uid: "user-a" });
    assert.equal(r.calls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(r.calls[0].data)), { action: "stormEyeLinks", eventId: "WB-009" });
    for (const slot of timeline) assert.match(slot.innerHTML, /加载原链中…/);
    r.calls[0].reject(new Error("network"));
    await r.tick();
    for (const slot of timeline) {
      assert.match(slot.innerHTML, /data-se-dox-retry="WB-004"/);
      assert.match(slot.innerHTML, /原链加载失败，点击重试/);
    }
    r.click("retry", "WB-004");
    assert.equal(r.calls.length, 2);
    const values = {
      "WB-009-1": "https://example.com/sample-1",
      "WB-009-2": "https://example.com/sample-2",
      "WB-009-TL-1": "https://example.com/tl-1",
      "WB-009-TL-2": "https://example.com/tl-2",
      "WB-009-TL-3": "https://example.com/tl-3",
      "WB-009-TL-4": "https://example.com/tl-4"
    };
    r.calls[1].resolve({ ok: true, links: values });
    await r.tick();
    for (const slot of timeline) {
      const id = slot.getAttribute("data-se-dox-sample");
      assert.ok(slot.innerHTML.startsWith('<a class="se-tl-link" href="' + values[id] + '" target="_blank" rel="noopener noreferrer"'));
    }
    timeline = render();
    assert.equal(r.calls.length, 2, "timeline and samples share the cached event request");

    const out = r.ctx.api.logout();
    for (const slot of r.slots()) {
      assert.match(slot.innerHTML, /登录后查看原链/);
      assert.equal(slot.innerHTML.includes("href="), false);
      assert.equal(slot.innerHTML.includes("example.com"), false);
    }
    r.ctx.finishSignOut();
    await out;

    await r.ctx.api.handleUser({ uid: "user-b" });
    r.calls[2].resolve({ ok: true, links: { ...values, "WB-009-TL-1": "javascript:alert(1)" } });
    await r.tick();
    assert.equal(timeline[0].innerHTML.includes("javascript:"), false);
    assert.match(timeline[0].innerHTML, /原链加载失败，点击重试/);

    await r.ctx.api.handleUser(null);
    await r.ctx.api.handleUser({ uid: "user-c" });
    r.slots().splice(0, 2);
    r.ctx.api.seSyncVisibleDoxLinks();
    const pending = r.calls[3];
    assert.ok(pending, "timeline-only protected links also trigger loading");
    await r.ctx.api.handleUser(null);
    pending.resolve({ ok: true, links: values });
    await r.tick();
    for (const slot of r.slots()) {
      assert.match(slot.innerHTML, /登录后查看原链/);
      assert.equal(slot.innerHTML.includes("example.com"), false);
    }

    const publicHtml = r.ctx.api.seTimelineLinksHtml({ links: [{ platform: "X", label: "X平台公开帖", url: "https://example.com/public" }] }, "WB-900");
    assert.match(publicHtml, /^<div class="se-tl-links"><a class="se-tl-link" href="https:\/\/example\.com\/public"/);
  });
}

for (const file of ["src/template.html", "index.html"]) {
  test("controlled storm-eye sample links stay private and resolve after login: " + file, async () => {
    const data = stormData(file === "src/template.html" ? "src/storm-eye.json" : file);
    // 连续重编后，受控原链仍按 CloudBase 中原有的事件编号读取。
    const bindingIds = { "WB-004": "WB-009", "WB-006": "WB-011" };
    const controlled = [];
    for (const item of data.items) {
      const samples = [
        ...(item.doxxing_samples || []),
        ...(item.timeline || []).flatMap((n) => n.links || [])
      ].filter((s) => s.sampleId);
      if (!samples.length) continue;
      for (const sample of samples) {
        assert.equal(Object.prototype.hasOwnProperty.call(sample, "url"), false, file + " " + item.id + " " + sample.sampleId + " keeps a static url");
        assert.equal(/https?:\/\//i.test(JSON.stringify(sample)), false, file + " " + item.id + " " + sample.sampleId + " exposes a url");
      }
      controlled.push({ item, samples });
    }
    const checked = [];
    for (const { item, samples } of controlled) {
      const r = runtime(file);
      r.render({ id: item.id, doxxing_samples: samples.map((s) => ({ platform: s.platform, sampleId: s.sampleId })) });
      assert.equal(r.calls.length, 0, "signed-out visitors do not request controlled links");
      for (const slot of r.slots()) {
        assert.match(slot.innerHTML, /登录后查看原链/);
        assert.equal(slot.innerHTML.includes("href="), false, item.id + " public slot has href");
      }
      await r.ctx.api.handleUser({ uid: "user-a" });
      assert.equal(r.calls.length, 1, item.id);
      assert.equal(r.calls[0].name, "steadySeedsApi", item.id);
      const expectedBinding = Object.prototype.hasOwnProperty.call(bindingIds, item.id) ? bindingIds[item.id] : item.id;
      assert.deepEqual(JSON.parse(JSON.stringify(r.calls[0].data)), { action: "stormEyeLinks", eventId: expectedBinding });
      const links = {};
      for (const sample of samples) links[sample.sampleId] = "https://example.com/" + sample.sampleId;
      r.calls[0].resolve({ ok: true, links });
      await r.tick();
      assert.equal(r.slots().length, samples.length, item.id + " slot count");
      for (const [i, slot] of r.slots().entries()) {
        assert.ok(slot.innerHTML.includes("https://example.com/" + samples[i].sampleId), item.id + " " + samples[i].sampleId);
      }
      checked.push(item.id);
    }
    const ids = [...new Set(checked)].sort();
    assert.deepEqual(ids, controlled.map((entry) => entry.item.id).sort());
    assert.ok(ids.length > 0, file + " has controlled sample events");
    for (const required of ["WB-004", "WB-014", "WB-017"]) {
      const present = data.items.some((item) => item.id === required && [
        ...(item.doxxing_samples || []),
        ...(item.timeline || []).flatMap((n) => n.links || [])
      ].some((s) => s.sampleId));
      if (present) assert.ok(ids.includes(required), file + " missing controlled event " + required);
    }
  });
}
