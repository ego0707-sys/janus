"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {canRouteConversation}=require("../functions/expandAgent/planning");
const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const url="https://example.org/news/river-fair", title="河畔书展将于五月开幕";
const report="据《河湾日报》报道，河畔书展将于五月开幕。";
const question="这则消息的原始出处是哪家媒体？";
function sessions(route) {
  const db=database(),calls=[];
  let threadId,n=0;
  const worker=()=>service({
    db,env:{DEEPSEEK_API_KEY:"fixture"},knowledge:{corpus:{version:"test",cards:[]}},
    load:async input=>{calls.push(["catalog"]);return {catalog:[],images:input.images,warnings:[]};},
    skills:async()=>{calls.push(["skills"]);return [];},
    modelTools:()=>({
      routeConversation:async args=>{calls.push(["route",args]);return route(args);},
      plan:async({input})=>{
        calls.push(["plan",input]);
        return {summary:"已经按要求处理。",needsSearch:input.chatRoute?.intent==="lookup",
          readLinks:input.chatRoute?.readLinks,queries:input.chatRoute?.queries || [],
          focus:"核对所问内容",matches:[],directions:[]};
      },
      search:async({query})=>{calls.push(["search",query]);return {status:"ok",results:[{url,title}]};},
      imageSearch:async()=>{calls.push(["imageSearch"]);throw Error()},
      answerQuestion:async({pages,input})=>{
        calls.push(["answer",input,pages]);
        return {text:report,refs:[1]};
      }
    }),
    inspector:()=>async input=>{
      calls.push(["inspect",input.url]);
      return {status:"ok",url:input.url,title,text:report};
    }
  });
  const send=event=>worker().dispatch("user",event);
  return {calls,send,ask:async (text,extra={})=>{
    calls.length=0;
    const sub=await send({action:"submit",threadId,model:"deepseek",searchWeb:"auto",text,
      requestId:"test-media-"+(++n),...extra});
    assert.ok(sub.ok,sub.error);
    threadId=sub.thread.id;
    const result=await send({action:"execute",threadId});
    const history=await send({action:"get",threadId});
    assert.deepEqual(history.messages,result.messages);
    assert.doesNotMatch(JSON.stringify(history.messages),/base64|chatRoute|searchableImageIndexes/);
    return history.messages.at(-1);
  }};
}

test("有无截图均可查证报道出处，图片不进入搜索或新会话，重开保留引用",async()=>{
  for (const images of [[],[image]]) {
    const {ask,calls}=sessions(()=>({intent:"lookup",queries:["河畔书展 报道"]}));
    const reply=await ask(question,{images,...(images.length?{searchUploadedImages:true}:{})});
    assert.deepEqual(calls.map(c=>c[0]),["route","plan","search","inspect","answer"]);
    assert.deepEqual(calls[0][1].input.images,images);
    assert.deepEqual(calls[1][1].images,images);
    assert.deepEqual(calls[1][1].searchableImageIndexes,[]);
    assert.equal(calls[2][1],"河畔书展 报道");
    assert.deepEqual(calls[4][1].images,images);
    assert.equal(reply.question,true);
    assert.equal(reply.discovery,false);
    assert.equal(reply.text,report);
    assert.deepEqual(reply.citations,[{url,title,kind:"page"}]);
    assert.equal(reply.stats,undefined);
    assert.equal(reply.experience,undefined);
    await ask("是在哪天报道的？");
    assert.doesNotMatch(JSON.stringify(calls[0][1].history),/base64|chatRoute/);
    assert.deepEqual(calls[0][1].input.images,[]);
  }
});

test("可仅阅读用户给出的原链接，不采纳服务商提议的其他地址",async()=>{
  const {calls,ask}=sessions(()=>({intent:"lookup",readLinks:true,urls:["https://example.org/forged"]}));
  const reply=await ask("根据这个报道核实主办方 "+url);
  assert.deepEqual(calls.map(c=>c[0]),["route","plan","inspect","answer"]);
  assert.deepEqual(calls[1][1].chatRoute,{intent:"lookup",queries:[],readLinks:true});
  assert.deepEqual(calls[2],["inspect",url]);
  assert.equal(reply.citations[0].url,url);
  assert.ok(reply.question);
  await ask("请解释这张图片",{images:[image],readLinks:true});
  assert.deepEqual(calls.map(c=>c[0]),["route","plan"]);
});

test("看图、翻译指令和单纯提到业务名词默认可对话，不为材料里的网址擅自发起访问",async()=>{
  for(const [text,images] of [["",[image]],["分析这个页面布局 "+url,[]],
    ["解释一下怎么找同款话术",[image]],["请翻译：“帮我找这个报道的出处”",[]],
    ["‘原帖’和‘转载’这两个词有什么区别？",[]],["说明截图里所谓同源的含义",[image]]]) {
    const {ask,calls}=sessions(()=>({intent:"answer",readLinks:true}));
    const reply=await ask(text,{images});
    assert.deepEqual(calls.map(c=>c[0]),["route","plan"],text);
    assert.ok(reply.question,text);
    assert.deepEqual(calls[1][1].chatRoute,{intent:"answer"});
    assert.deepEqual(calls[1][1].images,images);
  }
});

test("禁网仍可看图，禁图时路由和回答均看不到图片",async()=>{
  const {ask,calls}=sessions(()=>({intent:"answer"}));
  await ask("不要联网，只转述图片中的正文。"+url,{images:[image]});
  assert.deepEqual(calls.map(c=>c[0]),["plan"]);
  assert.deepEqual(calls[0][1].images,[image]);
  await ask("不要看图片，解释这个词的出处",{images:[image]});
  assert.deepEqual(calls.map(c=>c[0]),["route","plan"]);
  assert.deepEqual(calls[0][1].input.images,[]);
  assert.deepEqual(calls[1][1].images,[]);
});

test("相同媒体输入可以按实际目的转向业务，保留正式续查和访问约束",async()=>{
  const {ask,calls}=sessions(()=>({intent:"investigate"}));
  const reply=await ask("沿着这幅配图再往下找新的传播方式",{images:[image]});
  assert.deepEqual(calls.map(c=>c[0]),["route","catalog","skills","plan"]);
  assert.equal(calls[3][1].question,false);
  assert.deepEqual(calls[3][1].images,[image]);
  assert.equal(reply.discovery,true);
  assert.ok(!reply.question);
  for(const extra of [{clueIds:["DOM-1"]},{continuation:{}},{continueRunId:"run"},{stationReview:{}},
    {text:"这个样本是否应该收录？"},{text:"身份证号：00000000"},{autoSearch:false}]) {
    assert.equal(canRouteConversation({text:question,autoSearch:true,web:true,images:[image],...extra}),false,JSON.stringify(extra));
  }
});
