"use strict";

// Run in the checkout containing both the site and expandAgent. Only the
// CloudBase transport, database and external model response are simulated.
const test = require("node:test");
const assert = require("node:assert/strict");
const { page, tick } = require("./expand-page");
const { database } = require("../../cloudbase/tests/memory-db");
const { service } = require("../../cloudbase/functions/expandAgent");
const { createModelTools } = require("../../cloudbase/functions/expandAgent/models");

const question = "帮我写一句图书馆的安静提示语。";
const answer = "请轻声交谈，留一份安静给阅读。";
const member = "trial";

function fixture() {
  const db = database(), requests = [];
  const env = {
    OPENAI_API_KEY:"mock-openai", OPENAI_ALLOWED_UIDS:member, OPENAI_MODEL:"gpt-6.3-astra",
    DEEPSEEK_API_KEY:"mock-deepseek", MOONSHOT_API_KEY:"mock-kimi",
    EXPAND_DEFAULT_PROVIDER:"deepseek", EXPAND_WEB:"0", EXPAND_STREAM:"0"
  };
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({url,body});
    return Response.json({status:"completed",model:body.model,usage:{input_tokens:100,output_tokens:30},output:[
      {type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify({text:answer})}]}
    ]});
  };
  const forbid = async () => { throw Error("unexpected lookup"); };
  const app = service({db,env,knowledge:{disabled:true},load:forbid,skills:forbid,
    inspector:()=>forbid, modelTools:args=>createModelTools({...args,fetch})});
  let execution;
  function open(uid = member) {
    return page((event,name) => {
      if (name==="experienceApi") return {ok:true,messages:[]};
      assert.equal(name,"expandAgent");
      const task = app.dispatch(uid,structuredClone(event));
      if (event.action==="execute") execution = task;
      return task;
    },uid);
  }
  return {env,open,requests,done:()=>execution};
}

const choices = p => [...p.el("ex-menu").innerHTML.matchAll(/<span>([^<]+)<\/span>/g)].map(m=>m[1]);
const sends = p => p.calls.filter(c=>c.data.action==="submit");

test("choose GPT beside DeepSeek and Kimi, send through Responses and restore the saved model and reply", async () => {
  const f = fixture(), p = f.open();
  await p.mount();
  p.act("model"); await tick();
  assert.deepEqual(choices(p),["DeepSeek V4.1 Flash","GPT-6.3 Astra","Kimi K3.1 Pro"]);
  assert.match(p.el("ex-model").innerHTML,/>DeepSeek V4\.1 Flash</);
  p.act("choose","gpt");
  assert.match(p.el("ex-model").innerHTML,/>GPT-6\.3 Astra</);
  assert.match(p.el("ex-menu").innerHTML,/data-value="gpt" aria-pressed="true"/);
  p.draft(question); p.act("send"); await tick();
  const [request] = sends(p);
  assert.equal(request.data.model,"gpt");
  assert.match(request.data.modelRevision,/^[a-f0-9]{64}$/);
  assert.equal(request.data.searchWeb,"auto");
  const done = await f.done();
  assert.equal(done.thread.status,"done");
  assert.equal(done.messages.at(-1).requestedModel,"gpt");
  assert.equal(done.messages.at(-1).text,answer);
  assert.equal(done.messages.at(-1).gptUsage,undefined);
  const [{url,body}] = f.requests;
  assert.equal(url,"https://api.openai.com/v1/responses");
  assert.equal(body.model,"gpt-6.3-astra");
  assert.equal(body.store,false);
  assert.equal(JSON.parse(body.input[0].content[0].text).text,question);
  await p.poll();
  p.act("choose","kimi");
  assert.match(p.el("ex-model").innerHTML,/>Kimi K3\.1 Pro</);
  assert.match(p.transcript(),/>GPT-6\.3 Astra</);
  assert.ok(p.transcript().includes(answer));

  const restored = f.open();
  await restored.mount();
  restored.act("open","v1-" + done.thread.id); await tick();
  assert.match(restored.el("ex-model").innerHTML,/>GPT-6\.3 Astra</);
  assert.match(restored.transcript(),/>GPT-6\.3 Astra</);
  assert.ok(restored.transcript().includes(question) && restored.transcript().includes(answer));
  assert.doesNotMatch(restored.transcript(),/预估费用|ex-usage|本轮用量|estimatedMicroUsd/);

  f.env.OPENAI_MODEL = "gpt-test";
  const upgraded = f.open();
  await upgraded.mount();
  upgraded.act("open","v1-" + done.thread.id); await tick();
  assert.match(upgraded.el("ex-model").innerHTML,/>GPT-Test</);
  assert.match(upgraded.transcript(),/>GPT-6\.3 Astra</);
  assert.equal(f.requests.length,1);
});

test("unconfigured or unauthorized GPT cannot be chosen, and revocation never moves a GPT draft to DeepSeek", async () => {
  const f = fixture(), p = f.open(), other = f.open("other");
  await other.mount();
  assert.deepEqual(choices(other),["DeepSeek V4.1 Flash","Kimi K3.1 Pro"]);
  other.act("choose","gpt");
  assert.match(other.el("ex-model").innerHTML,/>DeepSeek V4\.1 Flash</);
  await p.mount();
  p.act("choose","gpt"); p.draft(question);
  delete f.env.OPENAI_API_KEY;
  p.act("model"); await tick();
  assert.deepEqual(choices(p),["DeepSeek V4.1 Flash","Kimi K3.1 Pro"]);
  p.act("choose","gpt"); p.act("send"); await tick();
  assert.equal(p.el("expand-input").value,question);
  assert.equal(sends(p).length,0);
  assert.deepEqual(f.requests,[]);
});

test("a normal GPT route rejection alone does not enable the same rejected revision",async()=>{
  const option={id:"gpt",model:"gpt-6.3-astra",revision:"a".repeat(64),enabled:true};
  const cap={ok:true,version:"expand-v1",models:["gpt"],modelOptions:[option]};
  const p=page(data=>data.action==="capabilities"?cap:data.action==="submit"?{ok:false,error:"model_changed"}:
    {ok:true,threads:[],messages:[]});
  await p.mount(); p.draft(question); p.act("send"); await tick();
  p.act("model"); await tick();
  assert.doesNotMatch(p.el("ex-menu").innerHTML,/data-value="gpt"/);
  p.act("choose","gpt"); p.act("send"); await tick();
  assert.equal(sends(p).length,1);
  assert.equal(p.el("expand-input").value,question);
});
