"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { database } = require("./memory-db");
const { handle, service } = require("../functions/expandAgent");
const { createModelTools } = require("../functions/expandAgent/models");

const pilot = "member-1", other = "member-10";
const base = {
  OPENAI_API_KEY:"mock-gpt", DEEPSEEK_API_KEY:"mock-deepseek", MOONSHOT_API_KEY:"mock-kimi",
  EXPAND_DEFAULT_PROVIDER:"deepseek", EXPAND_WEB:"0", EXPAND_STREAM:"0"
};
const trial = { ...base, OPENAI_ALLOWED_UIDS:" member-2, " + pilot + ", " };
const submit = {action:"submit", model:"gpt", requestId:"trial-message", searchWeb:"auto", text:"一升是多少毫升？"};
const cap = {action:"capabilities"};
const option = result => result.modelOptions.find(p => p.id === "gpt");

function fixture() {
  const db = database(), calls = [];
  const app = uid => ({database:() => db, auth:() => ({getUserInfo:() => ({uid})})});
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body), text = "一升是 1000 毫升。";
    calls.push([new URL(url).hostname,body.model]);
    return {ok:true,json:async()=>({status:"completed",output:[
      {type:"message",role:"assistant",content:[
        {type:"output_text",text:body.text?.format?.type==="json_schema" ? JSON.stringify({text}) : text}
      ]}
    ]})};
  };
  const worker = env => service({db,env,
    load:async()=>({catalog:[],images:[],warnings:[]}),
    modelTools:args=>createModelTools({...args,fetch})
  });
  return {app,worker,calls};
}

test("GPT access is backward compatible when unset, closed when empty and independent of other providers", async () => {
  const {app} = fixture();
  const before = await handle(app(other),cap,base);
  assert.deepEqual(before.models,["deepseek","gpt","kimi"]);
  assert.deepEqual(await handle(app(pilot),cap,trial),before);
  for (const [uid,env] of [[other,trial],[pilot,{...base,OPENAI_ALLOWED_UIDS:""}],
    [pilot,{...base,OPENAI_ALLOWED_UIDS:" , "}],[pilot,{...trial,OPENAI_ENABLED:"0"}]]) {
    const limited = await handle(app(uid),cap,env);
    assert.deepEqual(limited.models,["deepseek","kimi"]);
    assert.deepEqual(limited.modelOptions.filter(p=>p.enabled).map(p=>p.id),["deepseek","kimi"]);
    assert.equal(option(limited)?.model,undefined);
    assert.equal(option(limited)?.revision,undefined);
    assert.equal((await handle(app(uid),submit,env)).error,"unavailable");
  }
  assert.equal((await handle(app(pilot),cap,{...trial,EXPAND_ALLOWED_UIDS:other})).error,"auth");
});

test("only a server-authenticated pilot can queue GPT, even with a copied route and forged identity", async () => {
  const {app,worker,calls} = fixture();
  const authorized = await handle(app(pilot),cap,trial);
  const {revision,model} = option(authorized);
  assert.match(revision,/^[a-f0-9]{64}$/);
  const forged = {uid:pilot,TCB_UUID:pilot,auth:{uid:pilot},route:revision};
  assert.deepEqual((await handle(app(other),{...cap,...forged},trial)).models,["deepseek","kimi"]);
  for (const extra of [{},{modelRevision:revision}]) {
    const denied = await handle(app(other),{...submit,...forged,...extra},trial);
    assert.equal(denied.ok,false);
    assert.ok(["unavailable","model_changed"].includes(denied.error));
  }
  const api = worker(trial);
  assert.deepEqual((await api.dispatch(other,{action:"list"})).threads,[]);
  for (const [uid,id] of [[other,"deepseek"],[pilot,"gpt"]]) {
    const selected = authorized.modelOptions.find(p=>p.id===id);
    const queued = await handle(app(uid),{...submit,model:id,modelRevision:selected.revision},trial);
    assert.equal(queued.thread.status,"queued");
    const done = await api.dispatch(uid,{action:"execute",threadId:queued.thread.id});
    assert.equal(done.thread.status,"done");
    assert.equal(done.messages.at(-1).requestedModel,id);
    assert.match(done.messages.at(-1).text,/1000/);
  }
  assert.deepEqual(calls,[["api.deepseek.com",authorized.modelOptions.find(p=>p.id==="deepseek").model],
    ["api.openai.com",model]]);
});

for (const path of ["execute","tick"]) test("revoking GPT after submission blocks " + path + " without rerouting", async () => {
  const {app,worker,calls} = fixture();
  const queued = await handle(app(pilot),submit,trial);
  assert.equal(queued.thread.status,"queued");
  const threadId = queued.thread.id;
  const api = worker({...trial,OPENAI_ALLOWED_UIDS:other});
  if (path==="tick") await api.tick();
  else await api.dispatch(pilot,{action:"execute",threadId});
  const saved = await api.dispatch(pilot,{action:"get",threadId});
  assert.equal(saved.thread.status,"failed");
  assert.equal(saved.messages.at(-1).requestedModel,"gpt");
  assert.match(saved.messages.at(-1).text,/未转交/);
  assert.deepEqual(calls,[]);
});
