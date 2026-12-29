"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("lightbox toolbar provides zoom controls, 1:1 original view and original image link", () => {
  for (const name of ["src/template.html", "index.html"]) {
    const html = read(name);
    const start = html.indexOf('<div class="lightbox" id="lightbox"');
    assert.ok(start >= 0, name + ": lightbox missing");
    const end = html.indexOf('<div id="update-notice"', start);
    const box = html.slice(start, end);
    const toolbarStart = box.indexOf('<div class="lb-tools"');
    assert.ok(toolbarStart >= 0, name + ": lightbox toolbar missing");
    const toolbar = box.slice(toolbarStart);
    assert.match(toolbar, /<button\b[^>]*data-lb-zoom="out"[^>]*aria-label="缩小"/, name);
    assert.match(toolbar, /<button\b[^>]*data-lb-zoom="in"[^>]*aria-label="放大"/, name);
    assert.match(toolbar, /<button\b[^>]*data-lb-zoom="native"[^>]*>1:1 原图<\/button>/, name);
    assert.match(toolbar, /<a\b[^>]*data-lb-original[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>新窗口打开原图/, name);
    assert.match(box, /<button\b[^>]*class="lb-close"[^>]*data-lb-close/, name);

    const scriptStart = html.indexOf("(function setupLightboxZoom() {");
    const scriptEnd = html.indexOf("    })();", scriptStart);
    assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, name + ": zoom script missing");
    const elements = new Map();
    function element() {
      const classes = new Set();
      const attrs = new Map();
      const events = new Map();
      return {
        style: {}, textContent: "", disabled: false, events,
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
        getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
      };
    }
    for (const selector of ["body", "img", ".lb-tools", "[data-lb-zoom-level]", '[data-lb-zoom="native"]', '[data-lb-zoom="out"]', '[data-lb-zoom="in"]', "[data-lb-original]", "lightbox"]) {
      elements.set(selector, element());
    }
    const get = (s) => elements.get(s);
    const lightbox = get("lightbox"), img = get("img"), tools = get(".lb-tools");
    Object.assign(lightbox, { clientWidth: 1280, clientHeight: 800, querySelector: (s) => get(s) });
    Object.assign(img, { clientWidth: 960, clientHeight: 600, naturalWidth: 1920, naturalHeight: 1200 });
    img.setAttribute("src", "media/first.jpg");
    lightbox.classList.add("show");
    let observe;
    const context = {
      document: { body: get("body"), getElementById: () => lightbox, addEventListener() {} },
      window: { addEventListener() {} },
      MutationObserver: class { constructor(fn) { observe = fn; } observe() {} },
      Map, Date, Math
    };
    vm.runInNewContext(html.slice(scriptStart, scriptEnd) + "})();", context);
    for (const kind of ["out", "in", "native"]) {
      const button = get('[data-lb-zoom="' + kind + '"]');
      button.setAttribute("data-lb-zoom", kind);
      button.closest = () => button;
    }
    const click = (kind) => {
      const button = get('[data-lb-zoom="' + kind + '"]');
      for (const fn of tools.events.get("click")) fn({ target: button, preventDefault() {}, stopPropagation() {} });
    };
    const scale = () => {
      const m = /scale\(([\d.]+)\)/.exec(img.style.transform || "");
      return m ? Number(m[1]) : 1;
    };
    const fireImg = (type) => { for (const fn of img.events.get(type) || []) fn({}); };

    fireImg("load");
    assert.equal(get("[data-lb-original]").getAttribute("href"), "media/first.jpg", name);
    assert.equal(get('[data-lb-zoom="out"]').disabled, true, name);
    click("in");
    assert.ok(scale() > 1, name + ": zoom in");
    click("out");
    assert.equal(scale(), 1, name + ": zoom out");
    click("native");
    assert.equal(scale(), 2, name + ": 1:1 original");
    assert.equal(get('[data-lb-zoom="native"]').textContent, "适配屏幕", name);
    click("native");
    assert.equal(scale(), 1, name + ": fit screen");
    assert.equal(get('[data-lb-zoom="native"]').textContent, "1:1 原图", name);

    img.setAttribute("src", "media/second.jpg");
    observe();
    assert.equal(get("[data-lb-original]").getAttribute("href"), "media/second.jpg", name);
  }
});
