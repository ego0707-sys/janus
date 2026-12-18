"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const asset = file => fs.readFileSync(path.resolve(__dirname, "../..", file));
const script = asset("expand-notify-sw.js").toString();
const root = "https://example.test/a/subsite/";

test("manifest and PNG icons are local and portable to a project subdirectory",()=>{
  const manifest=JSON.parse(asset("expand.webmanifest"));
  assert.equal(new URL(manifest.start_url,root).href,root+"#expand");
  assert.equal(new URL(manifest.scope,root).href,root);
  assert.equal(manifest.display,"standalone");
  for (const size of [192,512]) {
    const icon=manifest.icons.find(i=>i.sizes===size+"x"+size);
    assert.equal(icon.type,"image/png");
    assert.equal(new URL(icon.src,root).href,root+"expand-icon-"+size+".png");
    const bytes=asset(icon.src);
    assert.equal(bytes.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
    assert.equal(bytes.readUInt32BE(16),size);
    assert.equal(bytes.readUInt32BE(20),size);
  }
});

test("旧提醒服务只激活并注销自己，不再处理推送、点击、绑定或访问订阅", async () => {
  const handlers = new Map(), calls = [];
  const self = {
    addEventListener(type,handler) { handlers.set(type,handler); },
    async skipWaiting() { calls.push("skipWaiting"); },
    registration:{async unregister() { calls.push("unregister"); return true; }}
  };
  vm.runInNewContext(script,{self});
  assert.deepEqual([...handlers.keys()], ["install","activate"]);
  for (const name of ["install","activate"]) {
    let job;
    handlers.get(name)({waitUntil(promise) {job=promise;}});
    assert.ok(job && typeof job.then === "function");
    await job;
  }
  assert.deepEqual(calls,["skipWaiting","unregister"]);
});
