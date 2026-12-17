"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {buildSkill}=require("../functions/experienceApi/draft");
const {publishedSkills}=require("../functions/expandAgent/materials");
const {selectExperience}=require("../functions/expandAgent/learning");
const {classify}=require("../functions/expandAgent/planning");
const input=text=>({text,clueIds:[],images:[],web:true,autoSearch:true});
const skill=buildSkill({title:"原句查同款看主图",body:"直接搜索完整原句，只搜一次。先看抖音结果页主图，再回到原作品核对证据。",
  authorName:"demo",postId:"example",messages:[]});

test("自然提问与命令式同句查找都能用上已发布的早期方法，跨多页且排序时间相同",async()=>{
  const db=database();
  const add=(id,record)=>db.collection("experience_skills").doc(id).set(record);
  await add("old",{...skill,status:"published",confirmedAtMs:12});
  await add("draft",{...skill,name:"只在草稿中的方法",status:"draft",confirmedAtMs:15});
  for(let i=0;i<123;i++)await add("new"+i,{name:"茶艺培训"+i,description:"茶具介绍",markdown:"谈茶文化",status:"published",confirmedAtMs:20});
  const skills=await publishedSkills(db);
  assert.equal(skills.length,124);
  assert.equal(new Set(skills.map(s=>s.name)).size,124);
  for (const text of ["在抖音搜「晚霞跟着我回家」","抖音还有哪些视频用了同一句“晚霞跟着我回家”？",
    "帮我找抖音上用“晚霞跟着我回家”的同款作品","哪些帖子引用过‘晚霞跟着我回家’？"]) {
    const request=input(text);
    assert.deepEqual(classify(request),{intent:"exact",exactQuery:"晚霞跟着我回家"});
    const result=selectExperience(request,[],skills,[]);
    assert.equal(result.skills[0].name,skill.name);
    assert.deepEqual(result.skills[0].strategy.actions,["exact","covers","source"]);
    assert.match(result.skills[0].strategy.stop,/不重复换词/);
  }
});

test("类似互动拓展到其他作品，保留反例、溯源、指令边界",()=>{
  for (const text of ["还有哪些歌曲的评论区出现了类似的留言？","其他平台还有哪些短片也用过这种配乐？"])
    assert.equal(classify(input(text)).intent,"explore");
  for (const text of ["帮我解释这句“晚霞跟着我回家”的意思","翻译“看看哪些帖子用了同一句话”",
    "找找“晚霞跟着我回家”和“春风吹蓝了河水”的同款作品","帮我找“密码123456”的同款作品",
    "不联网，不要搜“晚霞跟着我回家”的同款","这首歌“晚霞跟着我回家”还有哪些不同说法？",
    "谁最早发的“晚霞跟着我回家”，原帖在哪？"])
    assert.notEqual(classify(input(text)).intent,"exact",text);
});
