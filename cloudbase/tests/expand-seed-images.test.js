"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {loadCatalog,mentionedClues}=require("../functions/expandAgent/materials");
const root=path.resolve(__dirname,"../..");
const bytes=file=>fs.readFileSync(path.join(root,file));
const catalog=(input,signal)=>loadCatalog(input,signal,
  async url=>new Response(bytes(new URL(url).pathname.slice("/janus/".length))));
const upload="data:image/jpeg;base64,"+bytes("media/rad-075-01.jpg").toString("base64");
const question="找找还有没有其他话术";

function fixture(){
  const calls=[];
  const api=service({db:database(),env:{DEEPSEEK_API_KEY:"fixture",XAI_API_KEY:"fixture"},
    load:catalog,skills:async()=>[],investigate:async({input})=>{
      calls.push(input);
      return {kind:"reply",text:"待核实",sources:[],checks:[],needsSearch:true};
    }});
  const ask=data=>api.dispatch("test",data);
  const submit=options=>ask({action:"submit",requestId:randomUUID(),text:question,model:"deepseek",searchWeb:"auto",...options});
  const run=async options=>{
    const queued=await submit(options);
    assert.ok(queued.ok,queued.error);
    const threadId=queued.thread.id;
    const result=await ask({action:"execute",threadId});
    const history=await ask({action:"get",threadId});
    assert.deepEqual(result.messages,history.messages);
    assert.doesNotMatch(JSON.stringify(history),/data:image|searchableImageIndexes|searchUploadedImages/);
    assert.equal(history.thread.status,"done",history.messages.at(-1)?.text);
    return {threadId,reply:history.messages.at(-1),input:calls.at(-1)};
  };
  return {run,submit};
}

test("typed, full-width and selected catalogue IDs deliver the same picture and record its actual slot",async()=>{
  const {run}=fixture();
  for (const options of [{clueIds:["RAD-519"]},{text:"rad-519 "+question},
    {text:"帮我查ＲＡＤ—５１９，"+question},{clueIds:["RAD-519"],text:"看下 RAD - 519 和 RAD-519"}]) {
    const {input,reply}=await run(options);
    assert.deepEqual(input.clueIds,["RAD-519"]);
    assert.deepEqual(input.imageRefs,["RAD-519"]);
    assert.deepEqual(input.searchableImageIndexes,[0]);
    assert.deepEqual(reply.seedImages,[{id:"RAD-519",key:"rad-519-01",slot:1}]);
    assert.equal(input.images[0],"data:image/jpeg;base64,"+bytes("media/rad-519-01.jpg").toString("base64"));
  }
});

test("do not infer catalogue attachments from private links, identifiers, exclusions or fictitious IDs",async()=>{
  assert.deepEqual(mentionedClues("https://example.com/RAD-519?case=DOM-4 xRAD-075 @RAD-519"),[]);
  assert.deepEqual(mentionedClues("不要参考目录 RAD-519"),[]);
  const {run}=fixture();
  const {input,reply}=await run({text:"查查 RAD-9999999 这个编号"});
  assert.deepEqual(input.images,[]);
  assert.equal(reply.seedImages,undefined);
  const limited=await run({text:"RAD-519 只查文字"});
  assert.deepEqual(limited.input.searchableImageIndexes,[]);
  assert.deepEqual(limited.input.images,[]);
});

test("three-slot budget alternates across seeds and reports omissions; upload comes first",async()=>{
  const {input,reply}=await fixture().run({text:"DOM-7 和 DOM-4 比较一下",images:[upload]});
  assert.deepEqual(input.imageRefs,["用户上传","DOM-7","DOM-4"]);
  assert.deepEqual(input.searchableImageIndexes,[1,2]);
  assert.deepEqual(reply.seedImages.map(p=>p.slot),[2,3]);
  assert.ok(reply.checks.some(c=>c.status==="restricted"&&c.reason.includes("部分目录图未送入模型")));
});

test("upload image search consent cannot be forged via index lists or inherited by a follow-up",async()=>{
  const {run,submit}=fixture();
  const forged=await run({images:[upload],searchableImageIndexes:[0],imageRefs:["RAD-519"],seedImages:[{slot:1}]});
  assert.deepEqual(forged.input.searchableImageIndexes,[]);
  const sent=await run({images:[upload],searchUploadedImages:true});
  assert.deepEqual(sent.input.searchableImageIndexes,[0]);
  const next=await run({text:"沿这轮继续查",threadId:sent.threadId,continueRunId:sent.reply.runId,sourceIndex:-1});
  assert.equal(next.input.images.length,1);
  assert.deepEqual(next.input.searchableImageIndexes,[]);
  for(const options of [{},{images:[upload],text:"不要联网"},{images:[upload],text:"只看文字"},
    {images:[upload],model:"grok"},{images:[upload],searchUploadedImages:1}]){
    const q=await submit({searchUploadedImages:true,...options});
    assert.equal(q.ok,false);
  }
  for(const text of ["请不要以图搜图","不用图片搜索","不要联网","只用文字搜索"]){
    assert.deepEqual((await run({text,clueIds:["RAD-519"]})).input.searchableImageIndexes,[]);
  }
});
