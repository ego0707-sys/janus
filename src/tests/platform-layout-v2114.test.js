const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const vm = require("node:vm");

const root = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

function platforms() {
  const html = read("index.html");
  const start = html.indexOf("const PLATFORMS = ") + "const PLATFORMS = ".length;
  const end = html.indexOf("\n", start);
  return JSON.parse(html.slice(start, end).replace(/;\s*$/, ""));
}

test("v2.11.4 media without official icons remain plain text", () => {
  const list = platforms();
  for (const p of list) {
    assert.ok(!p.keys.some((k) => ["新浪", "新浪网", "新浪财经", "新浪新闻", "sina"].includes(k)), p.keys.join(","));
    assert.ok(!/<text[\s>]/i.test(p.svg), "no text-generated platform icon: " + p.keys[0]);
  }
  const logo = read("src/logo.py");
  assert.doesNotMatch(logo, /cjk_char_svg|latin_char_svg/);
  const html = read("index.html");
  function fn(name) {
    const start = html.indexOf("    function " + name + "(");
    assert.ok(start >= 0, name);
    const end = html.indexOf("\n    }", start);
    return html.slice(start, end + 6);
  }
  const ctx = { PLATFORMS: list, esc: (s) => String(s ?? "") };
  vm.createContext(ctx);
  vm.runInContext(["matchPlatform", "isWordmark", "platOne", "plat"].map(fn).join("\n"), ctx);
  for (const name of ["新浪财经", "新浪网", "新浪新闻"]) assert.equal(ctx.plat(name), name);
  for (const name of ["快手", "知乎", "小红书", "抖音"]) assert.match(ctx.plat(name), /<svg/);
});

test("v2.11.4 full-site platform layout passes the mandatory browser gate", { timeout: 600000 }, () => {
  const run = spawnSync(process.execPath, [path.join(root, "scripts", "verify-logo-alignment.mjs"), root], {
    cwd: root,
    encoding: "utf8",
    timeout: 590000,
    maxBuffer: 20 * 1024 * 1024,
  });
  assert.ifError(run.error);
  const output = (run.stdout || "") + "\n" + (run.stderr || "");
  const failures = output.split("\n").filter((l) => /FAIL|Error/.test(l)).join("\n");
  assert.equal(run.status, 0, failures || output.slice(-4000));
  assert.match(run.stdout, /strict checked [1-9]\d*; failed 0/);
});
