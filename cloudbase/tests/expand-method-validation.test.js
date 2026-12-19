"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {createStore,read}=require("../functions/expandAgent/store");
const {createSkillLoop}=require("../functions/expandAgent/skill-loop");
const {validateSteps}=require("../functions/expandAgent/method-validation");

// These cases only exercise proof labels. Production labels are derived from
// committed sources, checks and feedback inside skill-loop.js.
const proof=(i,steps,pass=true)=>({started:i*100,observed:i*100+10,steps,pass});
const evaluate=events=>validateSteps(events,n=>n);
const known=["scene"];
const added=["scene","timed"];
const initial=[1,2,3,4].map(i=>proof(i,known));
const challenger=[...initial,proof(5,added),proof(6,added)];

test("一对训练案例先固定旧版与候选，早启动任务以及训练样本均不能自证",()=>{
  const early={...proof(7,added),started:590};
  const partial=evaluate([...challenger,early,proof(8,added)]);
  assert.deepEqual(partial.steps,known);
  assert.deepEqual(partial.validation,{
    design:"paired_evidence_v1",baseline:known,candidate:added,held:1,
    baselineHits:1,candidateHits:1,gained:1,lost:0,rejected:0,decision:"await"
  });
  const passed=evaluate([...challenger,early,proof(8,added),proof(9,added)]);
  assert.deepEqual(passed.steps,added);
  assert.deepEqual(passed.validation,{...partial.validation,held:2,baselineHits:2,candidateHits:2,
    gained:2,decision:"promote"});
});

test("留出集不用于挑选表现更好的子步骤，损失任一原有完整命中即保留旧版",()=>{
  const longer=[...added,"picture"];
  const {steps,validation}=evaluate([...initial,proof(5,longer),proof(6,longer),
    proof(7,longer),proof(8,added)]);
  assert.deepEqual(steps,known);
  assert.deepEqual(validation.candidate,longer);
  assert.equal(validation.decision,"retain");
  assert.equal(validation.lost,1);
  assert.equal(validation.baselineHits,2);
  assert.equal(validation.candidateHits,1);
});

test("同一反例同时进入两侧分母，达到验证要求后才替换，退步时回到受支持的前版",()=>{
  const misses=[proof(1,added),proof(2,added),proof(3,[],false),proof(4,added),proof(5,added)];
  const failed=evaluate(misses);
  assert.deepEqual(failed.steps,[]);
  assert.equal(failed.validation.rejected,1);
  assert.equal(failed.validation.held,3);
  assert.equal(failed.validation.decision,"retain");
  assert.deepEqual(evaluate([...misses,proof(6,added)]).steps,added);
  const reversed=evaluate([...challenger,proof(7,added),proof(8,added),proof(9,known)]);
  assert.deepEqual(reversed.steps,known);
  assert.equal(reversed.validation.decision,"rollback");
  assert.equal(reversed.validation.lost,1);
});

function fixture() {
  let time=1800000000000;
  const now=()=>++time;
  const uid="private-reviewer";
  const db=database(),store=createStore(db,{now,dailyLimit:100});
  const ledger=async()=>(await read(db.collection("expand_quota").doc("skill_loop_v1")))?.methods.comments;
  const skill=()=>read(db.collection("experience_skills").doc("agent_loop_v1_comments"));
  async function run(i,patch={}) {
    const input={model:"fixture",text:"还有哪些市集有这种留言",images:[],web:true,autoSearch:true,
      clueIds:patch.clueIds||[]};
    const queued=await store.submit(uid,"request-"+i,undefined,input);
    const job=await store.claim(uid,queued.thread.id);
    const url="https://arts.example/post/"+i;
    const source={url,kind:"original",verified:true,reason:"现场留言",eventKey:"艺术节"+i,
      evidence:"艺术节活动"+i+"\n评论原文：展览留言"+i,matchKind:"scene",surface:"comment",
      ...(patch.timed?{publishedAt:"2025-04-01"}:{})};
    const reply={role:"reply",kind:"reply",needsSearch:true,discovery:true,searchUsed:true,
      text:"内部回复"+i,investigation:{intent:"explore",appliedMethods:[]},
      checks:[{stage:"search",status:"hit",query:"主题词"+i,round:1},
        {stage:"inspect",status:"hit",query:url,round:1}],sources:[source]};
    patch.edit?.(reply);
    assert.equal(await store.finish(job,reply),true);
    return {runId:job.runId,threadId:job.id};
  }
  return {db,run,ledger,skill,observe:createSkillLoop({db,now,read}).observe,
    feedback:(target,decision)=>store.feedback(uid,{...target,decision,index:0,reason:"有误报"})};
}

test("实际提交与更正会重算同一配对验证，展示卡不阻止学习，账簿只留匿名计数",async()=>{
  const {db,run,skill,ledger,feedback,observe}=fixture();
  const ref=db.collection("experience_skills").doc("system_method_comments");
  const builtIn={status:"published",name:"从公开评论抽查同一事件的其他表达",confirmedAtMs:1};
  await ref.set(builtIn);
  for(let i=1;i<=4;i++) await run(i);
  const old=await skill();
  assert.equal(old.status,"published");
  for(let i=5;i<=7;i++) await run(i,{timed:true});
  assert.deepEqual(await skill(),old);
  assert.equal((await ledger()).validation.held,1);
  const last=await run(8,{timed:true});
  const edited=await skill();
  assert.match(edited.description,/发布时间/);
  assert.equal(old.confirmedAtMs,edited.confirmedAtMs);
  assert.equal((await ledger()).validation.decision,"promote");
  assert.equal((await ledger()).validation.gained,2);
  await feedback(last,"exclude");
  assert.equal((await skill()).status,"retired");
  await feedback(last,"clear");
  await Promise.all([observe(last.runId),observe(last.runId)]);
  const row=await ledger();
  assert.equal(row.events.length,8);
  assert.equal(row.validation.held,2);
  assert.equal(row.validation.decision,"promote");
  assert.doesNotMatch(JSON.stringify(row),/private-reviewer|arts\.example|艺术节|展览留言|市集|主题词|内部回复|有误报/);
  assert.equal("validation" in edited,false);
  assert.deepEqual(await read(ref),builtIn);
});

test("复盘辅助、受限、失败、未执行与同源新对话均不参与独立训练或验证",async()=>{
  const {run,skill,ledger}=fixture();
  const edits=[
    r=>r.debrief={reused:true},
    r=>r.debrief={applied:"narrow"},
    r=>r.checks.push({stage:"inspect",status:"restricted",round:1}),
    r=>r.checks.push({stage:"comments",status:"failed",round:1}),
    r=>r.searchUsed=false,
    r=>r.checks=[],
    r=>r.sources[0].verified=false
  ];
  for(const [i,edit] of edits.entries()) await run(i,{edit});
  assert.equal(await ledger(),undefined);
  await run(10,{clueIds:["TEST-2"]});
  await run(11);
  await run(12,{clueIds:["TEST-2"]});
  await run(13,{edit:r=>r.debrief={reused:true}});
  await run(14,{edit:r=>r.checks.push({stage:"inspect",status:"restricted",round:1})});
  await run(15,{edit:r=>r.debrief={outcome:"verified"}});
  assert.equal((await ledger()).validation.held,1);
  assert.equal(await skill(),null);
  await run(16);
  assert.equal((await skill()).status,"published");
});

test("复验识别同一作品的不同链接，并保留相同路径下不同作品的独立性",async()=>{
  const {run,skill,ledger}=fixture();
  const submit=(i,url)=>run(i,{edit:r=>{r.sources[0].url=r.checks[1].query=url;}});
  const link=id=>"https://www.youtube.com/watch?v="+id;
  await submit(1,link("DemoClip001"));
  await submit(2,"https://youtu.be/DemoClip001");
  await submit(3,"https://m.youtube.com/shorts/DemoClip001");
  await submit(4,link("DemoClip001")+"&utm_source=qa");
  assert.equal((await ledger()).events.length,1);
  for(const i of [5,6,7]) await submit(i,link("DemoClip00"+i));
  const row=await ledger();
  assert.equal(row.events.length,4);
  assert.equal(row.validation.held,2);
  assert.equal((await skill()).status,"published");
  assert.doesNotMatch(JSON.stringify(row),/DemoClip|youtube|youtu\.be/);
});
