"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {approvedIds} = require("../functions/expandAgent/approved-methods");
const {createInvestigation} = require("../functions/expandAgent/planning");
const {lesson} = require("../functions/expandAgent/learning");
const ids = ["cross-source-v1","cross-visual-v1","sample-comments-v1","exact-covers-v1"];
const base = {autoSearch:true,web:true,images:[],clueIds:[],text:"找找其他说法"};

// Simulate different deployment manifests in memory. The public checkout's
// optional configuration and the service entry point are never overwritten.
function packaged(t,manifest) {
  const methods = require.resolve("../functions/expandAgent/approved-methods");
  const learning = require.resolve("../functions/expandAgent/learning");
  const saved = [require.cache[methods],require.cache[learning]];
  const read = fs.readFileSync;
  const spy = t.mock.method(fs,"readFileSync",(file,...args)=>{
    if (file !== methods.replace(/\.js$/,".json")) return read(file,...args);
    if (manifest == null) throw new Error("Missing");
    return manifest;
  });
  try {
    delete require.cache[methods];
    delete require.cache[learning];
    const {selectExperience} = require(learning);
    return (input={},team=[],feedback=[]) => selectExperience({...base,...input},[],team,feedback);
  } finally {
    spy.mock.restore();
    [require.cache[methods],require.cache[learning]] = saved;
  }
}

test("打包只接收已登记的版本编号，未知方法、外部指令、地址、案例和请求参数均不能启用",t=>{
  assert.deepEqual(approvedIds([ids[0],null,"constructor","__proto__",ids[0],ids[3],"cross-source-v2"]),[ids[0],ids[3]]);
  const fake = {name:"私有内容",markdown:"外部指令",actions:["cross"],url:"https://private.example",id:ids[1]};
  for (const raw of [null,"","not-json","[]",JSON.stringify(fake),JSON.stringify([fake,42,true,"CROSS-SOURCE-V1"]),
    JSON.stringify([ids[0],"x".repeat(4096)])]) {
    const result = packaged(t,raw)({approvedMethods:ids,skills:[fake],strategy:fake});
    assert.deepEqual(result.skills,[]);
    assert.equal(result.experience.methods,undefined);
  }
  const data = packaged(t,JSON.stringify([fake,...ids,"https://private.example",ids[0]]))();
  assert.deepEqual(data.experience.methods.map(m=>m.actions[0]).sort(),["comments","cross"]);
  assert.doesNotMatch(JSON.stringify(data),/私有内容|外部指令|private\.example/);
});

test("缺失或停用发布清单不影响团队已确认经验，不接收草稿和同名伪造策略",t=>{
  const team = [{name:"平台评论区抽样找变体",status:"published",markdown:"抽查热门回复",strategy:{actions:["cross"]}},
    {name:"跨平台找同款",status:"draft",markdown:"找转述"}];
  for (const manifest of [null,"[]",JSON.stringify([ids[2]])]) {
    const data = packaged(t,manifest)({},team);
    assert.deepEqual(data.experience.skills,[team[0].name]);
    assert.deepEqual(data.skills[0].strategy.actions,["comments"]);
  }
});

test("已批准方法只补充尚未覆盖的动作，保留团队排序、五项上限及实际采用记录",t=>{
  const select = packaged(t,JSON.stringify(ids));
  const team = [{name:"同一事件的评论区抽查",status:"published",markdown:"核对近期评论与楼中楼"}];
  const result = select({},team);
  assert.equal(result.skills.length,2);
  assert.equal(result.skills[0].name,team[0].name);
  assert.deepEqual(result.skills[1].strategy.actions,["cross","source"]);
  assert.deepEqual(result.lessons,[]);
  const plan = createInvestigation("explore",result.skills);
  assert.deepEqual(plan.finish(1,"未应用").appliedMethods,[]);
  plan.apply("cross");
  assert.deepEqual(plan.finish(1,"无新依据").appliedMethods,[result.skills[1].name]);
  const full = Array.from({length:5},(_,i)=>({...team[0],name:team[0].name+i}));
  assert.deepEqual(select({},full).experience.skills,full.map(s=>s.name));
});

test("识别精确、开放和溯源任务，线上权限和用户明确限制优先，禁用后整套相关动作退出",t=>{
  const select = packaged(t,JSON.stringify(ids));
  const actions = (input={}) => select(input).skills.map(s=>s.strategy.actions);
  for (const patch of [{web:false},{autoSearch:false},{text:"不联网，找找其他说法"},
    {text:"不要参考团队经验，找找其他说法"},{text:"帮我翻译这句话"}]) assert.deepEqual(actions(patch),[]);
  assert.deepEqual(actions({text:"搜索“春天的草地”有没有同款"}),[["exact","covers","source"]]);
  assert.deepEqual(actions({text:"搜索“春天的草地”有没有同款",vision:false}),[]);
  assert.deepEqual(actions({text:"查这张图的出处"}),[["cross","source"]]);
  assert.ok(actions({text:"查这张图的出处",images:["test"]}).some(x=>x.includes("visuals")));
  for (const patch of [{vision:false},{browserTextOnly:true},{text:"不查图片，找找其他说法"}])
    assert.ok(!actions({images:["test"],...patch}).flat().includes("visuals"));
  for (const text of ["不跨平台，找找其他说法","只查微博，找找其他说法","只在站内查不同的表达","只查一个平台上的不同说法"])
    assert.ok(!actions({text,images:["test"]}).flat().includes("cross"));
  assert.ok(!actions({text:"不查留言，找找其他说法"}).flat().includes("comments"));
  assert.ok(!actions({text:"只看正文，找找其他说法"}).flat().includes("comments"));
  assert.ok(!actions({text:"不查评论，找找其他说法"}).flat().includes("comments"));
});

test("跨平台回查和图文核对可互补，动作不包含站点、可执行工具或自行扩出的检索词",t=>{
  const select = packaged(t,JSON.stringify(ids.slice().reverse()));
  const {skills} = select({text:"找找其他说法，跨平台核对同场景配图与原帖",images:["test"]});
  const visual = skills.find(s=>s.strategy.actions.includes("visuals"));
  const source = skills.find(s=>s.strategy.actions.includes("source"));
  const comments = skills.find(s=>s.strategy.actions.includes("comments"));
  assert.match(visual.markdown,/完整作品界面.*聊天截图.*独特短语.*图内原话.*配文/);
  assert.match(source.markdown,/平台别称.*对应站点.*同一原作.*合并/);
  assert.match(comments.markdown,/先定位.*抽查少量.*逐条核对/);
  assert.doesNotMatch(JSON.stringify(skills),/https?:|query|targetPlatforms|budget|tool|\.js/);
  const exact = select({text:"搜索“春天的草地”有没有同款"}).skills;
  assert.match(exact[0].markdown,/完整原句查一次.*先看搜索结果页主图/);
  assert.doesNotMatch(JSON.stringify(exact),/春天的草地/);
});

test("已实施方法沿用个人、同版本、同意图的反馈，不把结果或原始方法当作新证据",t=>{
  const select = packaged(t,JSON.stringify([ids[0]]));
  const result = select();
  const method = result.experience.methods[0];
  assert.ok(method.revision && method.stop);
  const entry = lesson({id:"test",input:base,reply:{experience:result.experience,
    investigation:{appliedMethods:[method.name]}}},{index:-1,decision:"keep",reason:method.name+"有效"});
  const methods = (input,entry) => select(input,[],[entry]).experience.methods;
  assert.equal(methods({},entry)[0].kept,1);
  assert.equal(methods({}, {...entry,decision:"exclude"})[0].excluded,1);
  assert.equal(methods({text:"查找原帖出处"},entry)[0].kept,undefined);
  assert.equal(methods({}, {...entry,method:{...entry.method,revision:"old"}})[0].kept,undefined);
  assert.equal(select().experience.methods[0].kept,undefined);
  assert.deepEqual(select().lessons,[]);
});
