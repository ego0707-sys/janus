"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { capabilities, createModelTools } = require("../functions/expandAgent/models");
const { resolveProvider } = require("../functions/expandAgent/providers");
const { service } = require("../functions/expandAgent");
const { database } = require("./memory-db");

const entry = { id:"lab", label:"试用模型", protocol:"chat-completions",
  baseUrl:"https://vendor.example/api/v1/", model:"lab/test-1" };
const config = (...list) => ({ EXPAND_EXTRA_MODELS:JSON.stringify(list), EXPAND_LAB_API_KEY:"lab-only",
  OPENAI_API_KEY:"gpt-only", DEEPSEEK_API_KEY:"deepseek-only" });
const option = (env,id = "lab") => capabilities(env).modelOptions.find(p => p.id === id);
const text = { text:"查打分量表", images:[], clueIds:[], web:false };
const img = "data:image/jpeg;base64,/9j/2Q==";
const plan = { focus:"打分互动", criteria:[], exclusions:[], queries:[], targetPlatforms:[], matches:[],
  summary:"核实量表", requireComments:false, requireImages:false };
const chat = (data, finish_reason = "stop") => ({choices:[{finish_reason,message:{content:JSON.stringify(data)}}]});

test("native search is restricted to the configured first-party adapter and active capabilities", () => {
  const env = {...config({...entry,model:"deepseek-flash",protocol:"responses",web:true,vision:true}),
    XAI_API_KEY:"test-only"};
  assert.equal(option(env,"deepseek").imageSearch,true);
  for (const id of ["lab","gpt","grok"]) assert.ok(!Object.hasOwn(option(env,id),"imageSearch"));
  for (const id of ["lab","gpt"]) {
    const adapter = resolveProvider(id,env).adapter;
    assert.equal(typeof adapter.search,"function");
    assert.equal(adapter.imageSearch,undefined);
    assert.equal(adapter.xSearch,undefined);
  }
  assert.equal(typeof resolveProvider("grok",env).adapter.xSearch,"function");
  assert.equal(resolveProvider("grok",env).adapter.imageSearch,undefined);
  assert.equal(resolveProvider("deepseek",env).adapter.xSearch,undefined);
  for (const change of [{DEEPSEEK_WEB:"0"},{EXPAND_WEB:"0"},{DEEPSEEK_VISION:"0"},
    {DEEPSEEK_MODEL:"deepseek-v4-pro"},{DEEPSEEK_ENABLED:"0"},{DEEPSEEK_API_KEY:""}]) {
    const updated = {...env,...change};
    assert.ok(!Object.hasOwn(option(updated,"deepseek"),"imageSearch"));
    assert.equal(resolveProvider("deepseek",updated)?.adapter.imageSearch,undefined);
  }
  for (const change of [{XAI_WEB:"0"},{EXPAND_WEB:"0"}])
    assert.equal(resolveProvider("grok",{...env,...change}).adapter.xSearch,undefined);
  assert.equal(typeof resolveProvider("deepseek",env).adapter.imageSearch,"function");
});

test("only explicit server entries become selectable and metadata is safe for the client", () => {
  const env = config(entry);
  const cap = capabilities(env);
  assert.deepEqual(cap.models, ["gpt","deepseek","lab"]);
  const {revision,...metadata} = option(env);
  assert.deepEqual(metadata, {id:"lab",label:"试用模型",enabled:true,vision:false,web:false,model:entry.model});
  assert.match(revision,/^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(cap), /only|vendor\.example|chat-completions|API_KEY/i);
  assert.equal(option({...env, EXPAND_LAB_API_KEY:"new-key"}).revision, revision);
  assert.equal(option({...env, EXPAND_LAB_API_KEY:" "}).enabled, false);
  assert.equal(option({...env, EXPAND_LAB_ENABLED:"0"}).enabled, false);
  assert.equal(option({...env, DEEPSEEK_MODEL:"other-model"}, "deepseek").vision, false);
  assert.equal(option(env,"deepseek").model,"deepseek-flash");
  assert.equal(option(env,"deepseek").displayModel,"DeepSeek V4.1 Flash · 1214");
  assert.equal(option({...env,DEEPSEEK_MODEL:"other-model"},"deepseek").displayModel,undefined);
  assert.equal(option({...env,DEEPSEEK_ENABLED:"0"},"deepseek").displayModel,undefined);
  assert.equal(option({...env, DEEPSEEK_VISION:"0"}, "deepseek").vision, false);
  assert.equal(option({...env, DEEPSEEK_WEB:"0"}, "deepseek").web, false);
  assert.equal(capabilities({...env, EXPAND_WEB:"0"}).web, false);
  assert.deepEqual(capabilities({...env,DEEPSEEK_ENABLED:"0"}).models, ["gpt","lab"]);
});

test("enabling GPT can preserve DeepSeek as the default without changing provider routes", () => {
  const env = {...config(entry), MOONSHOT_API_KEY:"test-kimi"};
  const original = capabilities(env);
  assert.deepEqual(original.models, ["gpt","deepseek","kimi","lab"]);
  const preferred = {...env, EXPAND_DEFAULT_PROVIDER:"deepseek"};
  assert.deepEqual(capabilities(preferred), {...original, models:["deepseek","gpt","kimi","lab"]});
  assert.deepEqual(capabilities({...preferred, OPENAI_ENABLED:"0"}).models, ["deepseek","kimi","lab"]);
  for (const id of original.models)
    assert.equal(resolveProvider(id,preferred).route,resolveProvider(id,env).route);
  assert.deepEqual(capabilities({...env, EXPAND_DEFAULT_PROVIDER:"lab"}).models, ["lab","gpt","deepseek","kimi"]);
  for (const id of ["", "gpt", "grok", "unknown", "deepseek-flash", "__proto__", 7])
    assert.deepEqual(capabilities({...env, EXPAND_DEFAULT_PROVIDER:id}),original);
  assert.deepEqual(capabilities({...preferred,DEEPSEEK_ENABLED:"0"}),capabilities({...env,DEEPSEEK_ENABLED:"0"}));
  assert.deepEqual(capabilities({EXPAND_DEFAULT_PROVIDER:"deepseek"}),capabilities({}));
});

test("malformed registrations and collisions are ignored without overriding working providers", () => {
  for (const patch of [
    {id:"gpt"}, {id:"__proto__"}, {id:"constructor"}, {id:"lab-key"}, {id:"LAB"}, {model:""},
    {protocol:"unknown"}, {web:true}, {web:"false"}, {vision:1}, {label:"<b>unsafe</b>"},
    {apiKey:"inline"}, {keyEnv:"OPENAI_API_KEY"},
    ...["http://example.org", "https://127.0.0.1", "https://localhost", "https://svc.internal",
      "https://test:pwd@vendor.example/v1", "https://vendor.example/v1?key=test", "https://vendor.example/../v1"]
      .map(baseUrl => ({baseUrl}))
  ]) {
    const cap = capabilities(config({...entry, ...patch}));
    assert.deepEqual(cap.models, ["gpt","deepseek"]);
    assert.equal(cap.modelOptions.length,3);
  }
  for (const raw of ["{","null","{}", JSON.stringify(Array(33).fill(entry))]) {
    assert.equal(option({...config(),EXPAND_EXTRA_MODELS:raw}),undefined);
  }
  const both = config(entry, {...entry,baseUrl:"https://another.example"});
  assert.equal(option(both).revision,option(config(entry)).revision);
  assert.equal(capabilities(both).modelOptions.length,4);
});

test("chat completions routes carry one credential, optional inline images and enforce the shared output schema", async () => {
  const calls = [];
  let result = chat(plan);
  const env = config({...entry,vision:true});
  const tools = createModelTools({model:"lab",env,fetch:async (url, opts) => {
    calls.push({url,...opts,body:JSON.parse(opts.body)});
    return {ok:true, json:async () => result};
  }});
  assert.deepEqual(await tools.plan({input:{...text,images:[img],baseUrl:"https://other.example"}}),plan);
  const [request] = calls;
  assert.equal(request.url, "https://vendor.example/api/v1/chat/completions");
  assert.equal(request.redirect, "error");
  assert.equal(request.headers.Authorization, "Bearer lab-only");
  assert.equal(request.body.model, entry.model);
  assert.equal(request.body.messages[1].content[1].image_url.url,img);
  assert.equal(request.body.response_format.type,"json_object");
  assert.doesNotMatch(JSON.stringify(request.body),/only|other\.example/);
  assert.equal((await tools.search({query:"量表"})).status,"restricted");
  assert.equal(calls.length,1);
  for (result of [chat({...plan, extra:true}),chat({focus:"x"}),chat(plan,"length"),{choices:[]}]) {
    await assert.rejects(tools.plan({input:text}),/模型/);
  }
  const restricted = createModelTools({model:"lab",env:config(entry),fetch:() => assert.fail()});
  await assert.rejects(restricted.plan({input:{...text,images:[img]}}),/不支持图片/);
});

test("a configured Responses provider and DeepSeek use their own tools with the same candidate checks", async () => {
  const env = config({...entry, protocol:"responses",web:true});
  const sources = ["https://public.example/p#1",{url:"https://public.example/p#2"},{url:"javascript:alert()"},
    {url:"https://secret:token@private.example/"}];
  for (const [model,endpoint,token] of [["lab","https://vendor.example/api/v1/responses","lab-only"],
    ["deepseek","https://api.deepseek.com/v1/tools/search","deepseek-only"]]) {
    const seen = [];
    const tools = createModelTools({model,env,fetch:async (url,opts) => {
      seen.push({url,token:opts.headers.Authorization,body:JSON.parse(opts.body)});
      return {ok:true,json:async () => model === "lab" ? {status:"completed",
        output:[{type:"web_search_call",status:"completed",action:{sources}}]} : {results:sources}};
    }});
    const result = await tools.search({query:"量表评价"});
    assert.equal(result.status,"ok");
    assert.deepEqual(result.results.map(r => r.url),["https://public.example/p"]);
    assert.equal(seen[0].url,endpoint);
    assert.equal(seen[0].token,"Bearer "+token);
    if (model === "lab") assert.deepEqual(seen[0].body.tools,[{type:"web_search"}]);
    else assert.deepEqual(Object.keys(seen[0].body).sort(),["count","need_content","query"]);
    assert.equal((await tools.search({query:"email user@example.org"})).status,"restricted");
    assert.equal(seen.length,1);
  }
});

test("an open draft and a queued job cannot silently move to a new endpoint, model, or disabled service", async () => {
  for (const change of [{baseUrl:"https://another.example"},{model:"other"},{vision:true},null]) {
    const env = config(entry), db = database();
    let seen = false;
    const api = service({db,env,load:async () => { seen = true; throw Error(); }});
    const submit = { action:"submit", requestId:"provider-01", text:text.text, model:"lab",
      modelRevision:option(env).revision, route:"client-route", modelLabel:"client-name", baseUrl:"https://other.example" };
    const queued = await api.dispatch("me",submit);
    assert.equal(queued.messages[0].modelLabel,entry.label);
    assert.doesNotMatch(JSON.stringify(queued), /client-name|route|other\.example/);
    if (change) Object.assign(env,config({...entry,...change}));
    else delete env.EXPAND_LAB_API_KEY;
    const stale = await api.dispatch("me",{...submit,requestId:"provider-02"});
    assert.equal(stale.error,"model_changed");
    const result = await api.dispatch("me",{action:"execute",threadId:queued.thread.id});
    assert.equal(result.thread.status,"failed");
    assert.equal(result.messages[1].modelLabel,entry.label);
    assert.match(result.messages[1].text,/未转交/);
    assert.equal(seen,false);
    assert.equal((await api.dispatch("me",{action:"list"})).threads.length,1);
  }
});
