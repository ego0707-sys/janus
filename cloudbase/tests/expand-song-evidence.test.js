"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {Readable}=require("node:stream");
const {database}=require("./memory-db");
const {createStore}=require("../functions/expandAgent/store");
const {createInspector}=require("../functions/expandAgent/inspect");
const {publicComments}=require("../functions/expandAgent/public-comments");
const {investigate}=require("../functions/expandAgent/investigate");

const input={text:"从民谣歌曲评论区谈到星砂窑的样本出发，查查还有哪些歌曲用于类似短视频，提供原页和评论证据。",
  clueIds:[],images:[],model:"test",autoSearch:true,web:true,discovery:true};
const song="小灯笼渡月",label="发现《"+song+"》",quote="星砂窑的釉面为什么能映出月光?";
const video=id=>"https://www.bilibili.com/video/"+id+"/";
const ok=data=>({status:"ok",data:{code:0,data}});

// Only the transport and model are simulated. Use the same page parser,
// public reply reader, evidence checks and history path as an actual request.
async function run({id="BV1W2m3t4x51",duration=38,message=quote,card=true,
  inline=false,restricted=false,privateWork=false,context={input}}={}) {
  const url=video(id),title="窑口手记《"+song+"》",evaluated=[];
  const block='<div class="bgm-tag"><div class="tag-link bgm-link">'+label+'</div></div>';
  const html='<meta property="og:url" content="'+url+'"><div class="left-container">'+
    '<h1 class="video-title">'+title+'</h1>'+(card?block:"")+'</div>';
  const inspect=createInspector({
    lookup:async()=>[{address:"93.184.216.34",family:4}],
    request:async()=>Object.assign(Readable.from([Buffer.from(html)]),
      {statusCode:200,headers:{"content-type":"text/html"}})
  });
  const reads=[];
  const readComments=publicComments({read:async address=>{
    reads.push(address);
    if (address.includes("/view?")) return ok({aid:24680,bvid:id,state:0,videos:1,duration,
      rights:{pay:privateWork?1:0}});
    if (restricted) return {status:"restricted"};
    return ok({replies:[{oid:24680,state:0,type:1,member:{uname:"不应保存此昵称"},content:{message}}]});
  }});
  const reply=await investigate({...context,publicOnly:true,publicWorks:["秋水信灯","风舟晚渡"],
    tools:{
      plan:async()=>({needsSearch:true,focus:"配乐及同页互动",queries:["星砂窑 评论区"],
        eventTerms:["星砂窑"],requireComments:true}),
      search:async()=>({status:"ok",results:[{url,title}]}),
      inspect:async args=>{
        const page=await inspect(args);
        // A visible reply on the work itself bypasses the extra JSON request.
        if (inline) Object.assign(page,{comments:message,commentQuotes:[message],duration});
        return page;
      },
      readComments,
      // A positive verdict alone must never make an unsupported result valid.
      assess:async({pages})=>{evaluated.push(...pages);return {findings:pages.map(p=>({url:p.url,relation:"same_method",matchKind:"scene",
        surface:"work",isOriginal:true,eventKey:"kiln-"+id,reason:"核对作品配乐和本页留言",
        evidence:title,commentEvidence:inline?message:quote})),queries:[]};}
    }});
  return {reply,reads,evaluated};
}

test("只查到配乐时记录原页和抽样范围，不再次把正文送去评估",async()=>{
  const {reply,evaluated}=await run({message:"只想说这首歌好听。"});
  assert.equal(evaluated.length,0);
  assert.equal(reply.stats.verified,0);
  const audit=reply.checks.find(t=>t.stage==="comments");
  assert.equal(audit.status,"miss");
  assert.equal(audit.query,video("BV1W2m3t4x51"));
  assert.match(audit.reason,/平台标注《小灯笼渡月》.*38 秒.*首屏抽查 1 条/);
  assert.doesNotMatch(JSON.stringify(reply),/只想说/);
});

test("原页音乐卡、短视频时长与同一作品的主题评论一起入库，换作品再查同曲不重复计数",async()=>{
  const db=database(),store=createStore(db),uid="song-reviewer";
  const first=await store.submit(uid,"sample-request-1",null,input);
  const threadId=first.thread.id,job=await store.claim(uid,threadId);
  const {reply,reads}=await run({context:await store.context(job),duration:180});
  assert.equal(reads.length,2);
  assert.equal(reply.stats.verified,1);
  const source=reply.sources.find(s=>s.verified);
  assert.equal(source.url,video("BV1W2m3t4x51"));
  assert.equal(source.songName,song);
  assert.equal(source.duration,180);
  assert.equal(source.evidence,label+"\n评论原文："+quote);
  assert.equal(await store.finish(job,reply),true);

  const restored=createStore(db);
  const saved=await restored.get(uid,threadId);
  assert.deepEqual(saved.messages.at(-1).sources,reply.sources);
  assert.doesNotMatch(JSON.stringify(saved),/不应保存此昵称/);
  assert.equal((await restored.get("another-member",threadId)).ok,false);
  await restored.submit(uid,"sample-request-2",threadId,input);
  const context=await restored.context(await restored.claim(uid,threadId));
  const next=await run({context,id:"BV1W2m3t4x52"});
  assert.equal(next.reply.stats.verified,0);
  assert.equal(next.reply.stats.duplicates,1);
  assert.equal(next.reply.sources[0].relation,"已知曲目");
});

test("同页已有主题评论也必须确认作品时长在三分钟内",async()=>{
  for (const duration of [null,0,181]) {
    const {reply,reads}=await run({duration,inline:true});
    assert.equal(reads.length,0);
    assert.equal(reply.stats.verified,0);
  }
  assert.equal((await run({duration:179,inline:true})).reply.stats.verified,1);
});

test("标题与歌名相同但没有配乐证明，或评论缺乏主题关联，均不采信模型的肯定判断",async()=>{
  for (const options of [{card:false,inline:true},{inline:true,message:"这首歌的副歌很动听。"},
    {message:"回复夜航者："+quote},{message:"@夜航者 "+quote}]) {
    const {reply}=await run(options);
    assert.equal(reply.stats.verified,0);
    assert.doesNotMatch(JSON.stringify(reply),/夜航者/);
  }
});

test("非公开作品不继续读取讨论，评论受限保留受限记录，不计新增",async()=>{
  for (const options of [{privateWork:true},{restricted:true}]) {
    const {reply,reads}=await run(options);
    assert.equal(reads.length,options.privateWork?1:2);
    assert.equal(reply.stats.verified,0);
    assert.ok(reply.checks.some(c=>c.stage==="comments" && c.status==="restricted"));
    assert.doesNotMatch(JSON.stringify(reply),/釉面为什么/);
  }
});
