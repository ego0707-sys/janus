const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

function ranges(value) {
  return value.split(",").map((part) => {
    const [a, b] = part.trim().replace(/^U\+/i, "").split("-");
    return [parseInt(a, 16), parseInt(b || a, 16)];
  });
}

for (const file of ["src/template.html", "index.html"]) {
  test("v2.11.5 serif titles use self-hosted Noto Serif SC: " + file, () => {
    const html = read(file);
    const link = html.match(/<link rel="stylesheet" href="(fonts\/noto-serif-sc-[^"]+\.css)"\s*\/?>/);
    assert.ok(link, "local Noto Serif SC stylesheet");
    const css = read(link[1]);
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
    assert.ok(faces.length > 0);
    const coverage = [];
    for (const face of faces) {
      assert.match(face, /font-family:\s*"Noto Serif SC"/);
      const weight = face.match(/font-weight:\s*(\d+)\s+(\d+)/);
      assert.ok(weight);
      assert.ok(Number(weight[1]) <= 600 && Number(weight[2]) >= 700);
      const src = face.match(/src:\s*url\("([^"]+)"\)\s*format\("woff2"\)/);
      assert.ok(src, "self-hosted woff2");
      assert.doesNotMatch(src[1], /^(?:https?:)?\/\//);
      const font = path.resolve(root, path.dirname(link[1]), src[1]);
      assert.equal(fs.readFileSync(font).subarray(0, 4).toString(), "wOF2");
      coverage.push(...ranges(face.match(/unicode-range:\s*([^;]+)/)[1]));
    }
    const items = JSON.parse(read("src/storm-eye.json")).items;
    const samples = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789" + items.map((x) => x.title).join("");
    for (const ch of new Set(samples)) {
      const cp = ch.codePointAt(0);
      assert.ok(coverage.some(([a, b]) => cp >= a && cp <= b), "font coverage for " + ch);
    }

    let count = 0;
    for (const m of html.matchAll(/\bfont(?:-family)?\s*:\s*([^;}{]+)/g)) {
      const value = m[1];
      if (!/Noto Serif CJK SC|Source Han Serif SC|Songti SC/.test(value)) continue;
      count++;
      const families = value.match(/["'][^"']+["']/g) || [];
      assert.equal(families[0], '"Noto Serif SC"', value);
    }
    assert.ok(count >= 30, "serif declarations found: " + count);
  });

  test("v2.11.5 storm-eye status and category badges are centered: " + file, () => {
    const html = read(file);
    for (const selector of [".wb .stg", ".wb .pth", ".wb .gtg", ".wb .se-alert-lv", ".wb .se-dox-field", ".wb .se-dox-grid[data-count] .se-dox-shot .se-dox-flag"]) {
      const start = html.indexOf("\n    " + selector + " {");
      assert.ok(start >= 0, selector);
      const bodyStart = html.indexOf("{", start) + 1;
      const css = html.slice(bodyStart, html.indexOf("}", bodyStart));
      const declarations = new Map(css.split(";").filter((x) => x.includes(":")).map((x) => {
        const i = x.indexOf(":");
        return [x.slice(0, i).trim(), x.slice(i + 1).trim()];
      }));
      const prop = (name) => declarations.has(name) ? declarations.get(name) : null;
      assert.equal(prop("display"), "inline-flex", selector);
      assert.equal(prop("align-items"), "center", selector);
      assert.equal(prop("justify-content"), "center", selector);
      assert.equal(prop("line-height"), "1", selector);
      assert.equal(prop("letter-spacing"), "normal", selector);
      assert.equal(prop("text-indent"), "0", selector);
      assert.equal(prop("transform"), null, selector);
      assert.equal(prop("translate"), null, selector);
      const padding = prop("padding");
      if (padding) assert.ok(padding.split(/\s+/).length <= 2, selector + " symmetric padding");
    }
  });
}
