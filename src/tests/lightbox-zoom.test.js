"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("lightbox zooms by real pixel size, supports drag pan, and has no original-window button", () => {
  for (const name of ["src/template.html", "index.html"]) {
    const html = read(name);
    const start = html.indexOf('<div class="lightbox" id="lightbox"');
    assert.ok(start >= 0, name + ": lightbox missing");
    const end = html.indexOf('<div id="update-notice"', start);
    const boxHtml = html.slice(start, end);
    const toolbarStart = boxHtml.indexOf('<div class="lb-tools"');
    assert.ok(toolbarStart >= 0, name + ": lightbox toolbar missing");
    const toolbar = boxHtml.slice(toolbarStart);
    assert.match(toolbar, /<button\b[^>]*data-lb-zoom="out"[^>]*aria-label="缩小"/, name);
    assert.match(toolbar, /<button\b[^>]*data-lb-zoom="in"[^>]*aria-label="放大"/, name);
    assert.match(toolbar, /<button\b[^>]*data-lb-zoom="native"[^>]*>1:1 原图<\/button>/, name);
    assert.doesNotMatch(toolbar, /新窗口打开原图/, name);
    assert.doesNotMatch(boxHtml, /data-lb-original/, name);
    assert.match(boxHtml, /class="lb-stage"/, name);
    assert.match(boxHtml, /<button\b[^>]*class="lb-close"[^>]*data-lb-close/, name);

    const scriptStart = html.indexOf("(function setupLightboxZoom() {");
    const scriptEnd = html.indexOf("    })();", scriptStart);
    assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, name + ": zoom script missing");
    const script = html.slice(scriptStart, scriptEnd);
    assert.doesNotMatch(script, /transform\s*=\s*["'][^"']*scale\(/, name + ": must not zoom with transform scale");
    assert.doesNotMatch(script, /will-change:\s*transform/, name);
    assert.match(script, /img\.style\.width\s*=/, name + ": zoom sets real width");
    assert.match(script, /img\.style\.height\s*=/, name + ": zoom sets real height");
    assert.match(script, /pointerdown/, name);
    assert.match(html, /cursor:\s*grab/, name);
    assert.match(html, /cursor:\s*grabbing/, name);

    const elements = new Map();
    function element() {
      const classes = new Set();
      const attrs = new Map();
      const events = new Map();
      return {
        style: {}, textContent: "", disabled: false, events, clientWidth: 0, clientHeight: 0,
        classList: {
          contains: (c) => classes.has(c),
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); }
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.has(k) ? attrs.get(k) : null,
        removeAttribute: (k) => attrs.delete(k),
        addEventListener(k, fn) { if (!events.has(k)) events.set(k, []); events.get(k).push(fn); },
        setPointerCapture() {},
        contains() { return false; },
        closest() { return null; },
        getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
      };
    }
    for (const selector of ["body", "img", ".lb-stage", ".lb-tools", "[data-lb-zoom-level]", '[data-lb-zoom="native"]', '[data-lb-zoom="out"]', '[data-lb-zoom="in"]', "lightbox"]) {
      elements.set(selector, element());
    }
    const get = (s) => elements.get(s);
    const lightbox = get("lightbox"), img = get("img"), tools = get(".lb-tools"), stage = get(".lb-stage");
    Object.assign(lightbox, { clientWidth: 1280, clientHeight: 800, querySelector: (s) => get(s) });
    Object.assign(stage, { clientWidth: 1280, clientHeight: 800 });
    Object.assign(img, { clientWidth: 960, clientHeight: 600, naturalWidth: 1920, naturalHeight: 1200 });
    img.setAttribute("src", "media/first.jpg");
    lightbox.classList.add("show");
    let observe;
    const context = {
      document: { body: get("body"), getElementById: () => lightbox, addEventListener() {} },
      window: { addEventListener() {}, devicePixelRatio: 1 },
      MutationObserver: class { constructor(fn) { observe = fn; } observe() {} },
      Map, Date, Math
    };
    vm.runInNewContext(script + "})();", context);
    for (const kind of ["out", "in", "native"]) {
      const button = get('[data-lb-zoom="' + kind + '"]');
      button.setAttribute("data-lb-zoom", kind);
      button.closest = (sel) => (String(sel).includes("data-lb-zoom") ? button : null);
    }
    const click = (kind) => {
      const button = get('[data-lb-zoom="' + kind + '"]');
      for (const fn of tools.events.get("click")) fn({ target: button, preventDefault() {}, stopPropagation() {} });
    };
    const width = () => parseFloat(img.style.width || "0");
    const fireImg = (type) => { for (const fn of img.events.get(type) || []) fn({}); };
    const fireBox = (type, ev) => { for (const fn of lightbox.events.get(type) || []) fn(ev); };

    fireImg("load");
    assert.equal(get('[data-lb-zoom="out"]').disabled, true, name);
    assert.ok(width() > 0, name + ": fit width set");
    assert.equal(img.style.transform, "none", name);
    const fit = width();
    click("in");
    assert.ok(width() > fit, name + ": zoom in grows real width");
    assert.equal(img.style.transform, "none", name);
    click("out");
    assert.ok(Math.abs(width() - fit) < 1, name + ": zoom out returns to fit");
    click("native");
    assert.equal(width(), 1920, name + ": 1:1 original uses natural width");
    assert.equal(parseFloat(img.style.height), 1200, name + ": 1:1 original uses natural height");
    assert.equal(img.style.transform, "none", name + ": 1:1 is not a transform scale");
    assert.equal(get('[data-lb-zoom="native"]').textContent, "适配屏幕", name);

    const leftBefore = parseFloat(img.style.left || "0");
    const topBefore = parseFloat(img.style.top || "0");
    fireBox("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 400, clientY: 300, target: img, preventDefault() {} });
    fireBox("pointermove", { pointerId: 1, clientX: 320, clientY: 240, preventDefault() {} });
    fireBox("pointerup", { pointerId: 1, type: "pointerup", clientX: 320, clientY: 240, preventDefault() {} });
    assert.ok(parseFloat(img.style.left) < leftBefore - 20, name + ": drag moves image horizontally");
    assert.ok(parseFloat(img.style.top) < topBefore - 10, name + ": drag moves image vertically");
    assert.equal(lightbox.classList.contains("show"), true, name + ": drag release does not close");

    click("native");
    assert.ok(Math.abs(width() - fit) < 1, name + ": fit screen");
    assert.equal(get('[data-lb-zoom="native"]').textContent, "1:1 原图", name);

    img.setAttribute("src", "media/second.jpg");
    observe();
    assert.doesNotMatch(html, /新窗口打开原图/, name);
  }
});
