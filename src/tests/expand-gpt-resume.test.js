"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { page, tick } = require("./expand-page");

function available(allow) {
  const models = allow ? ["deepseek","gpt"] : ["deepseek"];
  return {
    ok:true, version:"expand-v1", models,
    modelOptions:models.map(id=>({id,model:id==="gpt"?"gpt-6.3-astra":id,revision:"a".repeat(64)})),
  };
}

test("a refreshed model list respects current service availability and keeps the same draft", async()=>{
  let allow=false;
  const p=page(e=>e.action==="capabilities"?available(allow):{ok:true,threads:[],messages:[]});
  await p.mount();
  p.draft("原草稿");
  const toggle=async()=>{p.act("model");await tick();};
  await toggle();
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/data-value="gpt"/);
  if (!p.el("ex-menu").hidden) await toggle();
  allow=true;
  await toggle();
  p.act("choose","gpt");
  assert.match(p.el("ex-model").innerHTML,/GPT-6\.3 Astra/);
  allow=false;
  await toggle();
  p.act("send"); await tick();
  assert.equal(p.el("expand-input").value,"原草稿");
  assert.equal(p.calls.filter(c=>c.data.action==="submit").length,0);
  if (!p.el("ex-menu").hidden) await toggle();
  allow=true;
  await toggle();
  assert.match(p.el("ex-menu").innerHTML,/data-value="gpt"/);
  assert.equal(p.el("expand-input").value,"原草稿");
});
