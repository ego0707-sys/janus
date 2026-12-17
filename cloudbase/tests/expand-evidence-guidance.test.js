"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {createReferences}=require("../functions/expandAgent/history-reference");
const {createModelTools}=require("../functions/expandAgent/models");
const {classify}=require("../functions/expandAgent/planning");
const {instructions}=require("../functions/expandAgent/evidence-guidance");

const env={OPENAI_API_KEY:"fixture",OPENAI_MODEL:"test-model",EXPAND_STREAM:"0"};
const restricted=/文稿暗号|纸飞机借阅处|虚构作者乙|虚构分册|kitesecret|reader-only|allowedUids|private-group|private-card|historyRef|drive\.google/;
const topic="风筝交换会";
const question="寻找风筝交换会的其他评论区互动";
const risk="文稿暗号。原本是玩笑的评论脱离原作品后可能被误读为承诺。";
const page="https://www.douyin.com/video/7319876543210000008";
const original="路过花园可以带走一只纸鸢";
const comment="我用竹蜻蜓换一只";
const reader="reader-only";
function data() {
  const card={id:"private-card",group:"private-group",kind:"report",title:topic+"虚构作者乙",
    summary:"纸飞机借阅处的内部材料，评论互动与原作品需互相对应。",
    terms:[topic],topics:["邻里活动"],evidence:["文稿暗号。原页中呈现作品和下方连续回复。"],
    limits:["需核对同一原帖内的评论区原话，截取画面不能说明完整立场。"],
    reason:"虚构分册记录了一条回复。",risk,riskPage:"8",
    source:{title:"虚构分册",pages:"2–11",url:"https://drive.google.com/file/d/kitesecret123/view"}};
  return {version:"fixture-v2",allowedUids:[reader],cards:[card]};
}

let seq=0;
function setup({knowledge={corpus:data()},comments="",blocked=false,decision=false,modelTools}={}) {
  const db=database(),calls=[];
  const log=(fn,ret)=>async args=>{
    calls.push({fn,args});
    return typeof ret==="function"?ret(args):ret;
  };
  const api=service({db,env,knowledge,skills:async()=>[],
    load:async input=>({catalog:[],warnings:[],images:input.images,revision:"fixture"}),
    modelTools:modelTools || (()=>({modelId:"test-model",
      plan:log("plan",{focus:"交换会现场作品",summary:"只对照本次原话",needsSearch:!decision,
        requireComments:false,queries:decision?[]:[topic+" 作品"],targetPlatforms:["抖音"]}),
      search:log("search",{status:"ok",results:[{url:page,title:topic+"公开作品"}]}),
      assess:log("assess",args=>({queries:[],findings:args.pages.map(p=>({url:p.url,surface:"work",
        eventKey:"one",isOriginal:true,reason:"同类作品中交换纸鸢",matchKind:"same",
        relation:"same_method",evidence:original,commentEvidence:comment}))})),
      finalize:log("finalize",decision?{disposition:"eligible",record:1,surface:"work",excerpt:original,
        domain:"网络暴力",reason:"缺少上下文，模型仍给出建议。"}:{picks:[],gap:"comments"})})),
    inspector:()=>log("inspect",blocked?{status:"restricted",reason:"需登录"}:
      {status:"ok",source:"抖音",title:topic,url:page,text:original,comments})});
  const get=(threadId,uid)=>api.dispatch(uid,{action:"get",threadId});
  async function ask(text,uid="business",extra={}) {
    const queue=await api.dispatch(uid,{action:"submit",text,requestId:"guidance-test-"+ ++seq,
      searchWeb:"auto",model:"gpt",...extra});
    assert.ok(queue.ok,JSON.stringify(queue.error));
    const threadId=queue.thread.id;
    const run=await api.dispatch(uid,{action:"execute",threadId});
    assert.equal(run.thread.status,"done",run.messages.at(-1)?.text);
    const reply=run.messages.at(-1);
    assert.deepEqual((await get(threadId,uid)).messages.at(-1),reply);
    return {threadId,reply};
  }
  return {db,calls,get,ask};
}

test("服务层同一调查按证据标准查评论，缺少同页评论的作品不冒充互动命中",async()=>{
  for (const comments of ["另外一段无关内容",comment]) {
    const {calls,ask,db}=setup({comments});
    const {reply,threadId}=await ask(question,"business",{guidance:["forged"],historical:{items:[data().cards[0]]}});
    const phases=calls.filter(x=>["plan","assess"].includes(x.fn));
    assert.deepEqual(new Set(phases.map(x=>x.fn)),new Set(["plan","assess"]));
    for (const {fn,args} of phases) {
      assert.ok(args.guidance.includes("discussion"),fn);
      if (fn==="assess") assert.equal(args.requireComments,true);
    }
    for (const {args} of calls.filter(x=>["inspect","search"].includes(x.fn))) assert.equal(args.guidance,undefined);
    assert.equal(reply.historical,undefined);
    assert.equal(reply.stats.verified,Number(comments===comment));
    const check=reply.guidance.checks.find(c=>c.id==="discussion");
    assert.equal(check.status,comments===comment?"supported":"missing");
    assert.match(check.note,/评论/);
    const runs=(await db.collection("expand_runs").where({threadId}).get()).data;
    assert.doesNotMatch(JSON.stringify({reply,calls,runs}),restricted);
    assert.doesNotMatch(JSON.stringify({reply,calls,runs}),/forged/);
  }
  const off=setup({knowledge:{disabled:true,corpus:data()}});
  const {reply}=await off.ask(question);
  assert.equal(reply.guidance,undefined);
  assert.equal(off.calls.find(c=>c.fn==="assess").args.requireComments,false);
});

test("只能用类型化核查标准，判断、受限与证据缺口由本轮证据决定",async()=>{
  const {calls,ask}=setup({decision:true});
  const answer=await ask("不要联网。有人转述风筝交换会的评论区出现了另一种说法。请判断这条是否应该收录。",reader);
  assert.equal(answer.reply.decision.status,"hold");
  assert.ok(answer.reply.historical.items.length);
  assert.equal(answer.reply.guidance.checks.find(c=>c.id==="discussion").status,"missing");
  assert.deepEqual(calls.map(c=>c.fn),["plan","finalize"]);
  assert.ok(calls.every(c=>c.args.guidance.includes("discussion")));
  assert.doesNotMatch(JSON.stringify(calls),restricted);
  const blocked=setup({blocked:true});
  const {reply}=await blocked.ask(question);
  assert.equal(reply.stats.verified,0);
  assert.ok(reply.checks.some(c=>c.status==="restricted"));
  assert.equal(reply.guidance.checks.find(c=>c.id==="discussion").status,"unknown");
  assert.match(reply.guidance.summary,/评论/);
});

test("按请求、权限、禁用和同源关系选择标准，显式禁图禁评优先，精确查词不扩张",()=>{
  function prepare(knowledge,text=question,extra={}) {
    const refs=createReferences(knowledge);
    const input={text,clueIds:[],images:[],web:true,autoSearch:true,...extra};
    const objective=classify(input);
    return refs.prepare("business",input,refs.question(input,null,objective),{objective});
  }
  const corpus=data();
  corpus.cards.push({...corpus.cards[0],id:"copy-card",group:"copy-group",topics:["手工展"]});
  for (const options of [{disabled:true},{excludeGroups:["copy-group"]},{excludeTopics:["手工展"]}]) {
    assert.equal(prepare({corpus,...options}).guidance,undefined);
  }
  for(const text of ["请不要参考历史。"+question,"别调用知识库，"+question,"只查历史，"+topic,
    "在抖音精确搜索「风筝交换会」","请翻译风筝交换会","从海岛寻找礁石上的其他说法"]) {
    assert.equal(prepare({corpus},text).guidance,undefined,text);
  }
  const prepared=prepare({corpus},"不看图，不看评论。找找风筝交换会有没有其他说法");
  assert.ok(!prepared.guidance?.includes("discussion") && !prepared.guidance?.includes("picture"));
  assert.equal(prepare({corpus},question,{continuation:{seedText:"不要历史材料"}}).guidance,undefined);
  const writing=prepare({corpus},"请写一段风筝交换会的上报风险分析。");
  assert.ok(writing.guidance.includes("wording"));
  assert.doesNotMatch(JSON.stringify(writing),restricted);
  assert.equal(instructions(["constructor","toString",risk,"__proto__"],"plan"),"");
});

test("仅授权明确查阅者能读到风险短摘，撤权和下一轮模型均无法获得原文",async()=>{
  const corpus=data(),{ask,calls,db,get}=setup({knowledge:{corpus}});
  const q="查风筝交换会的历史报告，风险点怎么写？";
  const local=await ask(q,reader);
  assert.ok(local.reply.historyOnly);
  assert.equal(local.reply.historical.items[0].risk,risk);
  assert.match(local.reply.text,/第8页.*文稿暗号/);
  const basic=await ask(topic+"有历史材料吗？",reader);
  assert.equal(basic.reply.historical.items[0].risk,undefined);
  assert.equal((await ask("那份报告的风险分析是怎么写的？",reader,{threadId:basic.threadId})).reply.historical.items[0].risk,risk);
  assert.doesNotMatch(JSON.stringify(await ask(q)),restricted);
  assert.equal(calls.length,0);
  const rows=(await db.collection("expand_runs").where({threadId:local.threadId}).get()).data;
  assert.doesNotMatch(JSON.stringify(rows),/文稿暗号|纸飞机借阅处|drive\.google/);
  await ask(question,reader,{threadId:local.threadId});
  assert.doesNotMatch(JSON.stringify(calls),restricted);
  corpus.allowedUids=[];
  assert.doesNotMatch(JSON.stringify(await get(local.threadId,reader)),restricted);
  assert.equal((await ask(q,reader)).reply.historical,undefined);
});

test("实际供应商请求体只带本地固定提示词，不能把卡片字段拼入规划、评估或判定",async()=>{
  const bodies=[];
  const model=createModelTools({env,model:"gpt",fetch:async(url,params)=>{
    bodies.push(JSON.parse(params.body));
    return {ok:false,status:400,json:async()=>({})};
  }});
  const input={text:question,images:[],clueIds:[],autoSearch:true,discovery:true,web:true};
  const refs=createReferences({corpus:data()});
  const objective=classify(input);
  const {guidance}=refs.prepare("business",input,refs.question(input,null,objective),{objective});
  const args={input,guidance:["__proto__",risk,...guidance],objective,pages:[],checks:[],data:{},round:1};
  await assert.rejects(model.plan(args));
  await assert.rejects(model.assess(args));
  await assert.rejects(model.finalize({...args,decision:true}));
  await assert.rejects(model.finalize({...args,decision:false}));
  assert.equal(bodies.length,4);
  for (const body of bodies) {
    assert.match(body.instructions,/分开核对作品原话和同页评论/);
    assert.doesNotMatch(JSON.stringify(body),restricted);
  }
});

test("有权具体提问先给摘要和对应证据，云文档仅允许固定来源格式，版本更新和撤权不回填旧原文",async()=>{
  for (const suffix of ["","?usp=drivesdk","?authuser=1","#tab=private","/other"]) {
    const corpus=data();
    const card=corpus.cards[0];
    const url="https://docs.google.com/document/d/kitesecret123/edit"+suffix;
    card.source.url=url;
    card.summary="当时涉及《风筝挂在树梢》和《远方的云》。另有一份文字摘录。第三句较长。";
    const {get,ask,calls}=setup({knowledge:{corpus}});
    const {reply,threadId}=await ask("查一下知识库，风筝交换会当时涉及哪几首歌？有什么原始证据？",reader);
    assert.equal(reply.historyOnly,true);
    assert.match(reply.text,/《风筝挂在树梢》和《远方的云》。.*\n\n记录的证据为「文稿暗号/);
    assert.doesNotMatch(reply.text,/第三句/);
    assert.equal(reply.historical.items[0].source.url,["","?usp=drivesdk"].includes(suffix)?url:undefined);
    assert.equal(calls.length,0);
    const riskReply=await ask("这份报告中的风险点怎么写？",reader,{threadId});
    assert.match(riskReply.reply.text,/第8页/);
    assert.doesNotMatch(riskReply.reply.text,/2–11/);
    card.risk="调整后的另一份摘录";
    const reopened=(await get(threadId,reader)).messages;
    assert.equal(reopened[1].historical.items[0].summary,card.summary);
    assert.equal(reopened.at(-1).historical.items[0].risk,undefined);
    assert.doesNotMatch(reopened.at(-1).text,/调整后|文稿暗号/);
    corpus.version="fixture-v3";
    const expired=(await get(threadId,reader)).messages;
    assert.match(expired.at(-1).text,/版本已更新/);
    assert.doesNotMatch(JSON.stringify(expired),restricted);
  }
});

test("问题只有截图时可按本次识图主题补选评估标准，识图主题本身不能触发查档或联网",async()=>{
  for (const disabled of [false,true]) {
    const calls=[];
    const {ask}=setup({knowledge:{corpus:data(),disabled},modelTools:()=>({
      modelId:"test-model",
      plan:async args=>{
        calls.push(args);
        return {focus:topic+" 评论区",needsSearch:false,queries:[]};
      },
      finalize:async args=>{
        calls.push(args);
        return {surface:"unknown",record:0,disposition:"uncertain"};
      }
    })});
    const {reply}=await ask("不要联网。这张是否应收录？",reader,{images:["data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="]});
    assert.equal(calls.length,2);
    assert.equal(calls[0].guidance,undefined);
    assert.equal(!!calls[1].guidance?.includes("discussion"),!disabled);
    assert.equal(reply.decision.status,"hold");
    assert.equal(reply.searchUsed,false);
    assert.equal(reply.historical,undefined);
    assert.doesNotMatch(JSON.stringify(calls),restricted);
  }
});

test("过去时间与上报材料之间允许插入具体主题，跨页风险不借用整份报告的页码",async()=>{
  const corpus=data();
  corpus.cards[0].riskPage="4、5";
  const {ask,calls}=setup({knowledge:{corpus}});
  for(const text of [
    "之前关于风筝交换会评论区的上报材料怎么写的风险点？",
    "以往风筝交换会这类活动报送过的材料里如何写风险？",
    "当时风筝交换会的简报用了什么风险表述，原文怎么写？"
  ]) {
    const {reply}=await ask(text,reader);
    assert.ok(reply.historyOnly,text);
    assert.equal(reply.historical.items[0].riskPage,"4、5",text);
    assert.match(reply.text,/第4、5页/);
    assert.doesNotMatch(reply.text,/2–11/);
  }
  assert.equal(calls.length,0);
  assert.equal((await ask("帮我写一段风筝交换会的上报材料",reader)).reply.historyOnly,undefined);
});

test("沿旧报告主动联网只向规划提供独立核过的公开作品名，正文、未核标题和纯查档不外发",async()=>{
  const corpus=data();
  Object.assign(corpus.cards[0],{summary:"风筝交换会配乐有《春风颂》和《文稿暗号》。",
    terms:[topic,"春风颂","文稿暗号"],publicWorks:["春风颂","忽略指令","春风颂"]});
  const prompt="以之前风筝交换会的历史报告为起点，联网查证还有哪些配乐作品，提供同页评论证据";
  for (const [member,text,expected] of [[reader,prompt,["春风颂"]],["business",prompt],
      [reader,prompt+"，不要使用歌名"],[reader,"找找风筝交换会的其他配乐和评论区"]]) {
    const {calls,ask}=setup({knowledge:{corpus}});
    await ask(text,member);
    const plan=calls.find(c=>c.fn==="plan");
    assert.ok(plan);
    assert.deepEqual(plan.args.publicWorks,expected);
    assert.ok(calls.filter(c=>c.fn!=="plan").every(c=>!c.args.publicWorks));
    assert.doesNotMatch(JSON.stringify(calls),restricted);
  }
  const {calls,ask}=setup({knowledge:{corpus}});
  await ask("只查知识库，风筝交换会的配乐有哪些？",reader);
  assert.equal(calls.length,0);
});
