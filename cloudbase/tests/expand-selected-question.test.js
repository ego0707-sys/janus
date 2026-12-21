"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {createModelTools}=require("../functions/expandAgent/models");
const {readInput}=require("../functions/expandAgent/materials");
const {asksAboutEvent,classify}=require("../functions/expandAgent/planning");

const title="古城灯会因更换展品引发争议";
const text="查查具体有什么争议";
const revision="1234567890abcdef";
const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAN+kcWQAAAAASUVORK5CYII=";
const env={MOONSHOT_API_KEY:"fixture"};
const page={title:"古城回应展品调整",url:"https://press.example/news/38",text:"主办方称展品未按期送达，观众质疑临时换展。"};
const record={id:"DOM-7",title,summary:"只在完整规划时参考的摘要",postUrl:"https://press.example/seed"};
const submit={action:"submit",text,requestId:"selected-topic-1",clueIds:[record.id],model:"kimi",catalogRevision:revision,searchWeb:"auto"};
const done=value=>({ok:true,json:async()=>value});
const complete=value=>done({model:"kimi-k3.1-pro",choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify(value)}}]});

async function run({event={},material={},route="lookup",stale=false,interrupt=false,source=page}={}) {
  const calls=[],actions=[];
  const api=service({db:database(),env,knowledge:{corpus:{cards:[]}},
    load:async()=>{
      actions.push("catalog");
      if(stale) throw Object.assign(Error(),{code:"CATALOG_REVISION_MISMATCH"});
      return {catalog:[record,{id:"DOM-8",title:"无关目录条目"}],warnings:[],images:[image],imageRefs:[record.id],
        resolvedClueIds:[record.id],revision,...material};
    },
    skills:async()=>{actions.push("skills");return [];},
    inspector:()=>async({url})=>{actions.push("read");return {status:"ok",...source,url};},
    modelTools:opts=>createModelTools({...opts,fetch:async(url,o)=>{
      const body=JSON.parse(o.body),task=body.response_format?.json_schema?.name;
      if(url.endsWith("/tools/search")) {
        actions.push("search");
        return done({search_results:[{url:source.url,title:source.title,snippet:source.text}]});
      }
      calls.push(body);actions.push(task);
      if(task==="route_conversation")return complete({intent:route,readLinks:false,queries:route==="lookup"?["古城灯会 展品调整"]:[]});
      if(task==="answer_question"){
        if(interrupt) throw Error("private error body");
        return complete({text:"观众质疑主办方临时换展。",citations:[{ref:1,quote:"观众质疑临时换展"}]});
      }
      if(task==="plan")return complete({needsSearch:false,focus:"展品",queries:[],summary:"按所给材料答复。",criteria:[],
        exclusions:[],targetPlatforms:[],requireComments:false,requireImages:false,matches:[]});
      throw Error("unexpected request");
    }})});
  const ask=e=>api.dispatch("member",e);
  const job=await ask({...submit,...event});
  assert.equal(job.ok,true);
  const threadId=job.thread.id;
  const result=await ask({action:"execute",threadId});
  const restored=await ask({action:"get",threadId});
  assert.deepEqual(result.messages,restored.messages);
  return {actions,calls,reply:restored.messages.at(-1),original:restored.messages[0]};
}

test("选一条目录问事件，先验版本，按标题查事实，答复可看配图并恢复引用",async()=>{
  const {actions,calls,reply,original}=await run({event:{selectedTopic:"伪造话题",chatRoute:{intent:"answer"},question:false}});
  assert.deepEqual(actions,["catalog","route_conversation","search","read","answer_question"]);
  assert.equal(reply.kind,"reply");
  assert.equal(reply.question,true);
  assert.equal(reply.discovery,false);
  assert.equal(reply.citations[0].url,page.url);
  assert.equal(reply.catalogRevision,revision);
  assert.deepEqual(original.clueIds,[record.id]);
  assert.equal(JSON.parse(calls[0].messages[1].content).selectedTopic,title);
  const parts=calls[1].messages[1].content;
  assert.equal(JSON.parse(parts[0].text).selectedTopic,title);
  assert.equal(parts[1].image_url.url,image);
  assert.doesNotMatch(JSON.stringify(calls),/无关目录条目|完整规划时参考|伪造话题|press\.example\/seed|DOM-7/);
  assert.doesNotMatch(JSON.stringify(reply),/selectedTopic|chatRoute/);
});

test("只看所给材料保留目录正文且禁止搜索，跨版本不发送模型请求",async()=>{
  for (const text of ["只根据目录说说这个争议","仅依据所选材料解释这个争议","仅看已给线索，争议是什么","不联网，解释一下争议"]) {
    assert.equal(readInput({...submit,text}).web,false,text);
    const {actions,calls}=await run({event:{text}});
    assert.deepEqual(actions,["catalog","skills","plan"],text);
    assert.match(JSON.stringify(calls),/完整规划时参考/);
  }
  const mismatch=await run({stale:true});
  assert.equal(mismatch.reply.code,"catalog_changed");
  assert.deepEqual(mismatch.actions,["catalog"]);
});

test("明确追查、业务判断、用户配图、多个条目和调查反馈均保留专用路径",async()=>{
  for(const text of ["具体争议是什么，找找同类评论","查查争议里出现的原帖","查争议的传播链","为什么没命中？",
    "争议点是什么，帮我追源","为什么没有查到","查查具体有什么争议，其他平台有无扩散","有争议就应收录吗"]) {
    const v=readInput({...submit,text});
    assert.equal(asksAboutEvent(v,classify(v)),false,text);
  }
  for(const extra of [{images:[image]},{clueIds:["DOM-7","DOM-8"]},{continuation:{seedText:"上一题"}}]) {
    const v={...readInput(submit),...extra};
    assert.equal(asksAboutEvent(v,classify(v)),false);
  }
  const back=await run({route:"investigate"});
  assert.deepEqual(back.actions,["catalog","route_conversation","skills","plan"]);
  assert.doesNotMatch(JSON.stringify(back.calls[1]),/selectedTopic/);
});

test("不能把伪造标题、受限标题、陈旧目录交给问答分流",async()=>{
  for(const material of [{catalogSnapshotOnly:true},{catalog:[{...record,title:"灯会背景 https://press.example/x"}]},
    {catalog:[{...record,title:"灯会 联系方式 13912345678"}]}]){
    const {actions}=await run({event:{selectedTopic:title},material});
    assert.ok(!actions.includes("route_conversation"));
    assert.ok(!actions.includes("search"));
  }
});

test("整理中断仅保留标题和正文都匹配的原页，不重搜、不保存未完成的结论",async()=>{
  const material={catalog:[{...record,title:"灯会《青竹长廊》更换展品引发争议"}]};
  const story={...page,title:"青竹长廊的展品调整",text:"本周的青竹长廊展出安排有变。"};
  const {reply,actions}=await run({material,source:story,interrupt:true});
  assert.deepEqual(actions,["catalog","route_conversation","search","read","answer_question"]);
  assert.equal(reply.partial,true);
  assert.deepEqual(reply.citations,[{url:story.url,title:story.title,kind:"page"}]);
  assert.match(reply.text,/未完成/);
  assert.doesNotMatch(JSON.stringify(reply),/private error body/);
  assert.equal(reply.checks.at(-1).status,"failed");
  for (const patch of [{title:"其他活动"},{text:"不同活动"},{status:"failed"},{status:"restricted"}]) {
    const {reply:failed}=await run({material,source:{...story,...patch},interrupt:true});
    assert.equal(failed.kind,"error");
    assert.deepEqual(failed.citations,[]);
  }
});
