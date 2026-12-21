"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { page, tick } = require("./expand-page");

function available(allow) {
  const models = allow ? ["deepseek","gpt"] : ["deepseek"];
  return {
    ok:true, version:"expand-v1", models,
    modelOptions:models.map(id=>({id,model:id==="gpt"?"gpt-6.3-astra":id,revision:"a".repeat(64)})),
    gptAvailability:allow ? undefined : {model:"gpt-6.3-astra",reason:"region_unsupported",region:"CN"}
  };
}

test("foreground, reconnect and page restore refresh an open menu or a GPT draft without sending it", async () => {
  let allow = false, reads = 0;
  const p = page(e=>{
    if (e.action === "capabilities") { reads++; return available(allow); }
    return {ok:true,threads:[],messages:[]};
  });
  const {window,document} = p.ctx;
  const visible = async value=>{
    document.hidden = !value;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick();
  };
  await p.mount();
  await visible(true);
  assert.equal(reads,1);
  p.draft("这段草稿请保留");
  p.act("model"); await tick();
  assert.match(p.el("ex-menu").innerHTML,/当前地区不可用/);
  await visible(false);
  allow = true;
  window.dispatchEvent(new Event("online")); await tick();
  assert.equal(reads,2);
  await visible(true);
  assert.match(p.el("ex-menu").innerHTML,/data-value="gpt"/);
  p.act("choose","gpt");
  allow = false;
  window.dispatchEvent(new Event("online")); await tick();
  assert.match(p.el("ex-model").innerHTML,/选择模型/);
  p.act("send"); await tick();
  allow = true;
  window.dispatchEvent(Object.assign(new Event("pageshow"),{persisted:true})); await tick();
  assert.match(p.el("ex-model").innerHTML,/GPT-6\.3 Astra/);
  assert.equal(p.el("expand-input").value,"这段草稿请保留");
  assert.equal(p.calls.filter(c=>c.data.action==="submit").length,0);
  p.ui.leave();
  await visible(true);
  assert.equal(reads,5);
});
