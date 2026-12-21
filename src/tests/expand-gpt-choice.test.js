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

function fixture(countryOf) {
  const db = database(), requests = [];
  const env = {
    OPENAI_API_KEY:"mock-openai", OPENAI_ALLOWED_UIDS:member, OPENAI_MODEL:"gpt-6.3-astra",
    DEEPSEEK_API_KEY:"mock-deepseek", MOONSHOT_API_KEY:"mock-kimi",
    EXPAND_DEFAULT_PROVIDER:"deepseek", EXPAND_WEB:"0", EXPAND_STREAM:"0"
  };
  if (countryOf) env.EXPAND_GPT_REGION_GATE = "1";
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({url,body});
    return Response.json({status:"completed",model:body.model,output:[
      {type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify({text:answer})}]}
    ]});
  };
  const forbid = async () => { throw Error("unexpected lookup"); };
  const app = service({db,env,countryOf,getClientIP:()=>"8.8.8.8",knowledge:{disabled:true},load:forbid,skills:forbid,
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

test("the GPT region notice never selects a model, and reopening the menu checks availability again", async () => {
  let country;
  const f = fixture(()=>country), p = f.open();
  const menu = () => p.el("ex-menu").innerHTML;
  const reads = () => p.calls.filter(c=>c.data.action==="capabilities").length;
  await p.mount();
  p.draft(question);
  p.act("model"); await tick();
  assert.equal(reads(),2);
  assert.match(menu(),/<details class="ex-model-limit"><summary [^>]*>\s*<span>GPT-6\.3 Astra<\/span><small>地区未识别/);
  assert.doesNotMatch(menu(),/data-value="gpt"|8\.8\.8\.8/);
  p.act("choose","gpt");
  assert.match(p.el("ex-model").innerHTML,/>DeepSeek V4\.1 Flash</);
  p.act("choose","kimi");
  country = "CN";
  p.act("model"); await tick();
  assert.equal(reads(),3);
  assert.match(menu(),/<small>当前地区不可用/);
  assert.doesNotMatch(menu(),/data-value="gpt"|地区未识别/);
  p.act("choose","gpt");
  assert.match(p.el("ex-model").innerHTML,/>Kimi K3\.1 Pro</);
  assert.equal(p.el("expand-input").value,question);
  assert.equal(sends(p).length,0);
  country = "SG";
  p.act("model"); p.act("model"); await tick();
  assert.equal(reads(),4);
  assert.doesNotMatch(menu(),/ex-model-limit|当前地区不可用/);
  assert.match(menu(),/data-value="gpt"/);
  p.act("choose","gpt");
  assert.match(p.el("ex-model").innerHTML,/>GPT-6\.3 Astra</);
  assert.equal(p.el("expand-input").value,question);
  assert.deepEqual(f.requests,[]);
});

test("only explicit region issues produce a notice, with a localized place inside the explanation only", async () => {
  const blocked = {model:"gpt-6.3-astra",reason:"region_unsupported"};
  const cap = {ok:true,version:"expand-v1",models:["deepseek"],modelOptions:[{id:"deepseek",label:"DeepSeek"}]};
  const p = page(data=>data.action==="capabilities" ? cap : {ok:true,threads:[],messages:[]});
  await p.mount();
  async function menu(gptAvailability) {
    cap.gptAvailability = gptAvailability;
    p.act("model"); await tick(); p.act("model");
    return p.el("ex-menu").innerHTML;
  }
  for (const [region,name] of [["CN","中国大陆"],["hk","中国香港"],["MO","中国澳门"],["RU","俄罗斯"]]) {
    const html = await menu({...blocked,region});
    assert.ok(html.includes('title="红孩子识别到本次连接来自'+name));
    assert.ok(html.includes('<p class="ex-hint">红孩子识别到本次连接来自'+name));
    const closed = html.split("</summary>")[0].replace(/<[^>]+>/g,"");
    assert.ok(!closed.includes(name));
    assert.match(closed,/当前地区不可用/);
  }
  for (const region of [null,"","ZZ","QO","UK","CN,HK","8.8.8.8","<img src=x>",["CN"]]) {
    const html = await menu({...blocked,region});
    assert.match(html,/<p class="ex-hint">当前地区暂未开放 GPT。/);
    assert.doesNotMatch(html,/本次连接来自|8\.8\.8\.8|<img/);
  }
  const unknown = await menu({...blocked,reason:"region_unknown",region:"CN"});
  assert.match(unknown,/地区未识别/);
  assert.doesNotMatch(unknown,/本次连接来自|中国大陆/);
  for (const invalid of [null,{}, {reason:"region_unknown"}, {...blocked,reason:"anonymous"},
    {...blocked,model:"gpt-<img src=x>"},{...blocked,model:"unrelated"}]) {
    assert.doesNotMatch(await menu(invalid),/ex-model-limit|GPT|<img/);
  }
  cap.models.push("gpt");
  cap.modelOptions.push({id:"gpt",model:blocked.model,label:"GPT"});
  assert.doesNotMatch(await menu(blocked),/ex-model-limit/);
});
