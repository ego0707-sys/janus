"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {createModelTools}=require("../functions/expandAgent/models");
const {publicLink,publicLinks}=require("../functions/expandAgent/conversation");

const pixel="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2QVAAAAAASUVORK5CYII=";
const env={DEEPSEEK_API_KEY:"fixture",OPENAI_API_KEY:"fixture",EXPAND_STREAM:"0"};
const page={kind:"page",title:"山港新馆开放",url:"https://press.example/item/830",
  text:"据《北山报》报道，山港新馆将于周末开放。",publishedAt:"2026-04-11T09:16:02+08:00"};
const input={text:"找下这个新闻的出处",images:[pixel],imageRefs:["未授权图片地址"],web:true,autoSearch:true,clueIds:[]};
const keyword="山港新馆 周末开放";
const history=[{role:"reply",investigation:{},text:"旧调查不能用于查证",images:[pixel]},
  {role:"member",text:"见 https://example.org/a?token=private-link"}];

function fixture(outputs,model="deepseek") {
  const requests=[];
  const tools=createModelTools({env,model,fetch:async(endpoint,options)=>{
    const body=JSON.parse(options.body);
    requests.push({body,endpoint});
    if (endpoint.endsWith("/tools/search")) return {ok:true,json:async()=>({results:[page]})};
    const task=body.text?.format?.name || "free";
    const result=outputs[task];
    if (!result) throw new Error("模型请求超出测试允许范围");
    return {ok:true,json:async()=>({status:"completed",output:[{type:"message",role:"assistant",
      content:[{type:"output_text",text:typeof result==="string"?result:JSON.stringify(result)}]}]})};
  }});
  return {tools,requests};
}
const data=body=>JSON.parse(body.input[0].content[0].text);
const currentImages=body=>body.input[0].content.slice(1).map(x=>x.image_url);

test("问新闻出处时原图只进入路由和写作，工具请求只含公开文字，图文对照引用可核原文",async()=>{
  const text="《北山报》报道了新馆开放。4 月 11 日这篇文章是转载，内容与图中标题一致，暂不能确认首发页面。";
  const {tools,requests}=fixture({
    route_conversation:{intent:"lookup",queries:[keyword,keyword,"@私密账号","https://other.example/"],readLinks:true},
    answer_question:{text,citations:[{ref:2,quote:"据《北山报》报道"},{ref:1,quote:"截图里的标题"}]}
  });
  const route=await tools.routeConversation({input,history});
  assert.deepEqual(route,{intent:"lookup",queries:[keyword]});
  const plan=await tools.plan({input:{...input,chatRoute:route,question:true},history});
  assert.equal(plan.question,true);
  assert.equal(plan.needsSearch,true);
  assert.equal(plan.readLinks,undefined);
  await tools.search({query:plan.queries[0]});
  const result=await tools.answerQuestion({input,history,pages:[{...page,status:"restricted"},page]});
  assert.deepEqual(result,{text,refs:[2]});
  assert.equal(requests.length,3);
  const [first,search,last]=requests.map(r=>r.body);
  assert.equal(first.text.format.name,"route_conversation");
  assert.equal(first.text.format.schema.properties.readLinks.type,"boolean");
  assert.match(first.instructions,/新闻.*出处/);
  assert.match(last.instructions,/首发/);
  for(const body of [first,last]){
    assert.equal(body.tools,undefined);
    assert.deepEqual(currentImages(body),[pixel]);
    assert.doesNotMatch(JSON.stringify(body),/未授权图片地址|旧调查不能用于查证|private-link|press\.example\/item/);
  }
  assert.deepEqual(search,{query:keyword,count:8,need_content:false});
  assert.deepEqual(data(last).evidence,[{kind:"page",ref:2,publisher:"press.example",
    title:page.title,text:page.text,publishedAt:page.publishedAt}]);
});

test("一条链接足以发起阅读，只有本轮用户提供的公开链接可用，模型看不到原始路径或分享凭据",async()=>{
  const text="这篇报道讲什么？"+page.url+"，参考 https://example.org/news?token=never-send";
  const user={...input,text,images:[]};
  const {tools,requests}=fixture({route_conversation:{intent:"lookup",queries:[],readLinks:true},
    answer_question:{text:"报道了新馆开放安排。",citations:[{ref:1,quote:"山港新馆将于周末开放"}]}});
  const route=await tools.routeConversation({input:user,history});
  assert.deepEqual(route,{intent:"lookup",queries:[],readLinks:true});
  const plan=await tools.plan({input:{...user,chatRoute:route,question:true}});
  assert.equal(plan.readLinks,true);
  assert.equal(plan.needsSearch,true);
  assert.deepEqual(plan.queries,[]);
  const r=await tools.answerQuestion({input:user,pages:[{...page,supplied:true}]});
  assert.deepEqual(r.refs,[1]);
  assert.equal(data(requests[0].body).linkCount,1);
  assert.equal(data(requests[1].body).evidence[0].supplied,true);
  assert.doesNotMatch(JSON.stringify(requests),/never-send|private-link|\/item\/830/);
  for (const other of ["帮忙看看","https://example.org/login","https://example.org/?signature=hidden"]){
    const route=await tools.routeConversation({input:{...user,text:other},history:[{role:"member",text:page.url}]});
    assert.deepEqual(route,{intent:"answer"});
  }
});

test("链接按出现顺序去重和限量，拒绝敏感字段、私有地址与登录跳转",()=>{
  const a=page.url,b="https://press.example/item/2",c="https://press.example/item/3";
  const links=publicLinks("前文 "+a+"，"+b+"。("+a+") "+c+" https://example.org/4");
  assert.deepEqual(links.links,[a,b,c]);
  assert.equal((links.text.match(/本轮链接1/g)||[]).length,2);
  assert.doesNotMatch(links.text,/https?:|本轮链接4/);
  for (const raw of ["https://127.1/","http://user:pwd@site.example","https://example.org/%6Cogin",
    "https://example.org/x?next=https%3A%2F%2Fexample.org","https://drive.google.com/file/d/key",
    "https://example.org/a?%74oken=a","https://example.org/private/note","https://a.internal/",
    "https://example.org/?password=x", "file:///tmp/a"]) assert.equal(publicLink(raw),"",raw);
});

test("禁网和只读图片时可以看图回答，文字限定和旧图不能授权再次读取，兼容其他视觉模型",async()=>{
  for (const model of ["deepseek","gpt"]) for(const text of ["不要联网，请读出图中文字","只看文字，不看图片"]) {
    const answer="新馆开放";
    const {tools,requests}=fixture({free:answer,compose_reply:{text:answer}},model);
    const r=await tools.plan({input:{...input,text,question:true,chatRoute:{intent:"answer"},web:false},history});
    assert.equal(r.summary,answer);
    assert.equal(r.needsSearch,false);
    assert.equal(requests.length,1);
    assert.equal(requests[0].body.tools,undefined);
    assert.deepEqual(currentImages(requests[0].body),text.includes("只看文字")?[]:[pixel]);
  }
});

test("截图没有网页证据时允许说明可见信息和局限，不能采纳伪造外链和引用",async()=>{
  const text="图中标题是《山港新馆开放》，未能核实首发媒体。";
  const {tools,requests}=fixture({answer_question:{text,citations:[{ref:1,quote:"山港新馆"}]}});
  const result=await tools.answerQuestion({input,pages:[],checks:[{status:"restricted",query:"不应传给写作模型"}]});
  assert.deepEqual(result,{text,refs:[]});
  assert.equal(data(requests[0].body).unavailable,"restricted");
  assert.deepEqual(currentImages(requests[0].body),[pixel]);
  assert.doesNotMatch(JSON.stringify(requests),/不应传给写作模型/);
  for (const claim of ["图中标题来自 https://madeup.example/","首发为《其他报》"]) {
    const fake=fixture({answer_question:{text:claim,citations:[]}});
    const r=await fake.tools.answerQuestion({input,pages:[]});
    assert.notEqual(r.text,claim);
    assert.deepEqual(r.refs,[]);
  }
});

test("禁网、私密词和无效查询不能因上传图片获得公开查询权限",async()=>{
  const queries=["凭证","验证码 1234","＠账号", "联系 139 1234 5555","cookie: hidden","内部材料 abc","https://private.example"];
  const {tools}=fixture({route_conversation:{intent:"lookup",queries,readLinks:true}});
  assert.deepEqual(await tools.routeConversation({input}),{intent:"answer"});
  const offline=fixture({route_conversation:{intent:"lookup",queries:[keyword],readLinks:true}});
  const blocked={...input,text:"不要联网，"+page.url};
  assert.deepEqual(await offline.tools.routeConversation({input:blocked}),{intent:"answer"});
});
