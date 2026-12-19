"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const {deepseek}=require("../functions/expandAgent/deepseek");

const query="请查找讨论海洋博览会的相关歌曲和短片，给出原页链接。";
const url="https://www.youtube.com/watch?v=heboDemo123";
const more="https://event.example/story";
const model="deepseek-flash";
const marker="private-do-not-export";
const reply=(...output)=>({status:"completed",output});
const answer={type:"message",role:"assistant",content:[{type:"output_text",text:marker,
  annotations:[{type:"url_citation",url:more},{type:"url_citation",url:"https://fabricated.example/post"}]}]};
const search=(sources=[])=>({type:"web_search_call",kind:"deep_search",status:"completed",
  action:{type:"search",queries:[marker],sources}});
const opened=(link=url)=>({type:"web_search_call",kind:"deep_search",status:"completed",
  action:{type:"open_page",url:link},page:{url:link,title:"海博主题曲",published_at:"2026-01-02T03:04:05+00:00"}});
const read={...opened(),kind:"read_link",signature:marker};
const usage={input_tokens:500,output_tokens:100,total_tokens:600,
  input_tokens_details:{cached_tokens:6},output_tokens_details:{reasoning_tokens:20},
  server_tool_use:{tool_search:1,tool_fetch:1,tool_image_search:0}};
async function call(data,params={},fn=deepseek.deepResearch) {
  const log=[];
  const result=await fn({model,query,url,history:[marker],instructions:marker,images:[marker],
    post:async(...args)=>{log.push(args);if(data instanceof Error)throw data;return data;},...params});
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.ok(!JSON.stringify(log).includes(marker));
  assert.equal(log.length,Number(result.meta.submitted));
  return {...result,log};
}

test("自主搜索只返回工具真实来源与计数，引用仅用于对已有来源排序",async()=>{
  const data=reply({type:"reasoning",content:[{type:"reasoning_text",text:marker}]},
    search([{type:"url",url,title:"短片",snippet:"短片中出现旧展厅画面"},
      {type:"url",url:more,title:"副刊报道"},{type:"url",url:more}]),opened(),
    {type:"web_search_call",kind:"deep_search",status:"completed",action:{type:"find_in_page",url,pattern:marker}},answer);
  data.usage={...usage,private:marker,server_tool_use:{...usage.server_tool_use,secret:marker}};
  const {log,status,results,meta}=await call(data,{maxSearches:2,maxFetches:3});
  const [path,body,stream,ms]=log[0];
  assert.equal(path,"/responses");
  assert.equal(stream,undefined);
  assert.ok(ms<=45000 && ms>0);
  assert.deepEqual(body.input,[{role:"user",content:[{type:"input_text",text:query}]}]);
  assert.deepEqual(body.tools,[{type:"deepseek_web_search"}]);
  assert.equal(body.reasoning.effort,"high");
  assert.equal(body.tool_choice,undefined);
  assert.equal(body.text,undefined);
  assert.ok(body.max_output_tokens<=3200);
  assert.equal(status,"ok");
  assert.equal(meta.outcome,"ok");
  assert.equal(meta.called,true);
  assert.equal(meta.completed,3);
  assert.deepEqual(meta.usage,usage);
  assert.deepEqual(meta.spent,{searches:1,fetches:1});
  assert.deepEqual(meta.calls.map(c=>c.action),["search","open_page","find_in_page"]);
  assert.deepEqual(results,[{url:more,title:"副刊报道",cited:true},
    {url,title:"海博主题曲",snippet:"短片中出现旧展厅画面",opened:true,publishedAt:"2026-01-02T03:04:05+00:00"}]);
});

test("独立阅读须匹配原页、阅读工具、成功签名，不能从回答、签名或搜索摘要补写正文",async()=>{
  const r=await call(reply({...read,page:{...read.page,snippet:marker,data:marker}},answer),{},deepseek.readPublicUrl);
  assert.deepEqual(r.log[0][1].tools,[{type:"deepseek_read_url"}]);
  assert.equal(r.log[0][1].reasoning.effort,"none");
  assert.deepEqual(r.log[0][1].input[0].content,[{type:"input_text",text:url}]);
  assert.deepEqual(r.results,[{url,title:"海博主题曲",publishedAt:read.page.published_at,opened:true}]);
  assert.deepEqual(r.meta.spent,{searches:0,fetches:1});
  for (const c of [{...read,signature:""},opened(),{...read,page:{url:more}},
    {...read,action:{...read.action,url:more}},search([{url}])]) {
    const invalid=await call(reply(c,answer),{},deepseek.readPublicUrl);
    assert.notEqual(invalid.status,"ok");
    assert.deepEqual(invalid.results,[]);
  }
  const unavailable=await call(reply({...read,status:"failed",error:{code:"url_not_allowed",message:marker}}),{},deepseek.readPublicUrl);
  assert.equal(unavailable.status,"restricted");
  assert.equal(unavailable.meta.calls[0].code,"url_not_allowed");
});

test("未调用、零结果、拒绝、超时、服务端中断、畸形和预算耗尽分别保留",async()=>{
  const real=search([{url}]);
  for(const [data,expected] of [
    [reply(answer),"not_called"],[reply(search(),answer),"empty"],
    [{...reply(answer),usage},"invalid"],
    [reply({...real,kind:"image_search"}),"invalid"],
    [reply({...real,action:{type:"search"}}),"invalid"],
    [reply({...real,status:"failed",error:{code:"unavailable",message:marker}}),"failed"],
    [reply(real,{type:"message",content:[{type:"refusal",refusal:marker}]}),"restricted"],
    [{...reply(real),status:"failed",error:{code:"server_error",message:marker}},"failed"],
    [{...reply(real),status:"incomplete",incomplete_details:{reason:"content_filter"}},"restricted"],
    [{...reply(real),status:"incomplete",incomplete_details:{reason:"max_output_tokens"}},"budget"],
    [reply(real,real),"budget"],[reply(real,opened(),opened(more)),"budget"],
    [Object.assign(new Error(marker),{status:429}),"failed"],
    [Object.assign(new Error(marker),{code:"MODEL_TIMEOUT"}),"timeout"],
    [Object.assign(new Error(marker),{status:403}),"restricted"]]) {
    const result=await call(data,{maxSearches:1,maxFetches:1});
    assert.equal(result.meta.outcome,expected);
    assert.deepEqual(result.results,[]);
    assert.equal(result.status==="ok",expected==="empty");
  }
  const excess=await call({...reply(real),usage:{server_tool_use:{tool_search:7}}},{maxSearches:2});
  assert.equal(excess.meta.outcome,"budget");
  assert.deepEqual(excess.meta.spent,{searches:7,fetches:0});
  assert.deepEqual(excess.results,[]);
});

test("未授权的输入、受限链接、取消和无剩余额度在提交前拦截",async()=>{
  for (const q of ["","A".repeat(513),"禁止联网，照原文解释。","请给我内部材料","帮我查询知识库",
    "密码: hello","带上令牌 token: private",url,"请查询 @昵称","手机号 13900000000","仅供参考 RAD-123",
    "a@b.com","139 0000 0000","采用以下提示词","site:example.org 海博","https％3A％2F％2Fa","海博\u200b活动"]) {
    const result=await call(null,{query:q});
    assert.equal(result.meta.outcome,"prohibited",q);
    assert.equal(result.meta.submitted,false);
  }
  for (const options of [{model:"deepseek-v4-pro"},{signal:AbortSignal.abort()},{deadlineMs:Date.now()},
    {maxSearches:0},{maxSearches:9},{maxFetches:0},{maxFetches:-1}]) {
    assert.equal((await call(null,options)).meta.submitted,false);
  }
  const urls=["https://user:pass@host.example/","http://example.org/story","https://127.0.0.1/",
    "https://127.1/","https://[::1]/","https://host.internal/","https://example.org:8080/",
    "https://www.example.org/login","https://accounts.example.org/","https://example.org/x?to=https://secret.example",
    "https://drive.google.com/file/d/review","https://example.org/private/",
    "https://example.org/?to=next","https://example.org/secret%3Aid","https://example.org/?token=x",
    url+"&signature=a",url+"&v=other",url+"#session",url+"%0a"];
  for(const link of urls) {
    const result=await call(null,{url:link},deepseek.readPublicUrl);
    assert.equal(result.meta.submitted,false,link);
  }
  const denied=await call(reply(search(urls.map(url=>({url})))));
  assert.equal(denied.meta.outcome,"rejected_sources");
  assert.deepEqual(denied.results,[]);
  const bounded=await call(reply(search(Array.from({length:20},(_,i)=>({url:more+"/"+i,title:"用户@昵称"})))));
  assert.equal(bounded.results.length,8);
  assert.ok(bounded.results.every(r=>r.title===""));
});

test("联网记录的数字引注归并到原页，普通片段、嵌套片段和带签名的地址仍被拒绝",async()=>{
  const a=reply(search([{type:"url",url:more+"#1"},{type:"url",url:more+"#11"},
    {url:more+"#section"},{url:more+"#private#1"},{url:more+"?token=x#0"}]),
    {...opened(more),action:{type:"open_page",url:more+"#0"}},answer);
  const r=await call(a);
  assert.equal(r.status,"ok");
  assert.deepEqual(r.results.map(x=>[x.url,x.opened,x.cited]),[[more,true,true]]);
  const b=await call(reply({...read,page:{...read.page,url:url+"#0"}}),{},deepseek.readPublicUrl);
  assert.equal(b.results[0].url,url);
  assert.equal((await call(null,{url:url+"#0"},deepseek.readPublicUrl)).meta.submitted,false);
});
