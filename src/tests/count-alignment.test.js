"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");

for (const name of ["src/template.html", "index.html"]) {
  test(name + ": count boxes use symmetric centering and lining sans-serif numerals", () => {
    const html = fs.readFileSync(path.join(ROOT, name), "utf8");
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>")).replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({
      selectors: m[1].split(",").map(s => s.trim()),
      body: m[2]
    }));

    const countSelectors = [
      ".time-filter .time-filter-count",
      ".se-filters .time-filter .time-filter-count",
      ".platform-filter .platform-filter-count",
      ".se-filters .platform-filter .platform-filter-count",
      ".se-chip .n"
    ];
    for (const selector of countSelectors) {
      const matching = rules.filter(r => r.selectors.includes(selector));
      assert.ok(matching.length, selector);
      for (const r of matching) {
        for (const m of r.body.matchAll(/(?:^|;)\s*padding(?:-(top|bottom))?\s*:\s*([^;]+)/g)) {
          const values = m[2].replace("!important", "").trim().split(/\s+/);
          if (m[1]) assert.equal(values[0], "0", selector + ": " + m[0]);
          else {
            assert.equal(values[0], "0", selector + ": " + m[0]);
            if (values.length > 2) assert.equal(values[2], values[0], selector + ": " + m[0]);
          }
        }
        assert.doesNotMatch(r.body, /transform\s*:\s*translateY\(/, selector);
      }
      const last = matching[matching.length - 1].body;
      assert.match(last, /display:\s*inline-flex/);
      assert.match(last, /align-items:\s*center/);
      assert.match(last, /justify-content:\s*center/);
      assert.match(last, /line-height:\s*1/);
      assert.match(last, /font-variant-numeric:\s*lining-nums tabular-nums/);
    }

    const section = html.slice(html.indexOf("/* 筛选按钮与计数：上下对称，数字统一为等高无衬线 */"), html.indexOf("</style>"));
    assert.ok(section.length > 0);
    assert.match(section, /:is\(\.time-filter, \.platform-filter, \.risk-filter/);
    assert.match(section, /"Microsoft YaHei", sans-serif !important/);
    assert.match(section, /\.path-tab,\s*\.path-tab\.steady-tab\s*\{[^}]*align-items:\s*baseline/);
    assert.match(html, /window\.__alignCountNumbers\s*=\s*align/);
    assert.doesNotMatch(css, /\.a-stats\.se-stats-compact\s+\.[kv]\s*\{[^}]*translateY/);
  });
}
