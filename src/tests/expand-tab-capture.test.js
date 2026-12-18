"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const asset=file=>fs.readFileSync(path.resolve(__dirname,"../..",file),"utf8");

test("新版页面不再要求浏览器标签页权限，旧脚本也不能再打开采集窗口",()=>{
  for (const file of ["src/template.html","index.html"]) {
    const html=asset(file);
    assert.doesNotMatch(html,/expand-tab-capture|expandTabCapture|getDisplayMedia|ex-collect|data-ex="(?:browser|collect)-/);
    assert.match(html,/id="expand-file"/);
  }
  const sandbox={window:{}};
  vm.runInNewContext(asset("expand-tab-capture.js"),sandbox);
  assert.deepEqual(sandbox,{window:{}});
});
