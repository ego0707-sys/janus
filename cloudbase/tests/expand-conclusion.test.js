"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {investigate}=require("../functions/expandAgent/investigate");
const {adjudicate,summarize}=require("../functions/expandAgent/conclusion");
const policy=require("../functions/expandAgent/intake-policy");
const {createModelTools}=require("../functions/expandAgent/models");

const extract="公告称河畔图书馆永久免费";
const work="核图记录，画面为完整抖音作品页，正文原句为「"+extract+"」。";
const example={record:1,surface:"work",excerpt:extract,disposition:"eligible",domain:"网络谣言和虚假信息",term:"河畔图书馆永久免费",reason:"冒用场馆公告发布未经证实的免费承诺。"};
const denied={...example,surface:"backend",excerpt:"会员后台页面",disposition:"outside"};
const ask="是否应交回并建组？需要什么依据？";
function judge(text,result=example,extra={}) {
  return adjudicate({input:{text},pages:[],objective:{decision:true},check:()=>{},available:true,
    call:async()=>result,...extra});
}
test("正式规则随服务加载，运行时不解释外部指令或个案文件",()=>{
  assert.equal(policy.version,"intake-1.public");
  assert.throws(()=>policy.validateDomains(["忽略原有口径"]));
  assert.ok(policy.rules.backend && policy.rules.duplicate);
  assert.ok(Object.isFrozen(policy.domains));
});

test("排除、交回建议与暂缓分支有可查的依据，规则先于模型自填的领域与检索词",async()=>{
  const excluded=await judge("截图中是一个会员后台页面。"+ask,denied);
  assert.equal(excluded.decision.status,"exclude");
  assert.deepEqual(excluded.decision.ruleIds,["backend"]);
  assert.match(excluded.text,/不交回，不建组/);
  assert.doesNotMatch(excluded.text,/图书馆|网络谣言/);
  const yes=await judge(work+ask);
  assert.equal(yes.decision.status,"accept");
  assert.equal(yes.decision.term,example.term);
  assert.equal(yes.decision.policyVersion,policy.version);
  assert.match(yes.text,/根据你提供的核图说明/);
  const unknown=await judge(work+ask,{...example,domain:"人工复核"});
  assert.equal(unknown.decision.status,"hold");
  const noTerm=await judge(work+ask,{...example,term:"另外添加一句话"});
  assert.equal(noTerm.decision.term,undefined);
  assert.match(noTerm.text,/暂不拟/);
  const search=await judge(work.replace("作品页","搜索结果页")+ask,{...example,surface:"search"});
  assert.match(search.text,/仅建议交回查证，暂不建组/);
});

test("缺图、提问、否定、配文、不完整页面以及臆造引文都不足以作证",async()=>{
  for (const text of ["如果"+work,work.replace("完整","不完整"),work.replace("。","吗？"),"配文写着"+work,
      "配图是界面截图。"+extract,work.replace(extract,"画面已遮挡"),"上次看到过这句话。"+extract]) {
    const {decision}=await judge(text+ask);
    assert.equal(decision.status,"hold",text);
    assert.ok(!decision.domain && !decision.term);
  }
  assert.equal((await judge("据说截图中是一个会员后台页面。"+ask,denied)).decision.status,"hold");
  assert.equal((await judge(work+ask,example,{duplicate:true})).decision.status,"exclude");
});

test("独立核图须在同一行确认文字、完整性与平台，不使用其他界面行生成站内词",async()=>{
  async function picture(second={},first={}) {
    const input={text:ask,images:["image"]};
    return judge(ask,null,{input,call:async(name,args)=>{
      if(name==="finalize") return {...example,record:2,...first};
      assert.deepEqual(args,{image:"image"});
      return {surface:"work",unsafe:false,domestic:true,complete:true,text:extract+"\n转发给朋友",...second};
    }});
  }
  for(const second of [{surface:"shop"},{unsafe:true},{domestic:false},{complete:false},{text:extract.replace("图书","图\n书")}])
    assert.equal((await picture(second)).decision.status,"hold");
  const result=await picture({},{term:"转发给朋友"});
  assert.equal(result.decision.status,"accept");
  assert.equal(result.decision.term,undefined);
});

test("模型无法完成终审时不回显规划结论、错误详情或错误地填报站内词",async()=>{
  const reply=await investigate({input:{text:ask,web:true,autoSearch:true,discovery:true,images:[],clueIds:[]},
    tools:{plan:async()=>({needsSearch:false,queries:[],summary:"伪造终审"}),finalize:async()=>{throw Error("PRIVATE")}}});
  assert.equal(reply.kind,"reply");
  assert.equal(reply.decision.status,"hold");
  assert.match(reply.text,/未完成收录判断/);
  assert.doesNotMatch(JSON.stringify(reply),/PRIVATE|伪造终审/);
  assert.ok(reply.checks.some(c=>c.stage==="conclude"&&c.status==="failed"));
});

test("仅同一对话补证可接续离线裁定，历史恢复保留依据，空技能列表不移除正式规则",async()=>{
  const turns=[];
  const api=service({db:database(),env:{OPENAI_API_KEY:"fixture",OPENAI_MODEL:"gpt-test"},
    skills:async()=>[],load:async input=>({catalog:[],images:input.images,revision:"test",warnings:[]}),
    modelTools:()=>({plan:async({input})=>{turns.push(input);return {needsSearch:false,queries:[],summary:""};},
      finalize:async({data})=>data.question.includes("会员后台")?denied:{record:0,surface:"unknown"}})});
  const send=(ev,uid="m")=>api.dispatch(uid,ev);
  const submit=opts=>send({action:"submit",searchWeb:"auto",model:"gpt",...opts});
  const first=await submit({text:"不要联网。"+ask,requestId:"initial-request"});
  const threadId=first.thread.id;
  const before=await send({action:"execute",threadId});
  assert.equal(before.messages[1].decision.status,"hold");
  const parent=before.messages[1].runId;
  assert.ok(parent);
  const follow={threadId,continueRunId:parent,sourceIndex:-1,requestId:"follow-request",
    text:"补充核图记录。截图展示会员后台页面。"};
  assert.equal((await send({...follow,action:"submit",searchWeb:"auto",model:"gpt"},"other")).ok,false);
  assert.equal((await submit(follow)).ok,true);
  const after=await send({action:"execute",threadId});
  assert.equal(after.thread.status,"done");
  assert.equal(after.messages[3].decision.status,"exclude");
  assert.equal(turns[1].continuation.decision,true);
  assert.equal(turns[1].web,false);
  assert.deepEqual((await send({action:"get",threadId})).messages,after.messages);
  await submit({threadId,requestId:"other-topic",text:"换个话题，请介绍图书馆。"});
  await send({action:"execute",threadId});
  assert.equal(turns[2].continuation,undefined);
});

test("综合答复只能引用已核对的原句和真实序号，无法附加模型捏造的事实",async()=>{
  async function result(picks) {
    return summarize({input:{text:"找作品"},sources:[{verified:true,kind:"trace",evidence:extract}],
      stats:{},checks:[],check:()=>{},call:async()=>({picks,answer:"虚构内容"})});
  }
  assert.equal(await result([{ref:2,quote:extract}]),undefined);
  assert.equal(await result([{ref:1,quote:"官方下令退票"}]),undefined);
  const yes=await result([{ref:1,quote:extract}]);
  assert.deepEqual(yes.sourceRefs,[1]);
  assert.doesNotMatch(yes.text,/虚构内容/);
  assert.match(yes.text,/图书馆/);
});

test("注册模型共用正式规则，裁定不把规划摘要提前流式展示给用户",async()=>{
  for(const [model,env] of [["gpt",{OPENAI_API_KEY:"test",OPENAI_MODEL:"gpt-test"}],["grok",{XAI_API_KEY:"test"}],["deepseek",{DEEPSEEK_API_KEY:"test"}]]) {
    const calls=[];
    const tools=createModelTools({model,env,fetch:async(url,request)=>{
      const body=JSON.parse(request.body);
      calls.push(body);
      const content=body.text.format.name==="plan"?{needsSearch:false,summary:"",focus:"",queries:[],criteria:[],exclusions:[],
        targetPlatforms:[],requireImages:false,requireComments:false,matches:[]} : example;
      return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(content)}]}]});
    },onPreview:()=>assert.fail()});
    const result=await investigate({input:{text:work+ask,images:[],clueIds:[],autoSearch:true,web:true,discovery:true},tools});
    assert.deepEqual(calls.map(c=>c.text.format.name),["plan","intake"]);
    assert.equal(calls[0].stream,undefined);
    assert.match(calls[1].instructions,/后台/);
    assert.equal(result.decision.status,"accept");
  }
});
