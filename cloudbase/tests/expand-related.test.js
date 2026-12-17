"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");

const work=n=>"https://www.douyin.com/video/"+(691002500000+n);
const related=(n,relation="series",more={})=>({url:work(n),title:"城市速写",relation,...more});
const body="城市速写，向摊主请教手工装订";
const quote="一本书装订之前要先做什么";
const request={text:"查查抖音上其他类似的评论 "+work(0),autoSearch:true,discovery:true,web:true,images:[]};
const context={title:"旧书修复",series:"城市速写",episode:"第2集",place:"杭州",year:"2020年"};
const found=p=>({url:p.url,relation:"same_method",surface:"work",matchKind:"same",isOriginal:true,
  reason:"不同作品都有对装订过程的提问",evidence:body,commentEvidence:quote,eventKey:p.url});
async function run({input={},plan={},pages={},search=()=>[],assess=found,inspect,lessons=[]}={}) {
  const calls={visits:[],reviews:[],queries:[]};
  const reply=await investigate({input:{...request,lessons,...input},tools:{
    plan:async()=>({focus:body,queries:[],requireComments:true,needsSearch:true,targetPlatforms:["抖音"],...plan}),
    search:async args=>{calls.queries.push(args);return {status:"ok",results:search(args).map(url=>({url}))};},
    inspect:async args=>{
      calls.visits.push(args.url);
      const page={url:args.url,status:"ok",text:body,comments:quote,...pages[args.url]};
      return inspect ? inspect(args,page):page;
    },
    assess:async args=>{calls.reviews.push(args);return {findings:args.pages.map(assess).filter(Boolean),queries:[]};}
  }});
  return {...calls,reply,hops:reply.investigation?.hops || []};
}

test("从已读起点优先同系列，再查评论和推荐，两跳停止并为每条样本保留可回查的路径",async()=>{
  const {reply,hops,visits,reviews,queries}=await run({pages:{
    [work(0)]:{related:[related(2,"recommendation"),related(3,"comment"),related(1),related(0),related(2)]},
    [work(1)]:{related:[related(0),related(4),related(2)]},
    [work(2)]:{related:[related(4,"comment")]},
    [work(4)]:{related:[related(5)]}
  }});
  assert.ok(queries.every(t=>reply.trails.some(u=>u.query===t.query && u.url && u.evidence)));
  assert.deepEqual(visits,[0,2,1,3,4].map(work));
  assert.equal(reply.stats.verified,4);
  assert.equal(reply.stats.rounds,3);
  assert.equal(hops.length,4);
  assert.deepEqual(hops.map(h=>h.fromUrl),[0,0,0,1].map(work));
  assert.deepEqual(hops.map(h=>h.depth),[1,1,1,2]);
  assert.ok(hops.every(h=>h.status==="hit" && h.via==="page" && !h.query));
  assert.equal(reviews[1].observation.series,2);
  assert.equal(reviews[1].observation.linked,3);
  assert.equal(reviews[1].pages[0].fromRelation,"series");
  assert.ok(reviews.every(r=>r.pages.every(p=>!p.related)));
});

test("旧页面跳转、域外导航、登录、隐私保护和用户排除均不能成为样本或继续跳转",async()=>{
  const bad="https://attacker.example/post/file";
  const {visits,reply,hops}=await run({input:{text:"只查抖音上的其他评论 "+work(0)},lessons:[{decision:"exclude",url:work(7)}],pages:{
    [work(0)]:{related:[related(1),related(2),related(3),related(7),related(8,"series",{title:"曝光身份证原件"}),
      related(9,"series",{url:"https://so.douyin.com/video/897623450001"}),
      related(10,"series",{url:work(10)+"?token=private"}),{url:bad,relation:"recommendation"}]},
    [work(1)]:{url:work(0),related:[related(4)]},
    [work(2)]:{status:"restricted",privacy:true,reason:"已拦截"},
    [work(3)]:{url:bad,related:[related(5)]}
  }});
  assert.deepEqual(visits,[0,1,2,3].map(work));
  assert.deepEqual(hops.map(h=>h.status),["miss","restricted"]);
  assert.ok(!JSON.stringify(reply).includes(work(2)));
  assert.doesNotMatch(JSON.stringify(reply),/attacker|身份证原件|token=private/);
  assert.equal(reply.stats.verified,0);
});

test("已读站外转述只能沿原作引用回到目标作品，不能采信推荐栏",async()=>{
  const report="https://news.example/arts/feature";
  const {visits,reply,hops}=await run({input:{text:"在抖音查查这篇报道中的其他类似评论 "+report},
    pages:{[report]:{related:[related(1,"recommendation"),related(2,"reference")]}},
    assess:p=>p.url===report?{...found(p),surface:"article",relation:"repost",matchKind:"repost",isOriginal:false}:found(p)});
  assert.deepEqual(visits,[report,work(2)]);
  assert.equal(hops[0].fromUrl,report);
  assert.equal(hops[0].relation,"reference");
  assert.equal(reply.stats.verified,1);
});

test("主动带回的候选需要重读原文，只有存在真实关联时显示出处，未评估及入口作品均不计新增",async()=>{
  const {reply,visits,hops}=await run({input:{text:"沿这轮材料继续查找类似评论",useBrowserReport:true,
    browserEvidence:[{url:work(0),text:"未核实文字",related:[related(1)]}],
    browserCandidates:[{url:work(2),title:"候选原话不能作为证据"},{url:work(1)},{url:work(8),title:"私信获取"}]},
    assess:p=>p.url===work(2)?undefined:found(p)});
  assert.deepEqual(visits,[1,0,2].map(work));
  assert.equal(reply.stats.verified,1);
  assert.ok(hops.some(h=>h.via==="browser" && h.fromUrl===work(0) && h.url===work(1)));
  assert.ok(hops.some(h=>h.via==="candidate" && !h.fromUrl && h.url===work(2) && h.status==="failed"));
  assert.doesNotMatch(JSON.stringify(reply),/候选原话不能作为证据|未核实文字/);
});

test("仅动态加载时用作品线索检索并限一次新作品，遇到登录验证或访问限制时不重访该站",async()=>{
  for(const [dynamicOnly,reason] of [[true,"动态加载"],[false,"请先登录"],[false,"验证"],[false,"HTTP 403"],[false,"HTTP 429"]]) {
    const {visits,queries,hops,reply}=await run({input:{text:"只查抖音上的其他评论 "+work(0)},plan:{workContext:context},
      pages:{[work(0)]:{status:"restricted",reason,dynamicOnly,related:[related(7)]}},
      search:()=>[work(0),work(1),work(2)]});
    assert.ok(queries.length && queries.every(t=>t.round>=2 && t.query.startsWith("site:douyin.com ")),JSON.stringify(queries));
    assert.ok(queries.some(t=>t.query.includes("城市速写")));
    assert.deepEqual(visits,dynamicOnly?[work(0),work(1)]:[work(0)]);
    assert.equal(reply.stats.verified,Number(dynamicOnly));
    if (dynamicOnly) assert.ok(hops[0].via==="search" && !hops[0].fromUrl && hops[0].query);
    else assert.deepEqual(hops,[]);
  }
});

test("同轮分批读取时重新检查站点权限，遇到登录限制时停止，动态加载只补读一个不同作品",async()=>{
  for (const dynamicOnly of [false,true]) {
    const {visits,hops,reply}=await run({input:{text:"只在抖音找找其他类似评论 "+work(0)},
      plan:{queries:["城市速写 装订"]},search:()=>[1,2,3,4,5].map(work),
      inspect:({url})=>({url,status:"restricted",dynamicOnly,reason:dynamicOnly?"动态加载":"请先登录"})});
    // The first three requests are already in flight when the restriction becomes known.
    const expected=(dynamicOnly?[0,1,2,3]:[0,1,2]).map(work);
    assert.deepEqual(visits,expected);
    assert.deepEqual(hops.map(h=>h.url),expected.slice(1));
    assert.ok(hops.every(h=>h.round===1 && h.status==="restricted"));
    assert.deepEqual(reply.checks.filter(c=>c.stage==="inspect").map(c=>c.query),expected);
    assert.equal(reply.stats.verified,0);
  }
});

test("同域音乐页不挤占作品核查名额，明确的歌曲请求及用户给定的入口仍保留",async()=>{
  const album="https://www.douyin.com/qishui/playlist/7654321";
  const tracks=[album,"https://www.douyin.com/qishui/song/7654322","https://music.douyin.com/qishui/share/track?track_id=7654323",
    "https://www.douyin.com/music/7654324"];
  const plan={queries:["城市速写 装订"]};
  const mixed=await run({plan,search:()=>[...tracks,work(1)]});
  assert.deepEqual(mixed.visits,[work(0),work(1)]);
  const only=await run({plan,search:()=>tracks});
  assert.ok(only.reply.checks.some(c=>c.stage==="search" && c.status==="miss" && c.reason.includes("音乐页面")));
  assert.ok(only.visits.every(url=>url===work(0)));
  const seed=await run({input:{text:"查查其他类似内容 "+album},plan});
  assert.ok(seed.visits.includes(album));
  const wanted=await run({input:{text:"在抖音找找其他类似歌曲的评论 "+work(0)},plan,search:()=>[tracks[1]]});
  assert.ok(wanted.visits.includes(tracks[1]));
});

test("不看评论时忽略评论链接，正文只保留真实关联线索，禁网、精查、溯源不扩展相关作品",async()=>{
  const pages={[work(0)]:{related:[related(1,"comment"),related(2,"recommendation")]}};
  const bodyOnly=await run({input:{text:"找找其他表达，不看评论 "+work(0)},pages});
  assert.deepEqual(bodyOnly.visits,[work(0),work(2)]);
  for(const input of [{web:false},{text:"查原帖出处 "+work(0)},{text:"在抖音搜‘书店的工作日常’"}]) {
    const {visits,hops,queries}=await run({input,pages,plan:{workContext:context}});
    assert.ok(!visits.includes(work(1)) && !visits.includes(work(2)));
    assert.deepEqual(hops,[]);
    assert.deepEqual(queries,[]);
  }
});

test("仅有候选链接的站内追查仍可启动，须用户选择且保留模型的禁查决定",async()=>{
  const {followupText}=require("../functions/expandAgent/browser");
  const input={text:followupText,useBrowserReport:true,browserEvidence:[],browserCandidates:[{url:work(3)}]};
  const {reply,visits,hops}=await run({input});
  assert.equal(reply.investigation.intent,"explore");
  assert.deepEqual(visits,[work(3)]);
  assert.equal(hops[0].via,"candidate");
  assert.equal(hops[0].fromUrl,undefined);
  assert.equal(reply.stats.verified,1);
  for (const options of [{input:{...input,useBrowserReport:false}},{input,plan:{needsSearch:false,summary:"只对照材料"}}]) {
    const stopped=await run(options);
    assert.deepEqual(stopped.visits,[]);
  }
});

test("模拟真实原页解析到核实，排除脚本和账号，站外重定向在请求之前停止",async()=>{
  const {createInspector}=require("../functions/expandAgent/inspect");
  const {Readable}=require("node:stream");
  const requests=[];
  const inspect=createInspector({lookup:async()=>[{address:"93.184.216.34",family:4}],request:async url=>{
    requests.push(url.href);
    const markup=url.href===work(0)?
      '<section class="series"><a href="'+work(1)+'">下一集</a><a href="'+work(2)+'">另一集</a>'+
      '<a href="/user/321">播主</a><script><a href="'+work(3)+'">未显示</a></script></section>':"";
    const source='<article><p>'+body+'</p><div class="comments-list">'+quote+'</div>'+markup+'</article>';
    const result=Readable.from([Buffer.from(source)]);
    result.statusCode=url.href===work(2)?302:200;
    result.headers={"content-type":"text/html",location:"https://another.example/redirect"};
    return result;
  }});
  const {hops,reply}=await run({input:{text:"只在抖音找其他评论 "+work(0)},inspect});
  assert.deepEqual(requests,[work(0),work(1),work(2)]);
  assert.equal(reply.stats.verified,1);
  assert.deepEqual(hops.map(h=>h.status),["hit","restricted"]);
  assert.ok(hops.every(h=>h.fromUrl===work(0)));
});

test("多条搬运中的相同正文不重复扩展，弱推荐不能越过核实门槛",async()=>{
  const {visits,reply,hops}=await run({pages:{
    [work(0)]:{related:[related(1),related(2),related(3,"recommendation")]},
    [work(1)]:{contentHash:"same",related:[related(4)]},
    [work(2)]:{contentHash:"same",related:[related(5)]},
    [work(3)]:{related:[related(6)]}},
    assess:p=>p.url===work(3)?{...found(p),matchKind:"topic_only",relation:"unrelated"}:found(p)});
  assert.deepEqual(visits,[0,1,2,3,4].map(work));
  assert.equal(reply.stats.verified,2);
  assert.equal(reply.stats.duplicates,1);
  assert.equal(hops.find(h=>h.url===work(2)).status,"miss");
  assert.equal(hops.find(h=>h.url===work(3)).status,"miss");
  assert.ok(visits.length<=reply.investigation.budget.pages);
});
