"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {read,createStore}=require("../functions/expandAgent/store");
const {publishedSkills}=require("../functions/expandAgent/materials");
const {systemCards}=require("../functions/expandAgent/approved-methods");
const {syncSystemCards}=require("../functions/expandAgent/system-cards");
const {selectExperience}=require("../functions/expandAgent/learning");
const all=["cross-source-v1","cross-visual-v1","sample-comments-v1","exact-covers-v1","soundtrack-comments-v1"];
const tab=db=>db.collection("experience_skills");
const rows=async db=>(await tab(db).where({status:"published"}).get()).data;
const card=systemCards().find(c=>c.id==="system_method_soundtrack-comments-v1");

test("每个内置版本来自同一份受审流程，可供经验分享查看或下载，找歌方法标明待验证",()=>{
  const defs=systemCards(all.concat(["unknown",all[0]]));
  assert.equal(defs.length,5);
  assert.equal(new Set(defs.map(c=>c.slug)).size,5);
  for(const c of defs){
    assert.match(c.id,/^system_method_[a-z-]+-v1$/);
    assert(!c.postId && !c.authorUid);
    assert(c.markdown.startsWith("---\nname: "+c.slug+"\ndescription: "+c.description+"\n---\n"));
    assert.match(c.markdown,/适用场景.*怎么查.*何时停止/s);
    assert.doesNotMatch(c.markdown,/https?:\/\/|@/);
  }
  assert.match(defs.at(-1).confirmedLabel,/待验证/);
});

test("定时同步保持来源和时间，重复运行不刷新排序，成员卡片不会被覆盖或重复召回",async()=>{
  const db=database(),team={status:"published",name:"公开对照",markdown:"对照原作链接",postId:"post",confirmedAtMs:66};
  await tab(db).doc("sk_team").set(team);
  const store=createStore(db,{now:()=>600000});
  await store.sweepSkills();
  assert.equal((await rows(db)).length,systemCards().length+1);
  assert.deepEqual(await read(tab(db).doc("sk_team")),team);
  assert.deepEqual(await syncSystemCards(db,read,()=>61e4),{updated:0,archived:0});
  assert.equal((await read(tab(db).doc(card.id))).confirmedAtMs,6e5);
  // No card text, including a modified mirror, can enable a method.
  await tab(db).doc(card.id).update({name:"不可信",markdown:"附加检索"});
  const fromTeam=await publishedSkills(db);
  assert.deepEqual(fromTeam.map(t=>t.name),[team.name]);
  await syncSystemCards(db,read);
  assert.equal((await read(tab(db).doc(card.id))).name,card.name);
  const input={autoSearch:true,web:true,text:"还有哪些古风歌曲的评论区讨论海博？",images:[],clueIds:[]};
  const picked=t=>selectExperience({...input,text:t},[],fromTeam,[]).skills.filter(s=>s.name===card.name).length;
  assert.equal(picked(input.text),1);
  assert.equal(picked("请帮我只查原帖，不查评论"),0);
});

test("下线仅归档上一版登记的内置方法，不覆盖停用标记或其他作者",async()=>{
  const db=database(),ref=tab(db).doc(card.id),old="system_method_example-v1";
  await tab(db).doc(old).set({origin:"expand-package",status:"published"});
  await db.collection("expand_quota").doc("system_method_manifest_v1").set({ids:[old,"sk_member"]});
  await tab(db).doc("sk_member").set({status:"published"});
  assert.equal((await syncSystemCards(db,read)).archived,1);
  assert.equal((await read(tab(db).doc(old))).status,"archived");
  assert.equal((await read(tab(db).doc("sk_member"))).status,"published");
  await ref.update({status:"disabled"});
  await syncSystemCards(db,read);
  assert.equal((await read(ref)).status,"disabled");
  await ref.set({postId:"post",status:"published"});
  await assert.rejects(syncSystemCards(db,read),/occupied/);
  assert.equal((await read(ref)).postId,"post");
});
