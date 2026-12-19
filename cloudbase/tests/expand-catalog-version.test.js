"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {loadCatalog}=require("../functions/expandAgent/materials");
const {stage}=require("../scripts/stage-expand");
const {reviewKey}=require("../functions/expandAgent/debrief");
const {selectExperience}=require("../functions/expandAgent/learning");

const older="1111111111111111",newer="2222222222222222",id="RAD-100";
function snapshot(revision){
  const meta={revision,clueCount:1,topId:id};
  return {meta,clues:[{id,title:revision===older?"旧话题":"新话题",images:[]}]};
}
function setup(){
  let revision=older;
  const logs=[],db=database(),app=service({
    db,env:{DEEPSEEK_API_KEY:"fixture"},skills:async()=>[],
    load:(input,signal)=>loadCatalog(input,signal,async url=>{
      const data=snapshot(revision);
      return new Response(JSON.stringify(url.includes("update.json")?data.meta:data));
    },async()=>{throw Error("no bundle")}),
    investigate:async({history,catalog,input})=>{
      logs.push({history,catalog,input});
      return {kind:"reply",needsSearch:true,text:catalog[0].title,sources:[],checks:[],investigation:{intent:"explore"}};
    }
  });
  const ask=event=>app.dispatch("test-owner",event);
  const submit=(requestId,options={})=>ask({action:"submit",requestId,text:"找找相似表达",searchWeb:"auto",
    model:"deepseek",clueIds:[id],catalogRevision:revision,...options});
  const execute=threadId=>ask({action:"execute",threadId});
  return {ask,submit,execute,logs,change:()=>{revision=newer}};
}

test("编号在排队期间被重用，旧页不能把新条目交给模型，恢复时仍保留原版本",async()=>{
  const {ask,submit,execute,logs,change}=setup();
  const threadId=(await submit("submit-001")).thread.id;
  change();
  const b=await execute(threadId);
  assert.equal(b.messages[0].catalogRevision,older);
  assert.equal(b.messages[1].kind,"error");
  assert.equal(b.messages[1].code,"catalog_changed");
  assert.equal(logs.length,0);
  assert.deepEqual((await ask({action:"get",threadId})).messages,b.messages);
  const next=await submit("submit-002",{threadId});
  assert.equal(next.ok,true);
  const c=await execute(threadId);
  assert.equal(c.messages.at(-1).text,"新话题");
  assert.equal(logs[0].history.length,0);
});
test("沿原线索多轮续查绑定原编号版本，旧页面和新版页面均不能误用",async()=>{
  const {submit,execute,logs,change}=setup();
  const threadId=(await submit("follow-001")).thread.id;
  await execute(threadId);
  const follow={threadId,text:"继续查",clueIds:[]};
  assert.ok((await submit("follow-002",follow)).ok);
  const next=await execute(threadId);
  assert.equal(next.messages.at(-2).catalogBound,true);
  assert.equal(next.messages.at(-2).catalogRevision,older);
  assert.deepEqual(logs[1].input.clueIds,[id]);
  change();
  assert.equal((await submit("follow-003",follow)).error,"catalog_changed");
  const oldClient=await submit("follow-004",{...follow,catalogRevision:undefined});
  assert.equal(oldClient.ok,true);
  assert.equal((await execute(threadId)).messages.at(-1).code,"catalog_changed");
  assert.equal(logs.length,2);
});

test("目录重排后不按复用的编号引入此前的排除反馈或复盘动作",()=>{
  const input={catalogRevision:newer,text:"继续找同类作品",clueIds:[id],images:[],web:true,autoSearch:true,model:"deepseek"};
  const entry={clueIds:[id],decision:"exclude",reason:"只针对旧题",catalogRevision:older};
  const pick=revision=>selectExperience({...input,catalogRevision:revision},[],[],[entry]).lessons;
  assert.equal(pick(older).length,1);
  assert.equal(pick(newer).length,0);
  const key=revision=>reviewKey("owner",{...input,catalogRevision:revision},{intent:"explore"});
  assert.notEqual(key(older),key(newer));
});

test("从独立发布目录打包同版清单和图片，不引用当前代码分支的同号记录",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"catalog-revision-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const d of ["src","media"])fs.mkdirSync(path.join(root,d));
  const data=snapshot(newer);
  data.clues[0].images=["cover"];
  const write=(file,value)=>fs.writeFileSync(path.join(root,file),JSON.stringify(value));
  write("src/clues.json",data);write("update.json",data.meta);
  fs.writeFileSync(path.join(root,"media/cover.jpg"),"sample-only");
  const out=path.join(root,"staged");
  assert.deepEqual(stage(out,true,[],undefined,undefined,root),{revision:newer,count:1,images:1});
  assert.equal(fs.readFileSync(path.join(out,"snapshot/media/cover.jpg"),"utf8"),"sample-only");
  write("update.json",{...data.meta,revision:older});
  assert.throws(()=>stage(path.join(root,"wrong"),true,[],undefined,undefined,root),/invalid catalog/);
});
