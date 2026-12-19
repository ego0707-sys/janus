"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createToolRouter}=require("../functions/expandAgent/tool-router");
const base={text:"找找这几种表达在公开作品中的使用",autoSearch:true,web:true,discovery:true,model:"deepseek"};
const choices=["search","deep_search","read_url"];
const live={submitted:true,called:true,completed:1,spent:{searches:2,fetches:1}};
const query="地方 戏曲 配乐",url="https://www.example.org/news/9";
const make=(patch={},input={})=>createToolRouter({tools:{deepResearch(){},readPublicUrl(){}},
  input:{...base,...input},plan:{needsSearch:true,toolChoices:choices},objective:{intent:"explore"},publicOnly:true,...patch});
test("工具按需选择，一轮内并发多个词仅占用一个深搜入口，不传历史、私库和截图",async()=>{
  const route=make(),sent=[];
  const call=async(name,args)=>{sent.push([name,args]);return {status:"ok",results:[{url}],meta:live}};
  await Promise.all([1,2,3].map(i=>route.search(call,{query:query+i,focus:"私有背景",history:[{}]})));
  assert.deepEqual(sent.find(c=>c[0]==="deepResearch"),["deepResearch",{query:query+1}]);
  assert.deepEqual(sent.map(c=>c[0]).sort(),["deepResearch","search","search"]);
  assert.equal(route.report().records[0].searches,2);
  assert.doesNotMatch(JSON.stringify(route.report()),/example|地方|私有/);
  for(const patch of [{plan:{needsSearch:true,toolChoices:["search"]}},{publicOnly:false},{deadlineMs:0},
    {objective:{intent:"exact"}},{objective:{intent:"explore",decision:true}},{tools:{}}]){
    const choice=make(patch);assert.equal(await choice.search(n=>n,{query}),"search");
  }
  for(const text of ["只在微博查其他表达","找其他同款，不要搜知乎","别查抖音，继续找同款","仅本地分析，不要联网"]){
    assert.equal(await make({},{text}).search(n=>n,{query}),"search");
  }
  assert.equal(await make().search(n=>n,{query:"site:example.org "+query}),"search");
});
test("未执行的工具不计作查无结果；未发送时可退回受控检索，服务端拒绝后不重复",async()=>{
  for(const [output,expected] of [[{status:"ok",meta:{called:false},results:[]},"failed"],
    [{status:"restricted",meta:{submitted:false}},"basic"],[{status:"restricted",meta:{submitted:true}},"restricted"]]){
    const router=make();
    const r=await router.search(async n=>n==="deepResearch"?output:{status:"basic"},{query});
    assert.equal(r.status,expected);assert.equal(router.report().records[0].called,false);
  }
});
test("阅读工具只核对已经读到的安全原页，不会绕过访问限制，也不能代替原文或补出评论",async()=>{
  const original={status:"ok",url,text:"民间乐队的第一场演出",comments:"",title:""};
  for(const patch of [{url:url+"?token=x"},{url:url+"?q=2"},{url:"https://user:pw@www.example.org/path"},
    {privacy:true},{status:"failed"},{status:"restricted"},{url:"http://127.0.0.1/a"},{commentStatus:"restricted"}]){
    const page={...original,...patch};
    const r=await make().inspect(async n=>{assert.equal(n,"inspect");return page},{url:page.url});
    assert.equal(r,page);
  }
  const router=make(),seen=[];
  const call=async n=>{seen.push(n);return n==="inspect"?original:{status:"ok",meta:live,
    results:[{url,title:"第一场演出",opened:true,comments:"禁止补入",text:"禁止替换"}]}};
  assert.deepEqual(await router.inspect(call,{url}),{...original,title:"第一场演出"});
  await router.inspect(call,{url});assert.deepEqual(seen,["inspect","readPublicUrl","inspect"]);
});

test("分别提供链接和识别网站并非禁止访问，明确禁令仍然优先",async()=>{
  for(const text of ["查找新的短片，分别提供作品链接和评论证据","请识别网站上的其他同款，附上链接"]){
    const router=make({},{text});
    assert.equal(await router.search(n=>n,{query}),"deepResearch");
    const page={status:"ok",url,text:"图片说明",title:""};
    const calls=[];
    await router.inspect(n=>{calls.push(n);return n==="inspect"?page:{status:"failed"}},{url});
    assert.deepEqual(calls,["inspect","readPublicUrl"]);
  }
  for(const text of ["想看其他同款，别访问网站","分别提供出处，但别打开链接","别去查境外平台"]){
    const router=make({},{text});
    assert.equal(await router.search(n=>n,{query}),"search");
    const calls=[];
    await router.inspect(n=>{calls.push(n);return {status:"ok",url,text:"文案"}},{url});
    assert.deepEqual(calls,["inspect"]);
  }
});
