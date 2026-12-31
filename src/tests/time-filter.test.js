"use strict";

// v2.4.2【发现时间】筛选栏：方案 3 档案刻度标签回归测试
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const pages = [["src/template.html", read("src/template.html")], ["index.html", read("index.html")]];

function ruleBody(html, selector) {
  const esc = selector.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const re = new RegExp("(^|[}\\n])\\s*" + esc + "\\s*\\{([^}]*)\\}", "g");
  const out = [];
  let m;
  while ((m = re.exec(html))) out.push(m[2]);
  return out;
}

test("v2.4.2 time filter label is 近3日 with no spaces, in template and built page", () => {
  for (const [name, html] of pages) {
    assert.match(html, /\["days3", "近3日", counts\.days3\]/, name + ": days3 label");
    assert.doesNotMatch(html, /\["days3", "近 3 日"/, name + ": no spaced days3 label");
  }
});

test("v2.4.2 selected time filter uses a straight pseudo-element underline, no rounded border", () => {
  for (const [name, html] of pages) {
    const base = ruleBody(html, ".time-filter").join("\n");
    assert.match(base, /border-radius:\s*2px 2px 0 0 !important/, name + ": bottom corners square");
    assert.match(base, /border-bottom:\s*0 !important/, name + ": no bottom border on buttons");
    const on = ruleBody(html, ".time-filter.is-on").join("\n");
    assert.match(on, /border-bottom:\s*0 !important/, name + ": selected state draws no border underline");
    assert.match(on, /background:\s*rgba\(139, 30, 30, 0\.06\) !important/, name + ": faint crimson selected background");
    const after = ruleBody(html, ".time-filter.is-on::after").join("\n");
    assert.match(after, /height:\s*2px/, name + ": 2px underline");
    assert.match(after, /border-radius:\s*0/, name + ": underline ends square");
    assert.match(after, /left:\s*0;\s*right:\s*0/, name + ": underline spans the option");
    const bar = ruleBody(html, ".time-filters").join("\n");
    assert.match(bar, /border-bottom:\s*1px solid rgba\(92, 74, 62, 0\.18\)/, name + ": thin baseline under the row");
  }
});

test("v2.4.2 time filter counts are 11px sans tabular-nums badges", () => {
  for (const [name, html] of pages) {
    const count = ruleBody(html, ".time-filter .time-filter-count").join("\n");
    assert.match(count, /font-variant-numeric:\s*tabular-nums/, name + ": tabular nums");
    assert.match(count, /font-size:\s*11px !important/, name + ": 11px");
    assert.match(count, /font-family:\s*'Inter'[^;]*sans-serif !important/, name + ": sans-serif numerals");
    assert.match(count, /border:\s*1px solid rgba\(92, 74, 62, 0\.22\)/, name + ": thin badge outline");
    const kicker = ruleBody(html, ".time-filters-kicker").join("\n");
    assert.match(kicker, /color:\s*#8C8178 !important/, name + ": muted kicker");
  }
});

test("v2.12.2 site version is 2.12.2", () => {
  assert.equal(read("VERSION").trim(), "2.12.2");
  assert.match(read("index.html"), /<span class="site-version">v2\.12\.2<\/span>/);
});
