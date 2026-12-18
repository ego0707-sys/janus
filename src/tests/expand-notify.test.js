"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const path=require("node:path");
const fs=require("node:fs");

const asset=file=>fs.readFileSync(path.resolve(__dirname,"../..",file),"utf8");
test("新页面没有扩线提醒入口、平台登录请求、手机接管、推送注册或本机任务连接",()=>{
  for (const file of ["src/template.html","index.html"]) {
    const html=asset(file);
    assert.doesNotMatch(html,/expand-notify|expandAlerts|expand-alerts|createExpandNotify|continueReview|handoff(Open|Get|Check|Decide|Close|Offer)|https?:\/\/(?:localhost|127\.0\.0\.1):|janus\.expand\.browser/);
    assert.match(html,/id="notify-opt"/); // Site updates are independent of platform reminders.
    assert.match(html,/function openLogin\(/);
  }
});

test("旧页面仍然请求提醒脚本时没有任何初始化行为",()=>{
  const sandbox={window:{}};
  vm.runInNewContext(asset("expand-notify.js"),sandbox);
  assert.deepEqual(sandbox,{window:{}});
});
