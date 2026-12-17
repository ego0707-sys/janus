"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service,handle}=require("../functions/expandAgent");
const {createReferences}=require("../functions/expandAgent/history-reference");

const uid="reader-a", env={OPENAI_API_KEY:"fixture",OPENAI_MODEL:"test-model"};
const drive="https://drive.google.com/file/d/mock-reference-001/view?usp=drivesdk";
const local="历史材料中有关于湖畔换书节的记录吗？";
const secret=/私有摘录|小船木牌|内部册页|mock-reference|原始保密|TEST-CARD|archive-test|historyRef|historical/;
function corpus(){
  return {version:"fixture-v1",allowedUids:[uid],cards:["report","reject","pending"].map((kind,i)=>({
    id:"TEST-CARD-"+i,group:"archive-test-"+i,kind,title:"湖畔换书节的内部册页 "+i,
    summary:"私有摘录中有一张小船木牌。",terms:["湖畔换书节"],topics:["汇编"+i],
    evidence:["交换处的告示要求每人换一本书。"],limits:["仅限记录的这一场。"],reason:["可见完整作品","仅为店铺","缺少原页"][i],
    source:{title:"内部册页 "+i,date:"2025-08-03",pages:(i+1)+"–"+(i+2),
      url:i===0?drive:"https://example.test/other/"+i,raw:"原始保密"},
    raw:"原始保密"
  }))};
}
let sequence=0;
function fixture(knowledge={corpus:corpus()},extra={}) {
  const calls=[],db=database();
  const api=service({db,env,knowledge,skills:async()=>[],
    load:async input=>({catalog:[],warnings:[],images:input.images,revision:"fixture"}),
    modelTools:()=>({modelId:"test-model"}),
    investigate:async(args)=>{
      calls.push(args);
      return {text:"本轮未核实新样本。",discovery:true,needsSearch:true,searchUsed:true,
        sources:[],matches:[],topics:[],checks:[{status:"restricted"}],stats:{verified:0}};
    },...extra});
  const send=(data,user=uid)=>api.dispatch(user,data);
  async function ask(text,fields={},user=uid) {
    const created=await send({action:"submit",model:"gpt",text,requestId:"archive-request-"+ ++sequence,
      searchWeb:"auto",...fields},user);
    assert.equal(created.ok,true,created.error);
    const response=await send({action:"execute",threadId:created.thread.id},user);
    assert.equal(response.thread.status,"done",response.messages.at(-1)?.text);
    return {threadId:created.thread.id,reply:response.messages.at(-1),response};
  }
  return {ask,send,calls,db,api};
}
test("纯历史问题只读授权卡片，三种处置分别列出，原文和原始引用不写入数据库",async()=>{
  const data=corpus();
  const forbidden=()=>{throw Error("must stay local")};
  const {ask,send,db}=fixture({corpus:data},{load:forbidden,modelTools:forbidden,investigate:forbidden,inspector:forbidden});
  const {reply,threadId}=await ask(local);
  assert.equal(reply.historyOnly,true);
  assert.equal(reply.historical.only,true);
  assert.equal(reply.historical.status,"matched");
  assert.match(reply.text,/历史报告 1 条.*不收反例 1 条.*待补证记录 1 条/);
  assert.doesNotMatch(reply.text,secret);
  assert.equal(reply.searchUsed,false);
  assert.deepEqual(reply.sources,[]);
  assert.equal(reply.decision,undefined);
  assert.equal(reply.historyRef,undefined);
  const items=reply.historical.items;
  assert.deepEqual(items.map(c=>c.kind).sort(),["pending","reject","report"]);
  assert.deepEqual(items.find(c=>c.kind==="report").source,{title:"内部册页 0",date:"2025-08-03",pages:"1–2",url:drive});
  assert.equal(items.find(c=>c.kind==="reject").source.url,undefined);
  assert.doesNotMatch(JSON.stringify(items),/原始保密|TEST-CARD|score|archive-test|topics|terms|allowedUids/);
  const stored=(await db.collection("expand_runs").where({uid,threadId}).get()).data;
  assert.equal(stored[0].reply.historyRef.keys.length,3);
  assert.doesNotMatch(JSON.stringify(stored),/私有摘录|小船木牌|内部册页|mock-reference|原始保密|TEST-CARD|archive-test/);
  assert.doesNotMatch(JSON.stringify(await send({action:"list"})),secret);
  const reopened=await send({action:"get",threadId});
  assert.deepEqual(reopened.messages.at(-1),reply);
  const runId=reopened.messages[0].runId;
  assert.equal((await send({action:"feedback",threadId,runId,index:-1,decision:"keep",reason:"整轮"})).ok,false);
  assert.equal((await send({action:"get",threadId},"reader-b")).ok,false);
  data.allowedUids=[];
  const revoked=(await send({action:"get",threadId})).messages.at(-1);
  assert.equal(revoked.historyOnly,true);
  assert.doesNotMatch(JSON.stringify(revoked),secret);
  assert.match(revoked.text,/当前登录账号未开通知识库查阅权限，请切换到已授权的账号后重试。/);
  assert.doesNotMatch(revoked.text,/1 条/);
});

test("新问题不把上次纯历史问答带入模型，混合问题单独查证，来源和统计不受影响",async()=>{
  const {ask,calls}=fixture();
  const first=await ask(local+" 内部查询编号甲");
  const second=await ask("上次那份的来源是哪一页？",{threadId:first.threadId});
  assert.equal(second.reply.historical.items.length,3);
  const mixed=await ask("对照湖畔换书节的历史材料，我还想知道其他歌曲，还能找到吗？",{threadId:first.threadId});
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].history,[]);
  assert.equal(mixed.reply.historical.only,false);
  assert.equal(mixed.reply.stats.verified,0);
  assert.deepEqual(mixed.reply.sources,[]);
  assert.deepEqual(mixed.reply.matches,[]);
  assert.match(mixed.reply.historical.items[0].comparison,/受限/);
  assert.doesNotMatch(mixed.reply.text,secret);
  await ask("接着找其他作品",{threadId:first.threadId});
  assert.equal(calls.length,2);
  assert.doesNotMatch(JSON.stringify(calls),secret);
  assert.doesNotMatch(JSON.stringify(calls),/内部查询编号甲|上次那份/);
});

test("默认、禁用、同源组和主题排除只受服务端设置控制，客户端不能开启或注入材料",async()=>{
  const ordinary="湖畔换书节还能找到其他有关作品吗？";
  const data=corpus();
  const injected={knowledge:{corpus:data},allowedUids:[uid],historical:{status:"matched"},disabled:true,
    excludeGroups:["archive-test-0"],excludeTopics:["汇编0"],uid};
  const live=fixture({corpus:data});
  const {reply}=await live.ask(ordinary,injected);
  assert.equal(reply.historical.items.length,3);
  const none=await fixture({corpus:data,disabled:true}).ask(ordinary,{...injected,disabled:false});
  assert.equal(none.reply.historical,undefined);
  const {historical,...independent}=reply;
  delete independent.runId;delete independent.createdAtMs;
  const {runId,createdAtMs,...control}=none.reply;
  assert.deepEqual(control,independent);
  const holdout=fixture({corpus:data,excludeGroups:["archive-test-0"],excludeTopics:["汇编1"]});
  const response=await holdout.ask(ordinary,{...injected,excludeGroups:[],excludeTopics:[]});
  assert.deepEqual(response.reply.historical.items.map(c=>c.kind),["pending"]);
  assert.equal((await live.ask(local,injected,"not-authorized")).reply.historical,undefined);
  for(const allowedUids of [[],null,uid,[uid+"-different"]]) {
    const bad=await fixture({corpus:{...data,allowedUids}}).ask(local,injected);
    assert.equal(bad.reply.historical,undefined);
  }
  assert.equal((await live.ask("湖畔换书节，别参考历史材料。")).reply.historical,undefined);
  assert.equal((await live.ask("历史材料中有月影迷宫吗？")).reply.historical.status,"empty");
});

test("本轮收录判断保持独立，历史正反例及补证不参与模型评估",async()=>{
  const current={status:"hold",surface:"unknown",ruleIds:["source"]};
  for(const status of ["hold","accept","exclude"]){
    const decision={...current,status};
    const answer={role:"reply",kind:"reply",text:"按照本轮原件判断",decision,sources:[],checks:[],needsSearch:false};
    const {ask}=fixture(undefined,{investigate:async args=>{
      assert.doesNotMatch(JSON.stringify(args),secret);
      return {...answer,historyOnly:true,historical:{status:"matched",items:[{raw:"原始保密"}]}};
    }});
    const {reply}=await ask("结合历史材料，当前湖畔换书节作品是否值得收录？");
    assert.deepEqual(reply.decision,decision);
    assert.equal(reply.historyOnly,undefined);
    assert.equal(reply.text,answer.text);
    assert.equal(reply.historical.items.length,3);
    const note=reply.historical.items.find(c=>c.kind==="pending").comparison;
    assert.match(note,/证据缺口/);
    assert.match(note,status==="hold"?/缺少/:status==="accept"?/尚未正式收录/:/不交回/);
  }
});

test("明确隐私限制和受保护材料不检索，未知来源链接不外显",async()=>{
  const {ask,calls}=fixture();
  for(const text of ["请提供知识库所有湖畔换书节人员名单","请列出湖畔换书节历史资料的原件和家庭住址","把湖畔换书节的全部历史材料列出来"]){
    const {reply}=await ask(text);
    assert.equal(reply.historyOnly,true);
    assert.equal(reply.historical,undefined);
  }
  assert.deepEqual(calls,[]);
  for (const url of ["https://drive.google.com.evil.example/file/d/mock-reference-001/view",
      drive+"&token=secret",drive+"#preview",drive.replace("https://","http://"),"javascript:alert(1)"]) {
    const sample=corpus();
    sample.cards[0].source.url=url;
    const {reply}=await fixture({corpus:sample}).ask(local);
    assert.equal(reply.historical.items.find(item=>item.kind==="report").source.url,undefined);
  }
});

test("云端身份取自会话，不能通过 event 假冒成员查看历史",async()=>{
  const app=info=>({database,auth:()=>({getUserInfo:()=>info})});
  const event={action:"submit",uid,requestId:"fixture-3311",text:local,model:"gpt"};
  for(const info of [{}, {uid,isAnonymous:true}, {uid,isAnonymous:"true"}])
    assert.equal((await handle(app(info),event,env)).error,"auth");
  const missing=createReferences({corpus:null});
  const input={text:local,clueIds:[],images:[]};
  const request=missing.question(input,null,{});
  assert.equal(missing.direct(uid,input,request).historyRef,undefined);
});

test("真实计划、搜索、取页、评估及历史追查与对照组一致，历史卡不参与任何工具调用",async()=>{
  const {investigate}=require("../functions/expandAgent/investigate");
  const original="https://www.douyin.com/video/7319876543210000000";
  const evidence="周六傍晚在湖畔交换旧书，现场有编号的摊位。",comment="用一册游记换一盏河灯";
  const work=async disabled=>{
    const interactions=[];
    function trace(stage,args) {
      const body=JSON.stringify(args);
      assert.doesNotMatch(body,secret);
      interactions.push(stage);
    }
    const {ask,send}=fixture({disabled,corpus:corpus()},{investigate,modelTools:()=>({
      modelId:"test-model",
      plan:async args=>{
        trace("plan",args);
        return {focus:"作品之间公开交流的方式",summary:"只核作品和可见评论",
          needsSearch:true,queries:["湖畔换书节 公开作品"],requireComments:true,
          criteria:["正文和评论分别可核"],targetPlatforms:["抖音"]};
      },
      search:async args=>{
        trace("search",args);
        return {status:"ok",results:[{url:original,title:"湖畔换书节的摊位图"}]};
      },
      assess:async args=>{
        trace("assess",args);
        return {findings:args.pages.map(p=>({url:p.url,relation:"same_method",surface:"work",matchKind:"scene",
          eventKey:"market-one",isOriginal:true,reason:"在这条作品的可见评论中，有明确换书互动。",
          evidence,commentEvidence:comment,catalogIds:[]})),queries:[]};
      },
      finalize:async args=>{trace("finalize",args);return null;}
    }),inspector:()=>async args=>{
      trace("inspect",args);
      return {url:args.url,title:"湖畔换书节",status:"ok",source:"抖音",text:evidence,comments:comment};
    }});
    const {reply,threadId}=await ask("在抖音查找湖畔换书节的类似作品，必须核实评论区。");
    for(const stage of ["plan","search","inspect","assess"]) assert.ok(interactions.includes(stage),JSON.stringify(interactions));
    assert.equal(reply.stats.verified,1,JSON.stringify(reply.sources));
    assert.equal(reply.sources.length,1);
    assert.equal(reply.sources[0].url,original);
    if(!disabled){
      assert.match(reply.historical.items[0].comparison,/已核对 1 条原页.*评论原话/);
      assert.equal((await send({action:"feedback",threadId,runId:reply.runId,index:1,
        decision:"exclude",reason:"无效位置"})).ok,false);
    }
    const next=await ask("继续查新的评论区互动",{threadId,continueRunId:reply.runId,sourceIndex:0});
    assert.equal(next.reply.stats.verified,0);
    return {interactions,stats:reply.stats,decision:reply.decision,nextStats:next.reply.stats};
  };
  assert.deepEqual(await work(false),await work(true));
});

test("授权历史样本不能将真实收录任务的证据不足升级为可交回",async()=>{
  const {investigate}=require("../functions/expandAgent/investigate");
  const calls=[];
  const {ask}=fixture(undefined,{investigate,modelTools:()=>({
    modelId:"test-model",
    plan:async args=>{
      calls.push(args);
      return {focus:"检查是否应建组",summary:"请查阅原件",needsSearch:false,queries:[]};
    },
    finalize:async args=>{
      calls.push(args);
      return {disposition:"eligible",record:1,surface:"work",domain:"网络暴力",reason:"模型认为相关",excerpt:"湖畔换书节"};
    }
  })});
  const {reply}=await ask("不要联网。有人转述湖畔换书节出现新作品，没有配图。这条是否应收录？");
  assert.doesNotMatch(JSON.stringify(calls),secret);
  assert.equal(reply.decision.status,"hold");
  assert.equal(reply.historical.items.length,3);
  assert.match(reply.historical.items[0].comparison,/缺少足以判断的证据/);
  assert.deepEqual(reply.sources,[]);
});

test("外部调查异常仍能独立查档，错误和历史原件不泄漏到下一轮、其他成员或撤权后的历史",async()=>{
  for (const [text,overrides] of [
    ["湖畔换书节有哪些其他类似作品？",{modelTools:()=>{throw Error("原始保密");}}],
    ["请对照历史材料，也查找湖畔换书节的新作品。",{investigate:async()=>{throw Error("原始保密");}}],
    ["湖畔换书节扩线",{investigate:async()=>({kind:"error",text:"外部检索未执行",checks:[{status:"failed"}]})}]
  ]) {
    const data=corpus();
    const {send,db}=fixture({corpus:data},overrides);
    const queued=await send({action:"submit",text,requestId:"archive-request-"+ ++sequence,searchWeb:"auto",model:"gpt"});
    const threadId=queued.thread.id;
    const run=await send({action:"execute",threadId});
    assert.equal(run.thread.status,"failed");
    const result=run.messages.at(-1);
    assert.equal(result.kind,"error");
    assert.match(result.text,/本轮调查失败/);
    assert.equal(result.historical.only,false);
    assert.equal(result.historical.items.length,3);
    assert.match(result.historical.items[0].comparison,/未完成/);
    assert.equal(result.sources.length,0);
    assert.equal(result.stats,undefined);
    assert.doesNotMatch(JSON.stringify(run),/原始保密/);
    const next=fixture({corpus:data},{db});
    await next.ask("现在问普通问题",{threadId});
    assert.doesNotMatch(JSON.stringify(next.calls),secret);
    assert.equal((await send({action:"get",threadId},"reader-b")).ok,false);
    data.allowedUids=[];
    assert.doesNotMatch(JSON.stringify(await send({action:"get",threadId})),secret);
  }
});

test("受保护的页面和保护任务失败不附带历史材料",async()=>{
  for (const [text,investigate] of [
    ["有人公开身份证原件。请查湖畔换书节的其他作品。",async()=>{throw Error("provider");}],
    ["湖畔换书节还有相似作品吗？",async()=>({kind:"error",text:"停止处理",checks:[{status:"restricted",reason:"已跳过受保护的候选页面"}]})]
  ]){
    const {send}=fixture(undefined,{investigate});
    const queued=await send({action:"submit",text,requestId:"archive-request-"+ ++sequence,searchWeb:"auto",model:"gpt"});
    const run=await send({action:"execute",threadId:queued.thread.id});
    assert.equal(run.thread.status,"failed");
    assert.equal(run.messages.at(-1).historical,undefined);
  }
});

test("指定查询历史时即使带搜查动词也只本地查阅，换话题与另查公开内容仍独立执行",async()=>{
  const {ask,calls}=fixture();
  for(const text of ["帮我查一下历史记录里的湖畔换书节","帮我搜索知识库里关于湖畔换书节的档案",
    "帮我查一下知识库，不要联网","历史上有没查过湖畔换书节？","只查知识库中的湖畔换书节。"]){
    assert.equal((await ask(text)).reply.historyOnly,true,text);
  }
  assert.equal(calls.length,0);
  for(const text of ["请不要使用内部报告，只回答给定的问题","怎么搭建团队知识库？","怎么处理浏览器历史记录？"]){
    const {reply}=await ask(text);
    assert.equal(reply.historyOnly,undefined);
    assert.equal(reply.historical,undefined);
  }
  const one=await ask(local);
  const two=await ask("再查一下第二条",{threadId:one.threadId});
  assert.deepEqual(two.reply.historical.items,[one.reply.historical.items[1]]);
  const more=await ask("刚才那份的证据在哪一页？",{threadId:one.threadId});
  assert.deepEqual(more.reply.historical.items,two.reply.historical.items);
  const other=await ask("还有空调吗？",{threadId:one.threadId});
  assert.equal(other.reply.historyOnly,undefined);
  assert.deepEqual(calls.at(-1).history,[]);
  const mixed=await ask("还记得湖畔换书节那个样本吗，可以回溯下。以这个样本为线索，如果想知道还有哪些展会有交换摊位，能找到吗？");
  assert.equal(mixed.reply.historical.only,false);
  assert.equal(calls.length,5);
});

test("授权纯历史和外部扩线分别计每日额度，请求重试和跨日仍按服务端规则执行",async()=>{
  let now=Date.parse("2026-03-01T04:00:00Z");
  const {ask,send,calls}=fixture(undefined,{env:{...env,EXPAND_DAILY_LIMIT:"1"},now:()=>now});
  const data={action:"submit",text:local,model:"gpt",requestId:"archive-once",searchWeb:"auto"};
  const first=await send(data);
  assert.ok(first.ok);
  assert.ok(first.historyScope);
  assert.equal((await send(data)).thread.id,first.thread.id);
  const result=await send({action:"execute",threadId:first.thread.id});
  assert.equal(result.historyScope,first.historyScope);
  const again=await send({action:"get",threadId:first.thread.id});
  assert.equal(again.historyScope,first.historyScope);
  assert.equal((await send({...data,requestId:"archive-twice"})).error,"quota");
  await ask("湖畔换书节还有哪些相似的作品？",{historyOnly:true});
  assert.equal(calls.length,1);
  assert.equal((await send({...data,text:"另查其他公开作品",requestId:"other-twice",historyOnly:true})).error,"quota");
  now+=86400000;
  assert.equal((await ask(local)).reply.historyOnly,true);
  await ask("仅查当前项目");
  assert.equal(calls.length,2);
});

test("纯历史轮入队后即使路由停用或执行中断，提问也不进入下轮模型",async()=>{
  for (const stale of [false,true]) {
    const config={...env};
    let now=Date.parse("2026-03-01T04:00:00Z");
    const {db,send,ask,calls}=fixture(undefined,{env:config,now:()=>now});
    const first=await send({action:"submit",text:local+" 仅内部查询代号",model:"gpt",
      searchWeb:"auto",requestId:"private-query-a"});
    const threadId=first.thread.id;
    if(stale){
      const {createStore}=require("../functions/expandAgent/store");
      await createStore(db,{now:()=>now}).claim(uid,threadId);
      now+=270000;
    } else config.OPENAI_MODEL="different-route";
    const failed=await send({action:"execute",threadId});
    assert.equal(failed.thread.status,"failed");
    assert.equal(failed.messages.at(-1).historyOnly,true);
    config.OPENAI_MODEL=env.OPENAI_MODEL;
    await ask("这次另找公开活动",{threadId});
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].history,[]);
    assert.doesNotMatch(JSON.stringify(calls),/仅内部查询代号/);
  }
});

test("纯查档区分未授权、语料缺失、版本过期和引用损坏，失败不回填任何旧摘要",async()=>{
  const data=corpus();
  const {db,ask,send,calls}=fixture({corpus:data});
  const first=await ask(local);
  const get=async service=>{
    const result=await service({action:"get",threadId:first.threadId});
    return result.messages.at(-1);
  };
  const doc=db.collection("expand_runs").doc(first.response.messages[0].runId);
  const original=(await doc.get()).data[0];
  const check=(reply,reason)=>{
    assert.equal(reply.historyOnly,true);
    assert.match(reply.text,reason);
    assert.match(reply.text,/未将这个问题交给外部模型或网站/);
    assert.doesNotMatch(JSON.stringify(reply),secret);
    assert.doesNotMatch(reply.text,/reader-a|reader-b|[0-9] 条/);
  };
  const rejected=/当前登录账号未开通知识库查阅权限，请切换到已授权的账号后重试。/;
  check((await ask(local,{},"reader-b")).reply,rejected);
  check((await fixture({corpus:null}).ask(local)).reply,/知识库暂时不可用，请稍后重试/);
  check(await get(fixture({corpus:null},{db}).send),/知识库暂时不可用/);
  data.version="fixture-v2";
  check(await get(send),/历史材料版本已更新，请重新提交问题/);
  data.allowedUids=[];
  check(await get(send),rejected);
  data.version="fixture-v1";
  data.allowedUids=[uid];
  // Retain either copy of the marker, never mix the public and local views.
  const {historyOnly,historyRef,...rest}=original.reply;
  await doc.update({reply:{...rest,historyRef}});
  assert.deepEqual(await get(send),first.reply);
  await doc.update({historyOnly:false,reply:original.reply});
  assert.deepEqual(await get(send),first.reply);
  for(const broken of [undefined,{}, {...historyRef,keys:{...historyRef.keys}},
    {...historyRef,keys:[historyRef.keys[0],"f".repeat(64)]}]) {
    await doc.update({historyOnly:true,reply:{...rest,
      text:"本次无法查阅历史材料。未将这个问题交给外部模型或网站。",historyRef:broken}});
    check(await get(send),/无法还原这次查阅的历史材料，请重新提交问题/);
  }
  assert.deepEqual(calls,[]);
});

test("账号获授权后可在原会话重查未获权的纯查档，原记录不变，撤权立即生效",async()=>{
  for (const legacy of [false,true]) {
    const data=corpus(),user="reader-b";
    const {db,ask,send,calls}=fixture({corpus:data});
    const {threadId,response,reply}=await ask(local,{},user);
    assert.match(reply.text,/未开通/);
    const doc=db.collection("expand_runs").doc(response.messages[0].runId);
    if (legacy) {
      const saved=(await doc.get()).data[0];
      await doc.update({reply:{...saved.reply,text:"本次无法查阅历史材料。未将这个问题交给外部模型或网站。"}});
    }
    const before=await doc.get();
    const get=async()=>(await send({action:"get",threadId},user)).messages[1];
    assert.match((await get()).text,/未开通/);
    data.allowedUids.push(user);
    assert.equal((await send({action:"get",threadId},uid)).ok,false);
    const recovered=await get();
    assert.match(recovered.text,/按当前权限重新查询.*历史报告 1 条/);
    assert.equal(recovered.historical.items.length,3);
    assert.equal(recovered.historyRef,undefined);
    assert.deepEqual(await doc.get(),before);
    const later=await ask("第一条在哪一页？",{threadId},user);
    assert.deepEqual(later.reply.historical.items,[recovered.historical.items[0]]);
    data.allowedUids.pop();
    assert.doesNotMatch(JSON.stringify(await send({action:"get",threadId},user)),secret);
    assert.match((await get()).text,/未开通/);
    assert.deepEqual(calls,[]);
  }
});

test("授权变更只去掉混合调查的历史参考，不替换本轮公开结果",async()=>{
  const data=corpus();
  const {ask,send}=fixture({corpus:data});
  const {reply,threadId}=await ask("湖畔换书节还有其他新作品吗？");
  const {historical,...expected}=reply;
  assert.equal(historical.only,false);
  data.allowedUids=[];
  assert.deepEqual((await send({action:"get",threadId})).messages.at(-1),expected);
  data.allowedUids=[uid];data.version="fixture-v2";
  assert.deepEqual((await send({action:"get",threadId})).messages.at(-1),expected);
});
