"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");

const work=n=>"https://www.douyin.com/video/"+(310000000000+n);
const series="河港合唱节";
const event="百人轮唱";
const body=series+"开幕，广场上有"+event;
const comment="一人接一句直到末尾";
const item=(target,query,hypothesis,kind="same")=>({target,query,hypothesis,kind});
const expression=item("expression",series+" 接力 话术","核对接力说法能否在另一条作品中找到。");
const duplicate=item("expression","接力 "+series+" 其他文案","核对该活动接力文案。","variant");
const interaction=item("interaction",series+" 听众 评论","从听众留言中核对其他接唱方式。","scene");
const workTask=item("work",series+" "+event,"找同场活动的作品，核对表演者和曲目。","same");
const input={web:true,discovery:true,autoSearch:true,text:"在抖音找找其他类似的，核实评论区 "+work(0),images:[]};
async function run({request={},plan={},catalog=[],search=()=>[],inspect=({url})=>({url,status:"ok",text:body}),assess=()=>({findings:[],queries:[]})}={}) {
  const calls={queries:[],visits:[],reviews:[]};
  const reply=await investigate({input:{...input,...request},catalog,tools:{
    plan:async()=>({focus:series+" "+event,queries:[],directions:[expression,duplicate,interaction],
      eventTerms:[series,event],targetPlatforms:["抖音"],requireComments:true,needsSearch:true,...plan}),
    search:async args=>{
      calls.queries.push(args);
      const result=search(args);
      return Array.isArray(result)?{status:"ok",results:result.map(v=>typeof v==="string"?{url:v}:v)}:result;
    },
    inspect:async args=>{calls.visits.push(args.url);return inspect(args);},
    assess:async args=>{calls.reviews.push(args);return assess(args);}
  }});
  return {...calls,reply};
}

test("省略问法按探索处理，原计划保留不同假设，首轮合并近义词，先核查起点及目标作品",async()=>{
  const aggregate="https://www.douyin.com/shipin/404000";
  const urls=[1,2,3,4].map(work);
  const external=Array.from({length:5},(_,i)=>({url:"https://other.example/entry/"+i,title:"另一项不相关的活动"}));
  const {queries,visits,reviews,reply}=await run({search:()=>[aggregate,...external,...urls],
    inspect:({url})=>({url,status:"ok",text:body,comments:comment}),
    assess:({pages})=>({findings:pages.map(({url})=>({url,surface:"comment",relation:"same_method",matchKind:"scene",
      eventKey:url,isOriginal:true,evidence:body,commentEvidence:comment,reason:"同种接唱互动，独立作品"})),queries:[]})});
  assert.equal(reply.investigation.intent,"explore");
  assert.deepEqual(reply.investigation.plan,[expression,duplicate,interaction]);
  assert.deepEqual(queries.filter(q=>q.round===1).map(q=>q.query),[expression.query,"site:douyin.com "+interaction.query]);
  assert.deepEqual(visits,[work(0),...urls]);
  assert.equal(reviews[0].directions[1].target,"interaction");
  assert.deepEqual(reviews[0].observation,{candidates:10,works:4,aggregates:1,readable:5,comments:5,restricted:0,failed:0});
  assert.equal(reply.stats.verified,4);
  assert.ok(!reply.trails.some(t=>t.query===duplicate.query));
  assert.ok(!reply.sources.some(s=>s.url===aggregate));
});

test("仅有聚合页时按活动和系列作品调整，未读到的内容不得作证或变成关键词",async()=>{
  const index="https://www.douyin.com/shipin/504002";
  const {queries,visits,reply}=await run({request:{text:"只在抖音上找找其他评论"},
    search:({round,query})=>round===1 ? [{url:index,title:"不可借用的索引摘要"}]:
      query==="site:douyin.com "+series ? [work(5)] : [],
    assess:()=>({findings:[],queries:["接力 "+series+" 其他说法"]})});
  assert.deepEqual(visits,[work(5)]);
  assert.ok(queries.every(t=>t.query.startsWith("site:douyin.com ")));
  assert.ok(queries.some(t=>t.round===2 && t.query==="site:douyin.com "+series));
  assert.ok(reply.investigation.steps.some(s=>s.action==="pivot" && s.target==="work" && /聚合页/.test(s.reason)));
  assert.equal(reply.stats.verified,0);
  assert.doesNotMatch(JSON.stringify(reply),/不可借用的索引摘要/);
  assert.ok(reply.checks.filter(c=>c.round===1).every(c=>c.status==="miss"));
});

test("起点受限，只有零散的站外候选时仍能换对象，已受限的主机不再次访问",async()=>{
  const other="https://posts.example/radio";
  const {queries,visits,reply}=await run({search:({round})=>round===1?[other]:[work(6)],
    inspect:({url})=>url===work(0)?{status:"restricted",reason:"请登录"}:{url,status:"ok",text:"天气预报"},
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,relation:"unrelated",reason:"无关栏目"})),queries:[]})});
  assert.deepEqual(visits,[work(0),other]);
  assert.ok(queries.some(t=>t.round===2 && t.query==="site:douyin.com "+series));
  assert.ok(reply.investigation.steps.some(s=>s.action==="inspect" && s.observation.restricted===1));
  assert.equal(reply.stats.verified,0);
  assert.ok(reply.browserTask && !reply.browserReport);
});

test("空结果改用其他取证入口，有可见评论时只沿逐字、已读、相关来源继续核对",async()=>{
  const {queries,reviews,reply}=await run({request:{text:"找找其他类似的，核对评论区",images:["reference"]},
    plan:{directions:[interaction,workTask]},
    search:({round})=>round===1?[]:round===2?[work(7)]:[],
    inspect:({url})=>({url,status:"ok",text:body,comments:comment}),
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,relation:"unknown",isOriginal:false,reason:"可见接唱留言",eventKey:"concert",
      evidence:body,commentEvidence:comment})),leads:pages.length?[
      {...interaction,query:comment,url:work(7),evidence:comment},
      {...interaction,query:"未读其他页面",url:work(8),evidence:"未读其他页面"}]:[],queries:[]})});
  assert.equal(reviews[0].observation.candidates,0);
  assert.equal(reviews[1].observation.comments,1);
  assert.ok(queries.some(t=>t.round===2 && t.query==="site:douyin.com "+series));
  assert.ok(queries.some(t=>t.round===3 && t.query.includes(comment)));
  assert.ok(reply.investigation.steps.some(s=>s.action==="pivot" && s.evidence===comment && s.url===work(7)));
  assert.ok(queries.every(t=>!t.query.includes("未读其他页面")));
  assert.ok(reply.stats.searches<=8 && reply.stats.verified===0);
});

test("敏感计划、禁图禁评论与限站约束不能在补查时复活，旧版检索式仍然可执行",async()=>{
  const {queries,reply}=await run({request:{text:"只查抖音上的其他表达，不看图片，不看评论"},
    plan:{directions:[interaction,item("visual","配图 改图","查图片"),
      item("expression","领取 13912345678","不应保留的私人号码"),
      {...workTask,hypothesis:"联系 13912345678"}],queries:["site:weibo.com 不可外查",series+" 指挥"]},
    assess:()=>({findings:[],queries:["评论 热评","配图 素材","token=bad-key"]})});
  assert.ok(queries.length && queries.every(t=>t.query.startsWith("site:douyin.com ")));
  assert.ok(queries.some(t=>t.query.includes("指挥")));
  assert.doesNotMatch(JSON.stringify([queries,reply.investigation,reply.trails]),/13912345678|token=|热评|配图|不可外查|私人号码/);
});

test("聚合记录中检索失败和受限分别计数，两者都不等同于正常零结果",async()=>{
  const {reply,queries,visits}=await run({request:{text:"在抖音找其他说法"},
    search:({query})=>({status:query.includes("接力")?"failed":"restricted",reason:"无法完成"})});
  assert.equal(queries.length,2);
  assert.deepEqual(visits,[]);
  const step=reply.investigation.steps.find(s=>s.observation);
  assert.equal(step.observation.failed,1);
  assert.equal(step.observation.restricted,1);
  assert.equal(reply.stats.verified,0);
  assert.match(reply.investigation.stopReason,/受限或执行失败/);
});

test("作品标题优先于评论原句、类型和补充词，站内待办只用干净标题，不宣称站内已查",async()=>{
  const title="风筝的夏天";
  const spoken="原来你也在岸边";
  const target=item("work",title+" 纪录片 片段 岸边","定位纪录片的相关片段，在作品下查看真实回复。","scene");
  const original=item("expression",spoken,"找原句的使用语境。");
  const thread=item("interaction",title+" 岸边 留言","核对片段下的留言与回复。","variant");
  const {queries,reply}=await run({request:{text:"找找其他类似的，评论里写着“"+spoken+"” "+work(0)},
    plan:{directions:[original,thread,target],eventTerms:[title,"岸边","纪录片"],queries:["猜测的措辞","多余改写"]},
    search:()=>["https://www.douyin.com/shipin/505002"],
    inspect:()=>({status:"restricted",reason:"请登录"})});
  assert.equal(queries[0].query,"site:douyin.com "+target.query);
  assert.deepEqual(reply.investigation.plan,[original,thread,target]);
  assert.ok(queries.some(t=>t.round===2 && t.query==="site:douyin.com "+title));
  assert.doesNotMatch(queries.filter(t=>t.round===2).map(t=>t.query).join(" "),/岸边|纪录片|系列作品/);
  assert.equal(reply.browserTask.query,title);
  assert.equal(reply.browserTask.queries,undefined);
  assert.match(reply.investigation.steps.find(s=>s.action==="browser").reason,/需由你启动/);
  assert.equal(reply.stats.verified,0);
});

test("选中目录场景查相关作品时保留地点和活动，不把明确的作品名展开成整个场景",async()=>{
  const scene="滨江广场百人轮唱",catalog=[{id:"RAD-900",lookupPlatform:"抖音",postUrl:work(0),
    title:"抖音作品页"+scene+"「一人接一句」",quote:"作品文案「一人接一句」"}];
  for (const [q,expected] of [["滨江广场 轮唱 视频",scene],["《滨江广场》 演出","滨江广场"]]) {
    const {queries,reply}=await run({catalog,request:{text:"找找其他类似的评论",clueIds:["RAD-900"]},
      plan:{directions:[item("work",q,"找现场作品。"),interaction]},
      search:()=>["https://www.douyin.com/shipin/404000"],inspect:()=>({status:"restricted",reason:"请登录"})});
    assert.ok(queries.some(t=>t.round===2 && t.query==="site:douyin.com "+expected),JSON.stringify(queries));
    assert.equal(reply.browserTask.query,expected);
  }
});

test("模型仅在获准且带起点时补全意图，同步传给逐页评估；不能覆盖禁网和分析",async()=>{
  const plan={explore:true,directions:[workTask],queries:[]};
  const text="顺着这个再往下挖一挖";
  const {reviews,reply}=await run({request:{text,images:["reference"]},plan,search:()=>[work(5)]});
  assert.equal(reply.investigation.intent,"explore");
  assert.equal(reviews[0].objective.intent,"explore");
  for (const request of [{text,web:false},{text:"请解释一下这个作品 "+work(0),images:["reference"]},
    {text:"不要联网，找找其他类似的 "+work(0),web:false}]) {
    const {queries,visits,reply}=await run({request,plan});
    assert.deepEqual([queries.length,visits.length],[0,0]);
    assert.ok(!reply.browserTask);
  }
});
