const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const pages = ["index.html", "archive.html", "src/template.html", "src/archive-template.html"];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

test("every page uses one baseline-aligned platform mark rule", () => {
  for (const rel of pages) {
    const html = read(rel);
    assert.match(html, /平台 LOGO 同行对齐/, rel + " missing shared alignment rule");
    assert.match(html, /vertical-align:\s*bottom/, rel + " does not pin platform marks to the text baseline");
    assert.match(html, /window\.__alignPlatformMarks\s*=\s*alignPlatformMarks/, rel + " missing runtime ink alignment");
    assert.match(html, /measureText\("永"\)/, rel + " does not measure the CJK ink center");
  }
});

test("inline platform marks keep restrained spacing beside punctuation", () => {
  for (const rel of pages) {
    const html = read(rel);
    assert.match(html, /\.plat-inline\.sp-punct-l/, rel);
    assert.match(html, /\.plat-inline\.sp-punct-r/, rel);
  }
});

test("pixel alignment verifier is present and fails above 1px", () => {
  const script = read("scripts/verify-logo-alignment.mjs");
  assert.match(script, /const LIMIT = 1\.0/);
  assert.match(script, /deviceScaleFactor: DSF/);
  assert.match(script, /全平台矩阵/);
  assert.match(script, /process\.exit\(1\)/);
});
