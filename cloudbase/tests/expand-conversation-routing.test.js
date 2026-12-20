"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {canQuestion}=require("../functions/expandAgent/planning");

const prompt="从语义范围出发，论证“百搭”不必然是褒义词";
function fixture(route,{legacy=false}={}) {
  let id=0,threadId;
  const actions=[],calls=[];
  const api=service({db:database(),env:{DEEPSEEK_API_KEY:"fixture"},knowledge:{corpus:{cards:[]}},
    load:async()=>{actions.push("catalog");return {catalog:[],images:[],warnings:[]};},
    skills:async()=>{actions.push("skills");return [];},
    modelTools:()=>({
      ...(!legacy && {routeConversation:async args=>{
        actions.push("route");calls.push(args);return route(args);
      }}),
      plan:async({input,history})=>{
        actions.push("plan");calls.push({plan:input,history});
        // A business plan cannot undo an earlier authoritative decision.
        return {question:true,focus:"目标",summary:"答复正文。",needsSearch:input.chatRoute?.intent==="lookup",
          queries:input.chatRoute?.queries || [],matches:[],directions:[]};
      },
      search:async()=>{actions.push("search");return {status:"ok",results:[{url:"https://example.org/work"}]}},
      answerQuestion:async args=>{actions.push("answer");calls.push({answer:args.input});return {text:"有依据的答复。",refs:[1]}}
    }),
    inspector:()=>async({url})=>({url,status:"ok",title:"词义",text:"有依据的答复。"})
  });
  const send=event=>api.dispatch("owner",event);
  async function ask(text,extra={}) {
    actions.length=0;calls.length=0;
    const submitted=await send({action:"submit",requestId:"semantic-route-"+(++id),model:"deepseek",
      searchWeb:"auto",threadId,text,...extra});
    assert.ok(submitted.ok,submitted.error);
    threadId=submitted.thread.id;
    const response=await send({action:"execute",threadId});
    const saved=await send({action:"get",threadId});
    assert.deepEqual(response.messages,saved.messages);
    assert.doesNotMatch(JSON.stringify(saved),/chatRoute|forged-route|raw-service-error/);
    return saved.messages.at(-1);
  }
  return {ask,calls,actions};
}

test("在目录和经验之前按语义分流，客户端不能伪造决定，路由不进入下轮",async()=>{
  const {ask,calls,actions}=fixture(()=>({intent:"answer",queries:["unused"],extra:"discard"}));
  const reply=await ask(prompt,{question:false,chatRoute:{intent:"lookup",queries:["forged-route"]}});
  assert.equal(reply.question,true);
  assert.equal(reply.text,"答复正文。");
  assert.deepEqual(actions,["route","plan"]);
  assert.equal(calls[0].input.chatRoute,undefined);
  assert.deepEqual(calls[1].plan.chatRoute,{intent:"answer"});
  await ask("再从反面讲一遍");
  assert.deepEqual(actions,["route","plan"]);
  assert.equal(calls[0].history.length,2);
  assert.doesNotMatch(JSON.stringify(calls[0].history),/chatRoute|unused/);
});
test("查证路由仅一次，真实查证只用已给的两个查询，答复模型不收到路由",async()=>{
  const {ask,actions,calls}=fixture(()=>({intent:"lookup",queries:["名称","异文","third"],other:"discard"}));
  const reply=await ask("这座新馆正式名称是什么？");
  assert.equal(reply.question,true);
  assert.equal(reply.searchUsed,true);
  assert.deepEqual(actions,["route","plan","search","search","answer"]);
  assert.deepEqual(calls[1].plan.chatRoute,{intent:"lookup",queries:["名称","异文"]});
  assert.equal(calls[2].answer.chatRoute,undefined);
});
test("调查结论不让后续计划覆盖，简短指代沿用业务，用户切到日常问题可直接作答",async()=>{
  const {ask,actions,calls}=fixture(({input})=>({intent:input.text===prompt?"answer":"investigate"}));
  const first=await ask("为什么这句话在不同平台也有人用？");
  assert.deepEqual(actions,["route","catalog","skills","plan"]);
  assert.equal(first.discovery,true);
  assert.ok(!first.question);
  for (const text of ["第二条呢？","还有吗？","那为什么不算？"]) {
    const next=await ask(text);
    assert.ok(!next.question);
    assert.deepEqual(actions,["catalog","skills","plan"]);
    assert.equal(calls[0].plan.question,false);
  }
  assert.ok((await ask(prompt)).question);
  assert.deepEqual(actions,["route","plan"]);
});
test("调查后自带新材料的改写与翻译可切换任务，追问上一条仍保留业务上下文",()=>{
  const history=[{role:"reply",discovery:true}];
  const eligible=text=>canQuestion({autoSearch:true,text},undefined,history);
  assert.equal(eligible("请把这条短信翻译成英文：明天会议取消。"),true);
  assert.equal(eligible("帮我改写这条通知：今天不开门。"),true);
  assert.equal(eligible("上轮第二条为什么不算？"),false);
});
test("目录、明确扩线与查档硬约束不交给聊天路由",async()=>{
  for (const text of ["在微博搜同款话术","逐字查找“今天适合吹泡泡”","这个是否应收录？",
    "用DOM-1作对比","查一查知识库里的纸鸢报告"]) {
    const {ask,actions}=fixture(()=>({intent:"answer"}));
    await ask(text);
    assert.ok(!actions.includes("route"),text);
  }
  for(const extra of [{continuation:{seedText:"前一题"}},{clueIds:["DOM-1"]},{images:["img"]},{question:false}])
    assert.equal(canQuestion({text:prompt,autoSearch:true,...extra}),false);
});
test("问报道最早出处或提供链接可以直接走语义选择，保留旧工具的保守限制",async()=>{
  for(const text of ["请核查这段话的最早出处","请检查 https://example.org/story"]) {
    const {ask,actions}=fixture(()=>({intent:"lookup",queries:["纸鸢展 开展时间"]}));
    assert.equal((await ask(text)).question,true);
    assert.deepEqual(actions,["route","plan","search","answer"]);
    const legacy=fixture(null,{legacy:true});
    await legacy.ask(text);
    assert.deepEqual(legacy.actions,["catalog","skills","plan"]);
  }
});
test("限流、拒绝、取消和未知错误不重试或重新申请查证",async()=>{
  for(const code of ["MODEL_BUSY","MODEL_HTTP","MODEL_REFUSAL","MODEL_TIMEOUT","AbortError",undefined]) {
    const {ask,actions}=fixture(()=>{throw Object.assign(Error("raw-service-error"),{code})});
    const reply=await ask(prompt);
    assert.equal(reply.kind,"error");
    assert.deepEqual(actions,["route"]);
  }
});
test("格式缺失与明确禁网不会获得外查权限，旧工具仍按原流程",async()=>{
  for (const route of [()=>({intent:"lookup",queries:[]}),()=>({intent:"unknown"}),()=>{throw Object.assign(Error(),{code:"MODEL_FORMAT"})}]) {
    const {ask,actions,calls}=fixture(route);
    const reply=await ask(prompt);
    assert.deepEqual(actions,["route","plan"]);
    assert.equal(calls[1].plan.web,false);
    assert.deepEqual(calls[1].plan.chatRoute,{intent:"answer"});
    assert.equal(reply.searchUsed,false);
  }
  const offline=fixture(()=>({intent:"lookup",queries:["不能搜"]}));
  await offline.ask("不要联网，解释一下这段话");
  assert.deepEqual(offline.actions,["plan"]);
  await offline.ask("不要联网，"+prompt);
  assert.deepEqual(offline.actions,["plan"]);
  assert.equal(offline.calls[0].plan.web,false);
  const old=fixture(null,{legacy:true});
  await old.ask(prompt);
  assert.deepEqual(old.actions,["catalog","skills","plan"]);
});
test("整套调查引擎被替换时，不会在自定义入口之前连接真实模型",async t=>{
  const fetch=t.mock.method(globalThis,"fetch",async()=>{throw Error("network unavailable")});
  const api=service({db:database(),env:{DEEPSEEK_API_KEY:"fixture"},knowledge:{corpus:{cards:[]}},
    load:async()=>({catalog:[],images:[],warnings:[]}),skills:async()=>[],
    investigate:async()=>({text:"替身答复",kind:"reply"})});
  const send=event=>api.dispatch("owner",event);
  const submitted=await send({action:"submit",requestId:"no-implicit-model",model:"deepseek",searchWeb:"auto",text:prompt});
  const result=await send({action:"execute",threadId:submitted.thread.id});
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(result.messages.at(-1).text,"替身答复");
});
