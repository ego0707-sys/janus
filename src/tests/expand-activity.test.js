"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {page,tick}=require("./expand-page");
test("只在调查中展示真实操作，不透出查询词、草稿、模型推理或历史执行记录",async()=>{
  let done=false;
  const t={id:"one",title:"同款",model:"deepseek",status:"running",progress:"正在深度检索公开资料…",
    activity:["plan","<img onerror=1>","search","research"]};
  const p=page(data=>{
    if(data.action==="capabilities")return {ok:true,version:"expand-v1",models:["deepseek"],web:true,searchMode:"auto"};
    if(data.action==="expand_list")return {ok:true,messages:[]};
    if(data.action==="list")return {ok:true,threads:[t]};
    return {ok:true,thread:done?{...t,status:"done"}:{...t,preview:"模型草稿及内部推理"},messages:[
      {role:"member",text:"找一找",model:"deepseek"},...(done?[{role:"reply",kind:"reply",text:"已完成"}]:[])]};
  });
  await p.mount();p.act("open","v1-one");await tick();
  assert.match(p.transcript(),/理解问题和线索.*查找公开来源.*正在深度检索公开资料/s);
  assert.doesNotMatch(p.transcript(),/onerror|模型草稿及内部推理/);
  done=true;await p.poll();assert.match(p.transcript(),/已完成/);assert.doesNotMatch(p.transcript(),/ex-activity|深度检索公开资料/);
});
