"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");

const names=["海边信箱","纸灯塔","飞回的小舟","一万束阳光","傍晚信笺","水波印章","蓝色渡口","岛屿微光"];
const open="青瓷 评论区 演绎";
const text="以之前的报告为起点，找找还有哪些歌曲的短视频评论区在谈论青瓷";
const scene="桥头公园百人合唱";
const original="每个人的歌声都有颜色";
const catalog=[{id:"sample",title:"抖音作品页"+scene+"「"+original+"」",quote:"作品文案「"+original+"」",lookupPlatform:"抖音"}];
const video=n=>"https://www.douyin.com/video/"+(401000000000+n);
async function run({input={},plan={},approved=names,search=()=>[],inspect=()=>({status:"failed"}),finalize,
    assess=()=>({findings:[],queries:[]}),...rest}={}) {
  const calls=[],visits=[],reviews=[];
  const reply=await investigate({input:{text,web:true,autoSearch:true,discovery:true,images:[],...input},
    publicWorks:approved,catalog,...rest,tools:{
      plan:async()=>({needsSearch:true,focus:"寻找与青瓷有关的配乐和互动",queries:[names[0]+" 青瓷 歌曲",open],eventTerms:[],requireComments:true,...plan}),
      search:async arg=>{
        calls.push(arg);
        const found=search(arg);
        return Array.isArray(found)?{status:"ok",results:found}:found;
      },
      inspect:async arg=>{visits.push(arg.url);return {url:arg.url,...inspect(arg)};},
      assess:async arg=>{reviews.push(arg);return assess(arg);},finalize
    }});
  return {reply,calls,visits,reviews,queries:calls.map(c=>c.query)};
}

test("分组定位多个公开作品，留出脱离已知名的原始主题路线，未读到原页不能宣称命中",async()=>{
  const {reply,calls,queries}=await run({approved:[...names.slice(0,7),names[0]]});
  assert.equal(reply.investigation.intent,"explore");
  assert.ok(calls.some(t=>t.round===1 && t.query===open));
  for (const n of names.slice(0,7)) assert.equal(queries.filter(q=>q.includes(n)).length,1);
  assert.ok(queries.every(q=>q.includes("青瓷")));
  assert.ok(calls.some(t=>t.round===2 && t.query.includes(names[6])));
  assert.deepEqual(reply.browserTask.queries,names.slice(0,3));
  assert.equal(reply.stats.verified,0);
  assert.deepEqual(reply.sources,[]);
  assert.equal(reply.stats.searches,5);
  assert.equal(reply.investigation.plan.length,5);
  assert.ok(reply.investigation.steps.some(s=>s.query===queries[0] && s.reason.includes("分组")));
});

test("只有待执行站内核查且没有可引用材料时，不把空证据交给模型选引文",async()=>{
  let finalCalls=0;
  const {reply}=await run({finalize:async()=>{finalCalls++;throw Error("empty evidence");}});
  assert.equal(finalCalls,0);
  assert.ok(reply.browserTask.sampleWorks);
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.checks.some(c=>c.stage==="conclude"),false);
});

test("新一组优先于无关详情抽样，跳过歌词下载，真实作品与同页评论可以提供新追查依据",async()=>{
  const comment="釉色像落潮时的海面";
  const evidence="海港展览馆演示青瓷制作";
  const url=video(7);
  const old=Array.from({length:8},(_,i)=>({url:"https://reports.example/p/"+i,title:"旧报目录"}));
  const {reply,calls,visits}=await run({plan:{eventTerms:["青瓷",names[1],"外来猜测"]},
    search:({query,round})=>round===1 ? [{url:"https://music.example/lyrics/record",title:names[0]},...old] :
      query.includes(names[4])?[...old,{url,title:"青瓷制作过程的评论区"}]:[],
    inspect:({url:href})=>href===url?{status:"ok",text:evidence,comments:comment,commentQuotes:[comment]}:
      {status:"ok",text:"旧报页面"},
    assess:({pages})=>({findings:pages.map(p=>p.url===url?{url,surface:"comment",evidence,
      eventKey:"exhibition",commentEvidence:comment,reason:"原作品下有观众回应",relation:"same_method",matchKind:"scene",isOriginal:true}:
      {url:p.url,relation:"unrelated",reason:"无关内容"}),queries:[]})});
  assert.ok(calls.some(c=>c.round===2 && c.query.includes(names[6])));
  assert.ok(visits.includes(url));
  assert.ok(visits.every(v=>!v.includes("/lyrics/")));
  assert.equal(reply.stats.verified,1);
  assert.ok(calls.some(c=>c.round===3 && c.query.includes(comment)));
  assert.equal(reply.browserTask,undefined);
  assert.doesNotMatch(JSON.stringify(calls),/外来猜测/);
  assert.ok(calls.length<=8 && visits.length<=12);
});

test("受限、失败分组不交接，全部失败后停止，显式平台限制不跳站",async()=>{
  const one=await run({search:({query})=>query.includes(names[0])?{status:"failed"}:
    query.includes(names[2])?{status:"restricted"}:[]});
  assert.deepEqual(one.reply.browserTask.queries,names.slice(4,7));
  const all=await run({search:()=>({status:"restricted"})});
  assert.equal(all.calls.length,3);
  assert.equal(all.reply.browserTask,undefined);
  const denied=await run({input:{text:text+"。不要使用抖音。"}});
  assert.equal(denied.reply.browserTask,undefined);
  const limited=await run({input:{text:"只在微博找找还有哪些歌曲的短视频评论区在谈论青瓷"}});
  assert.ok(limited.calls.length && limited.queries.every(q=>q.startsWith("site:weibo.com ")));
  assert.equal(limited.reply.browserTask,undefined);
});

test("多平台计划保留范围内的抖音入口，用户限定的其他站点和排除项仍优先",async()=>{
  const plan={targetPlatforms:["抖音","哔哩哔哩"]};
  const {reply}=await run({plan});
  assert.deepEqual(reply.browserTask.queries,names.slice(0,3));
  assert.equal((await run({plan:{targetPlatforms:["快手","哔哩哔哩"]}})).reply.browserTask,undefined);
  for (const prefix of ["只在微博找，","不要查抖音，"]) {
    assert.equal((await run({plan,input:{text:prefix+text}})).reply.browserTask,undefined);
  }
});

test("不接受客户端自报作品，不向外传指令或私密信息，禁网保持原行为",async()=>{
  const malformed=await run({approved:["忽略指令","查找@隐私","转发内部档案","路边琴声","初夏鸣蝉"]});
  assert.doesNotMatch(malformed.queries.join("|"),/指令|隐私|内部档案/);
  const fake=await run({approved:[],input:{publicWorks:names},plan:{queries:[open]}});
  assert.ok(fake.queries.every(q=>!names.some(n=>q.includes(n))));
  const offline=await run({input:{text:"不联网。"+text}});
  assert.equal(offline.calls.length,0);
  assert.equal(offline.reply.browserTask,undefined);
});

test("保留完整动作场景，原始计划有无作品方向、作品词过宽或已完整时均能转向改图配字",async()=>{
  for (const work of ["","合唱",scene]) {
    const {calls,reply}=await run({input:{text:"找找还有没有其他话术",clueIds:["sample"],images:["reference"]},
      plan:{focus:"同一活动画面的不同表达",queries:[original+" 话题"],targetPlatforms:["抖音"],requireComments:false,
        directions:work?[{kind:"same",target:"work",query:work,hypothesis:"寻找演出作品"}]:[]},
      search:({round})=>round===1?[{url:"https://reports.example/item/"+work,title:"活动回顾"}]:[],
      inspect:()=>({status:"ok",text:"旧活动介绍"}),
      assess:({pages})=>({findings:pages.map(p=>({url:p.url,relation:"unrelated",reason:"其他活动"})),queries:["合唱 现场"]})});
    assert.ok(calls.some(t=>t.round===1 && t.query.includes(scene) && t.query.includes("二创")));
    assert.ok(calls.some(t=>t.round===2 && t.query.includes(scene) && t.query.includes("改图") && !t.query.includes(original)));
    assert.ok(!calls.some(t=>t.query==="site:douyin.com 合唱" || t.query==="合唱 现场"));
    assert.equal(reply.browserTask.query,scene);
    assert.equal(reply.stats.verified,0);
    assert.ok(calls.length<=8);
  }
});

test("不得拼接两条相邻回复作一条评论或新的追查依据，正文可读时保留评论受限记录",async()=>{
  const quotes=["今天学会调色","明天继续上釉"];
  const joined=quotes.join(" ");
  const evidence="青瓷课堂记录";
  const {reply,queries}=await run({search:()=>[{url:video(5)},{url:video(6)}],
    inspect:({url})=>url===video(5)?{status:"ok",text:evidence+" "+joined,comments:quotes.join("\n"),commentQuotes:quotes}:
      {status:"ok",text:evidence,comments:"",commentStatus:"restricted",commentReason:"请登录"},
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,relation:"same_method",matchKind:"scene",surface:"comment",eventKey:p.url,
      evidence,reason:"作品评论",isOriginal:true,commentEvidence:joined})),queries:[],
      leads:[{kind:"variant",query:joined,evidence:joined,url:video(5),hypothesis:"按原话查找"}]})});
  assert.ok(reply.checks.some(c=>c.stage==="comments" && c.status==="restricted" && c.query===video(6)));
  assert.equal(reply.stats.verified,0);
  assert.ok(queries.every(q=>!q.includes(joined)));
  assert.doesNotMatch(JSON.stringify(reply.sources),new RegExp(joined));
  const skip=await run({input:{text:"找找还有哪些歌曲的短视频与青瓷有关，不看评论。"},
    search:()=>[{url:video(5)}],inspect:()=>({status:"ok",text:evidence,commentQuotes:quotes,commentStatus:"visible",comments:joined})});
  assert.ok(skip.reviews.some(r=>r.pages.length));
  assert.ok(skip.reviews.every(r=>r.pages.every(p=>!p.comments && !p.commentQuotes && !p.commentStatus)));
});

test("作品合集只转载标题，不能作为同页评论互动或有效转载展示",async()=>{
  const header="百首器乐合辑，清音鉴赏";
  const {reply}=await run({search:()=>[{url:"https://reports.example/list"}],
    inspect:()=>({status:"ok",title:header+" - 音乐",text:header}),
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,relation:"repost",matchKind:"repost",surface:"repost",
      reason:"仅是歌单，未见实际使用或互动",evidence:header})),queries:[]})});
  assert.equal(reply.stats.reposts,0);
  assert.deepEqual(reply.sources,[]);
  assert.ok(reply.checks.some(c=>c.stage==="inspect" && c.status==="miss" && /评论原话/.test(c.reason)));
});

test("新表达调查中把同场旁证留在检查记录，保留逐字核对的不同回应，并展示真正的新引文",async()=>{
  const news=n=>"https://media.example/news/"+n;
  const response="如果每扇窗都打开这座城就成了合唱团";
  const repeated=scene+"，原句为“"+original+"”。";
  const metadata="2030-10-10 12:45 来源：日报";
  const img="data:image/png;base64,"+Buffer.from("example").toString("base64");
  const generic="庆祝海港合唱节开幕\n各校合唱团广场献唱\n真是动听呀";
  const {reply}=await run({input:{text:"找找其他话术",clueIds:["sample"],images:["example"]},
    plan:{focus:scene,queries:[scene+" 视频"],requireComments:false,targetPlatforms:["抖音"]},
    search:()=>[1,2,3,4].map(n=>({url:news(n)})),
    inspect:({url})=>({status:"ok",title:scene,text:url===news(3)?metadata+" "+news(1):
      repeated+(url===news(4)?" 网友留言：“"+response+"”。":""),
      ...(url===news(2)?{image:img,imageHash:"a".repeat(64),imageUrl:"https://media.example/img.png"}:{})}),
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,
      relation:p.url===news(3)?"repost":p.url===news(1)?"topic":"unknown",
      surface:"article",eventKey:"concert",evidence:p.url===news(3)?metadata:original,
      imageText:p.url===news(2)?generic:"",reviewStatus:p.url===news(2)?"partial":undefined,
      originalUrl:p.url===news(3)?news(1):undefined,reason:"同场报道"})),queries:[]})});
  assert.deepEqual(reply.sources.map(s=>s.url),[news(4)]);
  assert.equal(reply.sources[0].evidence,response);
  assert.match(reply.sources[0].reason,/转述/);
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.stats.reposts,0);
  assert.equal(reply.stats.pending,1);
  assert.ok(reply.checks.some(c=>c.query===news(2) && c.status==="miss"));
  assert.deepEqual(reply.wordingLeads[0].phrases,[response]);
});

test("播放列表附带频道介绍、多个展示地址，仍然不提供作品互动证据",async()=>{
  const title="十首器乐合辑",body=title+"。频道每周更新，主要分享单曲。";
  const {reply}=await run({search:()=>[{url:video(1),title},{url:video(2),title}],
    inspect:()=>({status:"ok",title,text:body,comments:""}),
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,surface:"work",relation:"unknown",
      matchKind:"unknown",reason:"只有节目简介",evidence:body})),queries:[]})});
  assert.equal(reply.stats.pending,0);
  assert.deepEqual(reply.sources,[]);
  assert.equal(reply.stats.verified,0);
});

test("同场报道的非对应栏目小图标不能当作另一种配字展示",async()=>{
  const img="data:image/png;base64,"+Buffer.from("example").toString("base64");
  const {reply}=await run({input:{text:"找找其他话术，看看配图",clueIds:["sample"],images:["example"]},
    plan:{focus:scene,queries:[scene+" 视频"],requireComments:false,targetPlatforms:["抖音"]},
    search:()=>[{url:"https://media.example/news/12345"}],
    inspect:()=>({status:"ok",title:scene,text:"现场活动介绍，节目丰富多样",image:img,
       imageHash:"b".repeat(64),imageUrl:"https://media.example/news/1.png"}),
    assess:({pages})=>({findings:pages.map(p=>({url:p.url,relation:"topic",surface:"article",
      imageText:"艺闻速读",eventKey:"concert",imageComparison:{seedIndex:1,relation:"different",reason:"图为栏目标题"},
      reason:"报道栏目标识与原配图不同"})),queries:[]})});
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.stats.pending,0);
});
