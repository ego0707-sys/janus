"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {investigate}=require("../functions/expandAgent/investigate");

const scene="河滨书屋夜市";
const original="带一本书换一朵花";
const lines=["把纸船停进月光里","把旧钟藏进清晨里","把晚霞缝进书页里","把小桥画进信封里"];
const caption=lines.join("\n");
const page=n=>"https://news.example/arts/"+n;
const work=n=>"https://weibo.com/123456/"+n;
const photo=n=>{
  const data=Buffer.from("synthetic image "+n);
  return {image:"data:image/png;base64,"+data.toString("base64"),
    imageUrl:"https://cdn.example/p-"+n+".png",imageHash:createHash("sha256").update(data).digest("hex")};
};
const article=scene+"，海报写着“"+original+"”。";
const primary={...photo(1),title:scene+"的改图",text:article};
const seed={id:"A1",title:"微博作品页"+scene+"「"+original+"」",quote:"作品文案「"+original+"」",lookupPlatform:"微博"};
const finding=(url,fields={})=>({url,surface:"article",relation:"unknown",matchKind:"unknown",
  eventKey:"",imageText:caption,isOriginal:false,reason:"原文与配图有同一场景",...fields});
async function run({input={},history=[],search,inspect,assess,read,imageSearch,deadlineMs}={}) {
  const queries=[],visits=[],reviews=[];
  const opts={text:"找找其他话术",images:[photo(0).image],clueIds:["A1"],discovery:true,web:true,autoSearch:true,...input};
  const reply=await investigate({input:opts,history,catalog:[seed],deadlineMs,tools:{
    imageSearch,
    plan:async()=>({focus:scene,needsSearch:true,targetPlatforms:["微博"],queries:[scene+" 评论",scene+" 现场",scene+" 插画"]}),
    search:async args=>{
      queries.push(args);
      const results=search?search(args):args.round===1?[{url:page(1)}]:[];
      return {status:"ok",results};
    },
    inspect:async args=>{
      visits.push(args);
      return {url:args.url,status:"ok",...(inspect?inspect(args):primary)};
    },
    assess:async args=>assess?assess(args):{findings:args.pages.map(p=>finding(p.url)),queries:[]},
    readPicture:async args=>{
      reviews.push(args);
      return {status:"ok",...(read?read(args):{imageText:caption})};
    }
  }});
  return {reply,queries,visits,reviews,precise:reply.trails?.filter(t=>t.precision) || []};
}

test("有事件正文、原话及二次逐行一致的配图可精查一行，原图绑定、出处和待核状态不变",async()=>{
  for (const partial of [true,false]) {
    const {reply,queries,precise}=await run({read:()=>({imageText:caption,incomplete:partial})});
    assert.equal(precise.length,1);
    const task=precise[0];
    assert.ok(lines.includes(task.evidence));
    assert.equal(task.query,"site:weibo.com "+task.evidence);
    assert.equal(queries.filter(q=>q.query.includes(task.evidence)).length,1);
    assert.equal(task.url,page(1));
    assert.equal(task.imageHash,primary.imageHash);
    const s=reply.sources[0];
    assert.equal(s.kind,"pending");
    assert.equal(s.evidenceImage,primary.image);
    assert.equal(s.verified,false);
    assert.deepEqual(reply.highlights,[{sourceIndex:0,pictureIndex:0,text:caption,kind:"image"}]);
    assert.equal(s.highlight,caption);
    assert.equal(s.highlightPictureIndex,0);
    assert.equal(s.reviewStatus,partial?"partial":"agreement");
    assert.equal(reply.stats.verified+reply.stats.traced,0);
    assert.equal(!!reply.expressionLeads,!partial);
    assert.match(reply.text,partial?/仅部分行一致/:/两次核读一致/);
  }
});

test("原句检索的第二篇回应报道在次轮补读，首轮偏题或其他站点受限不丢失可用线索",async()=>{
  const start="https://source.example/start", travel="https://tour.example/post";
  const alternative="https://another.example/response";
  const headline="评论区热议“"+original+"”";
  for (const blocked of [false,true]) {
    const {visits,reply,precise,reviews}=await run({
      input:{text:"找找其他话术 "+start,model:"deepseek",searchableImageIndexes:[0]},
      imageSearch:async()=>({status:"ok",results:[{url:travel,title:"沿河旅行"}]}),
      search:({query,round})=>round!==1?[]:query.includes(original)?
        [page(1),page(2),page(3),alternative,page(5),page(6),page(7),page(8)]
          .map(url=>({url,title:url===page(1)||url===alternative?headline:"同行报道"})):
        [1,2,3,4,5].map(n=>({url:work(n),title:scene})),
      inspect:({url})=>url===alternative?{...primary,title:headline,additionalImages:[photo(2)]}:
        blocked || url.startsWith("https://weibo.com")?{status:"restricted",reason:"请登录"}:
          url===start?{status:"failed",reason:"超时"}:{title:headline,text:"无关游记"},
      assess:({pages})=>({queries:[],findings:pages.map(p=>finding(p.url,{relation:"unrelated",matchKind:"topic_only",imageText:""}))}),
      read:({image})=>({imageText:image===primary.image?original:caption,change:"caption"})
    });
    const check=reply.checks.find(c=>c.query===alternative);
    assert.equal(check?.round,2,JSON.stringify(visits.map(v=>v.url)));
    assert.equal(visits.filter(v=>v.url===alternative).length,1);
    assert.ok(reply.investigation.steps.some(s=>s.round===2 && s.action==="sample" && /首轮标题/.test(s.reason)));
    assert.equal(reviews.find(r=>r.verify)?.image,photo(2).image);
    assert.equal(precise[0]?.url,alternative);
    assert.equal(reply.highlights[0]?.text,caption);
    assert.ok(visits.length<=12 && reply.stats.searches<=8);
    assert.equal(reply.stats.verified,0);
  }
});

test("附图单独核读，强配字排在已核短评论和原图前，正文和图片不会串引",async()=>{
  const text="纸船从第一排座位出发";
  const comment="明年还会把桥画进书页吗";
  const {reply,reviews}=await run({
    search:({round})=>round===1?[{url:work(1)},{url:page(1)}]:[],
    inspect:({url})=>url===work(1)?{title:"一段采访",text,comments:comment}:
      {...primary,additionalImages:[photo(2)]},
    assess:({pages})=>({queries:[],findings:pages.map(p=>p.url===work(1)?finding(p.url,
      {surface:"work",matchKind:"same",relation:"same_method",evidence:text,eventKey:"独立采访",isOriginal:true,
        commentEvidence:comment,imageText:""}):finding(p.url,{imageText:original}))}),
    read:({image})=>({imageText:image===primary.image?original:caption,change:"caption"})
  });
  assert.equal(reviews.filter(r=>r.verify).length,1);
  assert.equal(reviews.find(r=>r.verify).image,photo(2).image);
  assert.deepEqual(reply.highlights.map(h=>h.kind),["image","comment"]);
  const h=reply.highlights[0],s=reply.sources[h.sourceIndex];
  assert.equal(h.sourceIndex,1);
  assert.equal(h.text,caption);
  assert.equal(s.url,page(1));
  assert.equal(s.evidenceImage,photo(2).image);
  assert.equal(s.imageHash,photo(2).imageHash);
  assert.equal(s.extraPictures[0].image,primary.image);
  assert.ok(!s.evidence.includes(original));
  assert.equal(reply.sources[0].highlight,comment);
  assert.equal(reply.stats.verified,1);
});

test("不以未确认配字、原图、已知材料、被排除来源、禁图或过期目录触发精查",async()=>{
  const scenarios=[
    {read:()=>({imageText:lines[0]+"\n一行完全不同的字"})},
    {read:()=>({imageText:"完全不同的读图结果"})},
    {inspect:()=>({...primary,imageHash:"a".repeat(64)})},
    {inspect:()=>({...primary,...photo(0)})},
    {input:{browserTextOnly:true}},
    {input:{catalogSnapshotOnly:true}},
    {input:{lessons:[{decision:"exclude",url:page(1)}]}},
    {input:{text:"找找其他话术，只限微博"}},
    {input:{text:"找找其他话术，不看报道"}},
    {history:[{role:"reply",sources:[{url:page(2),imageHash:primary.imageHash,imageText:caption}]}]},
    {assess:({pages})=>({queries:[],findings:pages.map(p=>finding(p.url,{imageText:original}))}),read:()=>({imageText:original})}
  ];
  for (const [i,options] of scenarios.entries()) {
    const {reply,precise}=await run(options);
    assert.deepEqual(precise,[],"precision "+i);
    assert.deepEqual(reply.highlights,[],"display "+i);
  }
});

test("首批优先打开有事件依据的改图提示，读图优先选择具体配字而非笼统赞美",async()=>{
  const urls=[1,2,3,4,5,6].map(page);
  const generic="这是一次非常精彩的活动";
  const {reply,visits,reviews}=await run({
    search:({round})=>round===1?urls.map((url,i)=>({url,title:scene+(i===5?"插画改图":"现场")})):[],
    inspect:({url})=>({...primary,...photo(urls.indexOf(url)+1),title:scene}),
    assess:({pages})=>({queries:[],findings:pages.map(p=>finding(p.url,{imageText:p.url===urls.at(-1)?caption:generic}))})
  });
  assert.ok(visits.slice(0,5).some(c=>c.url===urls.at(-1)));
  assert.deepEqual(reviews.map(r=>r.image),[photo(6).image]);
  assert.equal(reply.highlights[0].text,caption);
  assert.equal(reply.sources[reply.highlights[0].sourceIndex].url,urls.at(-1));
  assert.equal(reply.sources[reply.highlights[0].sourceIndex].evidenceImage,photo(6).image);
});

test("末轮才出现完整证据时只延长一次精查，8 词 12 页封顶，已读内容不重复检索",async()=>{
  const {reply,precise,queries,visits}=await run({
    search:({round})=>Array.from({length:6},(_,i)=>({url:round===4?work(i):page(round*10+i)})),
    inspect:({url})=>url===page(30)?primary:{title:scene,text:article},
    assess:({round,pages})=>({queries:["替代入口"+round,"换个方向"+round,"追查现场"+round],
      leads:pages.length?[{kind:"scene",url:pages[0].url,query:scene+" 其他作品 "+round,evidence:article,hypothesis:"查询同场作品"}]:[],
      findings:pages.map(p=>p.url===page(30)?finding(p.url):finding(p.url,
        {relation:"repost",matchKind:"repost",imageText:"",evidence:article,eventKey:"旧报道"}))})
  });
  assert.deepEqual(precise.map(t=>t.round),[4]);
  assert.equal(queries.filter(q=>q.round===4).length,1);
  assert.ok(visits.some(c=>c.url===work(0)));
  assert.ok(queries.length<=8 && visits.length<=12);
  assert.equal(reply.stats.rounds,4);
  assert.equal(reply.investigation.budget.rounds,4);
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.highlights[0].text,caption);
});

test("查评论只读到重复的作品名时留核查记录，有同页评论、正文线索或受限的页面分别保留",async()=>{
  const title="城市艺术周木偶剧展播";
  const evidence="展览的最后一场演出邀请观众一起配音";
  const quote="下一次我想替木偶讲一段外婆的故事";
  const {reply}=await run({input:{text:"找找其他评论区互动",images:[],clueIds:[]},
    search:({round})=>round===1?[1,2,3,4].map(n=>({url:work(n)})):[],
    inspect:({url})=>url===work(4)?{status:"restricted",reason:"登录后可读"}:
      {title:title+" - 剧场",text:url===work(3)?evidence:title,comments:url===work(2)?quote:""},
    assess:({pages})=>({queries:[],findings:pages.map(p=>finding(p.url,{surface:"work",evidence:p.text,
      reason:"作品原文仍待复核",commentEvidence:p.comments,imageText:""}))})});
  assert.equal(reply.stats.verified,0);
  assert.ok(!reply.sources.some(s=>s.url===work(1)));
  assert.ok(reply.checks.some(c=>c.query===work(1) && c.status==="miss" && /评论原话/.test(c.reason)));
  assert.ok(reply.sources.some(s=>s.url===work(2) && s.evidence.includes(quote)));
  assert.ok(reply.sources.some(s=>s.url===work(3) && s.evidence.includes(evidence)));
  assert.ok(reply.checks.some(c=>c.query===work(4) && c.status==="restricted"));
});

test("报道中只有旧原话或局部画面说明加泛赞时不列为新配字，具体新配字仍可追查",async()=>{
  const neutral="社区手工艺人集市开张\n真的好热闹呀";
  for (const [words,keep] of [[neutral,false],[original,false],[caption,true]]) {
    const {reply}=await run({
      inspect:()=>({...primary,additionalImages:[photo(2)]}),
      assess:({pages})=>({queries:[],findings:pages.map(p=>finding(p.url,{evidence:article,imageText:original}))}),
      read:({image,verify})=>({imageText:image===primary.image?original:words,change:"caption",incomplete:!!verify})
    });
    assert.equal(reply.stats.pending,Number(keep),words);
    assert.equal(reply.stats.verified,0);
    if(keep) assert.equal(reply.highlights[0].text,caption);
    else {
      assert.deepEqual(reply.highlights,[]);
      assert.ok(reply.checks.some(c=>c.query===page(1) && c.status==="miss"));
      assert.doesNotMatch(reply.text,/社区手工艺人/);
    }
  }
});
