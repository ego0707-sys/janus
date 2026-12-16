"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {resolveProvider} = require("../functions/expandAgent/providers");

const {adapter,model} = resolveProvider("grok",{XAI_API_KEY:"mock-only"});
const query = "春季花展";
const url = "https://x.com/example/status/1200000000000000001";
const call = (name="x_keyword_search") => ({type:"custom_tool_call",call_id:"xs_mock",name,status:"completed"});
const cited = (...urls) => ({type:"message",role:"assistant",content:[{type:"output_text",
  text:"https://x.com/example/status/99",annotations:urls.map(url=>({type:"url_citation",url}))}]});
const completed = (...output) => ({status:"completed",output});
const details = usage => ({usage:{server_side_tool_usage_details:usage}});
const search = (data,options={}) => adapter.xSearch({post:async()=>data,model,query,...options});

test("Grok 的讨论串和图像视频理解按需使用，图片、历史及登录材料不进入请求",async()=>{
  const calls = [];
  const post = async(path,body) => {
    calls.push({path,body});
    return completed(call("x_thread_fetch"),cited(url));
  };
  const args = {post,model,query,images:["private"],image:"private",cookies:"private",history:["private"],
    tokens:2000,useLowEffort:true};
  assert.equal((await adapter.xSearch(args)).status,"ok");
  assert.equal((await adapter.xSearch({...args,media:true,thread:true})).status,"ok");
  const noVision = resolveProvider("grok",{XAI_API_KEY:"mock-only",XAI_VISION:"0"});
  await noVision.adapter.xSearch({...args,media:true});
  assert.equal(calls.length,3);
  for (const {path,body} of calls) {
    assert.equal(path,"/responses");
    assert.equal(body.model,model);
    assert.equal(body.store,false);
    assert.equal(body.max_turns,2);
    assert.ok(body.max_output_tokens<=1600);
    assert.equal(body.input.length,1);
    assert.deepEqual(body.input[0].content,[{type:"input_text",text:JSON.stringify({query})}]);
    assert.doesNotMatch(JSON.stringify(body),/mock-only|private|web_search/);
  }
  assert.deepEqual(calls[0].body.tools,[{type:"x_search"}]);
  assert.deepEqual(calls[2].body.tools,calls[0].body.tools);
  assert.deepEqual(calls[1].body.tools,[{type:"x_search",enable_image_understanding:true,enable_video_understanding:true}]);
  assert.match(calls[1].body.instructions,/讨论串.*原帖和回复/);
  assert.match(calls[0].body.instructions,/不主动展开讨论串/);
});

test("X 检索只接受原生调用后的帖子引用，拒绝账号页、伪造域名及带凭据地址", async()=>{
  const message = cited(url+"?s=20",url+"#duplicate","https://twitter.com/other/status/1200000000000000001",
    "https://mobile.twitter.com/example/status/22/photo/1",
    "https://x.com/i/web/status/33","https://x.com/example","https://x.com/search?q=term",
    "https://x.com.fake.example/example/status/12","https://x.com@localhost/example/status/12",
    "https://t.co/a","https://x.com/example/status/12?api_key=private",
    "https://x.com:999/example/status/777","javascript:alert(1)");
  Object.assign(message.content[0].annotations[0],{title:"花展",snippet:"公开帖子",image_url:"https://other.example/x"});
  const result = await search(completed(call("x_semantic_search"),message));
  assert.deepEqual(result,{status:"ok",results:[
    {url,title:"花展",snippet:"公开帖子"},
    {url:"https://mobile.twitter.com/example/status/22/photo/1",title:"mobile.twitter.com"},
    {url:"https://x.com/i/web/status/33",title:"x.com"}
  ]});
});

test("通用工具用量、模型自行写出的链接或失败的 X 工具都不能计为搜索成功",async()=>{
  for (const data of [
    completed(cited(url)),completed(call(),cited()),completed(call("other"),cited(url)),
    completed({...call(),status:"failed",error:{message:"private"}},cited(url)),
    completed({type:"web_search_call",status:"completed"},cited(url)),
    {...completed(cited(url)),usage:{num_server_side_tools_used:1}},
    {...completed(cited(url)),...details({web_search_calls:1})},
    {...completed(call("x_user_search"),cited(url)),...details({x_search_calls:1,x_users_fetched:2})},
    {...completed(call(),cited(url)),...details({x_search_calls:1,x_posts_fetched:0})},
    {...completed(call(),cited(url)),status:"incomplete",incomplete_details:{reason:"max_output_tokens"}},
    {...completed(call(),cited(url)),error:{message:"private"}},null
  ]) {
    const result = await search(data);
    assert.equal(result.status,"failed");
    assert.deepEqual(result.results,[]);
    assert.doesNotMatch(result.reason,/private/);
  }
  assert.deepEqual(await search({...completed(call()),...details({x_search_calls:1,x_posts_fetched:0})}),
    {status:"ok",results:[]});
  assert.equal((await search({...completed(cited(url)),...details({x_search_calls:1,x_posts_fetched:4})})).status,"ok");
});

test("候选数最多八条，外部检索不发送敏感查询且不重试失败请求",async()=>{
  const links = Array.from({length:13},(_,i)=>url.slice(0,-2)+(i+10));
  const result = await search({...completed(call()),citations:links});
  assert.deepEqual(result.results.map(r=>r.url),links.slice(0,8));
  let attempts = 0;
  for (const term of ["","x".repeat(201),"test@example.com","token=private","https://example.test/a?key=private"]) {
    const r = await search(null,{query:term,post:async()=>{attempts++;}});
    assert.notEqual(r.status,"ok");
  }
  assert.equal(attempts,0);
  for (const [err,status] of [[{status:403},"restricted"],[{code:"MODEL_TIMEOUT"},"failed"],
    [{status:429},"failed"],[{},"failed"]]) {
    const r = await search(null,{post:async()=>{attempts++;throw {...err,message:"private"};}});
    assert.equal(r.status,status);
    assert.deepEqual(r.results,[]);
    assert.doesNotMatch(r.reason,/private/);
  }
  assert.equal(attempts,4);
  assert.equal((await search({status:"incomplete",incomplete_details:{reason:"content_filter"}})).status,"restricted");
});

test("DeepSeek 来源页与展示图均校验，不把图片地址、内网地址或签名参数当作来源",async()=>{
  const provider = resolveProvider("deepseek",{DEEPSEEK_API_KEY:"mock-only"});
  const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2QVAAAAAASUVORK5CYII=";
  const allowed = "https://public.example/page";
  const sources = [{url:allowed,image_url:"https://files.example/img?signature=private"},
    {url:"https://public.example/img",image_url:"https://public.example/img"},
    ...["data:text/plain,x","https://127.0.0.1/","http://[::1]/","http://0x7f000001/",
      "https://a.internal/z","https://u:private@public.example/","https://public.example/?cookie=private",
      "https://public.example:8080/","javascript:alert(1)"].map(url=>({url}))];
  const sent = [];
  const result = await provider.adapter.imageSearch({model:provider.model,image,query:"private",post:async(path,body)=>{
    sent.push({path,body});
    return completed({type:"web_search_call",kind:"image_search",status:"completed",action:{type:"search",sources}});
  }});
  assert.equal(sent.length,1);
  assert.doesNotMatch(JSON.stringify(sent),/private/);
  assert.deepEqual(result,{status:"ok",results:[{url:allowed,title:"public.example"}]});
});
