"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {createModelTools}=require("../functions/expandAgent/models");
const {selectPageImage}=require("../functions/expandAgent/visual-evidence");
const env={DEEPSEEK_API_KEY:"fixture-test"};
const input={web:true,autoSearch:true,discovery:true,images:[],clueIds:[],
  text:"查找还有哪些配乐短视频有相同的评论区互动"};
const pages=[1,2,3].map(i=>({title:"纸鸢"+i,url:"https://post.example/work/"+i,text:"纸鸢飞过第"+i+"个展位",
  comments:"春风来了\n桥边起舞",commentQuotes:["春风来了","桥边起舞"],commentStatus:"visible",
  image:"data:image/png;base64,AAAAAAA"+i,imageHash:"test-"+i,imageUrl:"https://image.example/"+i+".png"}));
const params={input,pages,readImages:true,objective:{intent:"explore"},round:1};
const negative=p=>({url:p.url,title:p.title,relation:"unknown",isOriginal:false,originalUrl:"",
  eventKey:"",evidence:p.text,commentEvidence:"",imageMatch:false,reason:"待核查",catalogIds:[]});
function answer(data){
  return Response.json({status:"completed",output:[{type:"message",content:[
    {type:"output_text",text:typeof data==="string"?data:JSON.stringify(data)}]}]});
}
function fixture(handle,options={}) {
  const calls=[];
  const tools=createModelTools({model:"deepseek",env,...options,fetch:async(url,{body})=>{
    const payload=JSON.parse(body);
    const data=payload.input ? JSON.parse(payload.input[0].content[0].text) : payload;
    calls.push({url,payload,data});
    return handle(data,calls.length);
  }});
  return {tools,calls};
}

test("多页格式失败时只拆分一次，原图归属、检索额度和逐页引文在两组内独立核查",async()=>{
  const {tools,calls}=fixture(({pages},n)=>{
    if (n===1 || n===4) return answer("{");
    const page=pages[0];
    const valid={url:page.url,kind:"same",hypothesis:"核对展位",query:"纸鸢第"+n+"展位",evidence:page.text};
    return answer({findings:pages.map(p=>({...negative(p),matchKind:"unknown",surface:"work",imageText:"",
      sourceImageIndex:p.imageIndex})),leads:[valid,{...valid,url:"https://post.example/work/404"}],queries:["自由补词"]});
  });
  const result=await tools.assess({...params,checks:Array(7).fill({stage:"search",query:"旧词"})});
  assert.deepEqual(calls.map(x=>x.data.pages.length),[3,2,1]);
  assert.ok(calls.every(x=>x.url.endsWith("/responses")));
  assert.deepEqual(result.findings.map(f=>f.url),pages.map(p=>p.url));
  assert.equal(result.leads.length,1);
  assert.deepEqual(result.queries,[]);
  for (const [i,f] of result.findings.entries()) {
    assert.equal(selectPageImage(pages[i],f).imageHash,pages[i].imageHash);
    assert.equal(selectPageImage(pages[(i+1)%3],f).image,undefined);
  }
  await assert.rejects(tools.assess(params),/格式无效/);
  assert.equal(calls.length,4);
});

test("网络瞬断后只保留核实完成的小组，不将失败的页写成未命中或让它提供检索依据",async()=>{
  const {tools,calls}=fixture(({pages},n)=>{
    if(n===1)throw Error("temporary provider data");
    if(n===3)return new Response("denied",{status:403});
    return answer({findings:[...pages.map(negative),negative({url:"https://other.example",title:"无关",text:"题外"})],
      queries:["另一路"]});
  });
  const result=await tools.assess(params);
  assert.equal(calls.length,3);
  assert.deepEqual(result.findings.map(f=>f.url),pages.slice(0,2).map(p=>p.url));
  assert.deepEqual(result.queries,[]);
});

test("明确拒绝、限流、权限、停用联网、取消、时间不足和单页错误都不能触发拆分",async()=>{
  const refusal=()=>Response.json({status:"completed",output:[{type:"message",content:[{type:"refusal",refusal:"no"}]}]});
  const bad=()=>answer("{");
  for (const [fn,options,extra] of [
    [refusal], [()=>new Response(null,{status:429})],[()=>new Response(null,{status:401})],
    [bad,{deadlineMs:Date.now()+1000}], [bad,{}, {input:{...input,web:false}}], [bad,{}, {pages:pages.slice(0,1)}],
    [bad,{}, {objective:{decision:true}}]
  ]){
    const {tools,calls}=fixture(fn,options);
    await assert.rejects(tools.assess({...params,...extra}));
    assert.equal(calls.length,1);
  }
  const controller=new AbortController();
  const off=fixture(()=>{controller.abort();return bad()},{signal:controller.signal});
  await assert.rejects(off.tools.assess(params));
  assert.equal(off.calls.length,1);
});

test("明确的同页回复逐条提供，不向模型提供登录受限、非正文、用户禁止读取的评论",async()=>{
  const {tools,calls}=fixture(()=>answer({findings:[],queries:[]}));
  const sources=[{...pages[0],comments:"春风来了、桥边起舞、没有绑定的推荐语句"},
    {...pages[1],commentStatus:"restricted",commentReason:"身份相关提示"}];
  await tools.assess({...params,pages:sources});
  const batch=calls[0].data.pages;
  assert.equal(batch[0].comments,"春风来了\n桥边起舞");
  assert.equal(batch[1].comments,"");
  assert.equal(batch[1].commentStatus,"restricted");
  assert.doesNotMatch(JSON.stringify(batch),/推荐语句|身份相关提示/);
  await tools.assess({...params,input:{...input,text:"只看正文，不要查评论"},pages:sources});
  assert.ok(calls[1].data.pages.every(x=>x.comments==="" && !Object.hasOwn(x,"commentStatus")));
});

test("按已给查询中的名称和发布页选样，摘要不能成为证据，搜索接口不收调查背景",async()=>{
  const items=[
    {url:"https://book.example/review/1",title:"木兰桥的读书笔记"},
    {url:"https://blog.example/content/9911",title:"木兰桥"},
    {url:"https://www.douyin.com/video/7319876543210000008",title:"木兰桥 配乐短视频"}
  ];
  const {tools,calls}=fixture(()=>Response.json({results:items}));
  const query="木兰桥 视频";
  const result=await tools.search({query,focus:"内部测试用语，配乐与评论区的互动"});
  assert.deepEqual(result.results.map(s=>s.url),items.map(s=>s.url).reverse());
  assert.ok(result.results.every(x=>!x.verified && !x.evidence));
  assert.deepEqual(calls[0].data,{query,count:8,need_content:false});
  assert.deepEqual((await tools.search({query,focus:"找新书评"})).results.map(x=>x.url),items.map(x=>x.url));
});

test("一批中遗漏页面时只复查缺项，原判定和查找方向不能被复查覆盖",async()=>{
  const {tools,calls}=fixture(({pages:batch},n)=>answer(n===1?
    {findings:[negative(batch[0]),negative(batch[2])],queries:[]}:
    {findings:[{...negative(pages[0]),title:"试图跨批改判"},negative(batch[0])],queries:["不能放大后续调用"]}));
  const r=await tools.assess(params);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].data.pages.map(p=>p.url),[pages[1].url]);
  assert.equal(r.findings.length,3);
  assert.equal(r.findings.find(f=>f.url===pages[0].url).title,pages[0].title);
  assert.deepEqual(r.queries,[]);
});
