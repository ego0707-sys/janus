"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {page,tick}=require("./expand-page");
const a={id:"a".repeat(32),model:"gpt",status:"done",title:"第一项",updatedAtMs:202};
const b={...a,id:"b".repeat(32),title:"第二项",updatedAtMs:101};
const key=t=>"v1-"+t.id;
async function setup(respond,threads=[a,b],store=new Map()){
  const p=page(async event=>{
    const result=await respond?.(event);
    if(result) return result;
    switch(event.action){
      case "capabilities":return {ok:true,version:"expand-v1",models:["gpt"],web:true};
      case "expand_list":return {ok:true,messages:[]};
      case "list":return {ok:true,threads};
      case "get":return {ok:true,thread:threads.find(t=>t.id===event.threadId),messages:[{role:"reply",text:"原对话内容"}]};
    }
    throw Error(event.action);
  },"member-a",store);
  await p.mount();
  p.manage=(mode,k)=>{p.act("thread-menu",k);p.act("thread-"+mode,k);};
  p.confirm=async()=>{p.act("thread-confirm");await tick();};
  p.events=action=>p.calls.map(c=>c.data).filter(d=>d.action===action);
  return p;
}

test("deletion requires explicit confirmation, protects the selected version and preserves other drafts",async()=>{
  let finish;
  const p=await setup(e=>e.action==="deleteThread"?new Promise(r=>{finish=r;}):null);
  p.act("open",key(a));await tick();
  p.draft("正在写的内容");
  p.manage("delete",key(b));
  assert.equal(p.el("ex-manage-name").textContent,b.title);
  p.act("thread-dismiss");p.act("thread-confirm");
  assert.equal(p.events("deleteThread").length,0);
  p.manage("delete",key(b));
  p.act("thread-confirm");p.act("thread-confirm");p.act("thread-dismiss");
  assert.deepEqual(p.events("deleteThread"),[{action:"deleteThread",threadId:b.id,expectedTitle:b.title,expectedUpdatedAtMs:101}]);
  finish({ok:true,threadId:b.id,deleted:true});await tick();
  assert.doesNotMatch(p.history(),/第二项/);
  assert.match(p.transcript(),/原对话内容/);
  assert.equal(p.el("expand-input").value,"正在写的内容");
  p.manage("delete",key(a));
  assert.match(p.el("ex-manage-info").textContent,/草稿/);
  p.act("thread-confirm");finish({ok:true,threadId:a.id,pending:true});await tick();
  assert.equal(p.transcript(),"");
  assert.equal(p.el("expand-input").value,"");
  assert.match(p.el("ex-status").innerHTML,/清理/);
  assert.match(p.history(),/还没有历史对话/);
});

test("rename keeps order, escapes titles, respects composition, and searches the new name",async()=>{
  const p=await setup(e=>e.action==="renameThread"?{ok:true,thread:{...b,title:e.title}}:null);
  p.manage("rename",key(b));p.el("ex-rename").value="   ";await p.confirm();
  assert.ok(p.el("ex-manage").open);
  p.el("ex-rename").value="  新任务<img>  ";
  p.el("ex-rename").events.keydown({isComposing:true,key:"Enter"});
  assert.equal(p.events("renameThread").length,0);
  await p.confirm();
  assert.deepEqual(p.events("renameThread"),[{action:"renameThread",threadId:b.id,expectedTitle:b.title,title:"新任务<img>"}]);
  assert.match(p.history(),/第一项.*新任务&lt;img&gt;/s);
  p.el("ex-search").value="新任务";p.el("ex-search").events.input();
  assert.doesNotMatch(p.history(),/第一项|<img>/);
});

test("busy, conflicted and switched-account requests never remove a different conversation",async()=>{
  const p=await setup(e=>e.action==="deleteThread"?{ok:false,error:"conflict"}:null,[a,{...b,status:"running"}]);
  p.manage("delete",key(b));await p.confirm();
  assert.equal(p.events("deleteThread").length,0);
  p.manage("delete",key(a));await p.confirm();
  assert.match(p.el("ex-manage-error").textContent,/更新/);
  assert.match(p.history(),/第一项/);
  p.ui.setUser("new");
  assert.equal(p.el("ex-manage").open,false);
  assert.equal(p.el("ex-manage-name").textContent,"");
  assert.equal(p.events("deleteThread").length,1);
});

test("old group boundaries and drafts follow message ids after removing only the earlier pair",async()=>{
  const messages=["甲提问","甲回复","乙提问","乙回复"].map((body,i)=>({body,id:"m"+i,role:i%2?"reply":"member"}));
  const store=new Map([["janus.expand.breaks.v1.member-a.old",JSON.stringify([{start:0,at:1},{start:2,at:2}])]]);
  const api=e=>{
    if(["expand_list","expand_get"].includes(e.action))return {ok:true,thread:{id:"old",updatedAtMs:900},messages:[...messages]};
    if(e.action==="legacyDelete"){messages.splice(0,2);return {ok:true,deleted:2};}
  };
  const p=await setup(api,[],store);
  p.act("open","legacy-2");await tick();p.draft("乙的草稿");
  p.manage("delete","legacy-0");await p.confirm();
  assert.deepEqual(p.events("legacyDelete"),[{action:"legacyDelete",threadId:"old",updatedAtMs:900,
    allMessageIds:["m0","m1","m2","m3"],groupStarts:["m0","m2"],messageIds:["m0","m1"]}]);
  assert.equal(p.el("expand-input").value,"乙的草稿");
  assert.doesNotMatch(p.history(),/甲提问/);
  assert.match(p.transcript(),/乙回复/);
  const reopened=await setup(api,[],store);
  assert.match(reopened.history(),/乙提问/);
  assert.doesNotMatch(JSON.stringify([...store]),/甲|乙/);
});

test("text export reads all pages and includes source status without fetching images or exposing identifiers",async()=>{
  const p=await setup(e=>e.action==="get"?{ok:true,thread:a,before:e.before?0:2,messages:e.before?
    [{role:"member",text:"首轮问题",hasImage:true,runId:"private-id",clueIds:["RAD-075"],catalogRevision:"a".repeat(16)}]:
    [{role:"reply",text:"最新结果",checks:[{status:"restricted",query:"示例页"}],
      investigation:{intent:"explore",goal:"找类似",plan:[{target:"work",hypothesis:"同系列中找作品"}],
        hops:[{via:"page",relation:"series",fromUrl:"https://example.test/1",url:"https://example.test/2",status:"restricted",reason:"需要登录"}],
        steps:[{action:"inspect",reason:"核实正文",observation:{readable:1,comments:0}},{action:"pivot",reason:"改变方向"}]},
      sources:[{kind:"pending",url:"https://example.test/work",title:"待核对原页"}]}]}:null);
  let file,clicked=false;
  p.ctx.META={revision:"b".repeat(16)};
  p.ctx.Blob=Blob;p.ctx.URL=class extends URL {static createObjectURL(v){file=v;return "blob:test";}};
  p.ctx.document.createElement=()=>({click(){clicked=true;}});
  p.manage("export",key(a));await tick();
  assert.equal(clicked,true);
  assert.match(await file.text(),/历史编号.*RAD-075.*首轮问题.*最新结果.*待复核.*example.test\/work.*访问受限/s);
  assert.doesNotMatch(await file.text(),/小红书颜值打分/);
  assert.match(await file.text(),/调查目标.*计划方向.*相关作品.*同系列中找作品.*核对.*可读 1 页.*读到评论 0 页.*转向.*改变方向/s);
  assert.match(await file.text(),/作品追查.*同系列.*example.test\/1.*example.test\/2.*访问受限.*需要登录/s);
  assert.doesNotMatch(await file.text(),/private-id/);
  assert.deepEqual(p.events("get").map(e=>e.before),[undefined,2]);
  assert.equal(p.events("attachments").length,0);
});

test("导出普通查证答复时保留正文与可核对的引用，忽略业务过程和无效链接",async()=>{
  const p=await setup(e=>e.action==="get"?{ok:true,thread:a,messages:[
    {role:"member",text:"展览开放到几点？"},
    {role:"reply",question:true,synthesized:true,discovery:false,text:"下午五点闭馆。",
      citations:[{title:"馆方公告",url:"https://museum.test/open"},{url:"javascript:alert(1)"}],
      checks:[{stage:"search",query:"过程信息",status:"hit"}],sources:[],body:"旧版文本"}
  ]}:null);
  let file;
  p.ctx.Blob=Blob;p.ctx.URL=class extends URL {static createObjectURL(v){file=v;return "blob:test";}};
  p.ctx.document.createElement=()=>({click(){}});
  p.manage("export",key(a));await tick();
  const saved=await file.text();
  assert.match(saved,/展览开放到几点？.*下午五点闭馆。.*来源.*馆方公告.*https:\/\/museum.test\/open/s);
  assert.doesNotMatch(saved,/过程信息|javascript:|旧版文本|待复核/);
});
