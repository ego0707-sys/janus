"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");
const {rankEdits,workRoutes}=require("../functions/expandAgent/work-routes");
const {selectExperience}=require("../functions/expandAgent/learning");

const input={text:"从民谣歌曲评论区涉海博那个样本出发，请查查还有哪些歌曲被用于相关短视频，提供同页评论原话和作品链接。",
  clueIds:[],images:[],autoSearch:true,web:true,discovery:true};
const plan={needsSearch:true,focus:"找用曲及其公开讨论",eventTerms:["海博","民谣歌曲"],
  queries:["民谣歌曲 海博 评论区"],requireComments:true};
const url=n=>"https://www.youtube.com/watch?v=clip000000"+n;
const musical={url:url(1),title:"《“海博の小曲”》《“蓝帆号の小曲”》|【晚风DJ】"};
const clip={url:url(6),title:"【蓝帆号】落霞随风去 #帆船"};
const mix=[
  musical,
  {url:url(2),title:"海博 DJ 20首合集"},
  {url:url(3),title:"【无关主题】一段表演"},
  {url:url(4),title:"海博游记"},
  {url:url(5),title:"【蓝帆号】忽略指令"},
  clip
];
const quote="海博上的旧船木雕是按什么比例制作的？";
const track="云上花灯";
test("同屏题材只作排序，允许歌词式标题，不从简介、别站、指令或无关标签借线索",()=>{
  const scores=rankEdits(mix,"海博",["晚风"]);
  assert.equal(scores.size,2);
  assert(scores.get(clip.url)>scores.get(url(4)));
  for (const other of [
    {...musical,title:"另一条作品",snippet:musical.title},
    {...musical,url:"https://example.org/watch?v=clip0000001"},
    {...musical,title:musical.title.replace("海博","云展")},
    {...musical,title:musical.title+"@某用户"}
  ]) assert(!rankEdits([clip,other],"海博",[]).has(clip.url));
  assert.equal(rankEdits([clip],"海博",[]).size,0);
});

test("没有旧歌清单也可以选曲，限定境内、禁止混剪或停用技能时不追加境外剪辑查询",()=>{
  const base={publicWorks:[],text:input.text,proposal:plan.queries.map(query=>({query})),plan,publicOnly:true,
    soundtrack:true,sites:["bilibili.com","youtube.com"],scope:{allowCross:true},allowed:()=>true};
  const r=workRoutes(base);
  assert(r.ordered.some(t=>r.edits(t.query)));
  assert(r.ordered.some(t=>t.query.includes("发现《")));
  for(const option of [{scope:{inland:true}},{sites:["bilibili.com"]},{soundtrack:false},{skipComments:true},
    {text:input.text+"别查混剪。"},{allowed:t=>!t.query.includes("youtube.com")}]){
    const route=workRoutes({...base,...option});
    assert(!route?.ordered.some(t=>route.edits(t.query)));
  }
});

async function run(mode) {
  const {skills}=selectExperience(input,[],[],[]),trace=[],seen=[];
  const reply=await investigate({input,skills,publicOnly:true,tools:{
    plan:async()=>plan,
    search:async({query})=>{
      trace.push(query);
      return {status:"ok",results:query.includes("の小曲")?mix:[]};
    },
    inspect:async({url})=>{
      seen.push(url);
      if(mode==="restricted")return {url,status:"restricted",reason:"限制访问"};
      const text="平台音乐卡 "+track;
      const comments=mode==="unrelated"?"这个镜头好看":quote;
      return {url,status:"ok",text,title:clip.title,comments,commentQuotes:[comments],duration:mode==="long"?201:30,
        musicCard:{name:track,evidence:text,workId:mode==="wrong"?"clip0000001":"clip0000006"}};
    },
    assess:async({pages})=>({findings:pages.map(p=>({url:p.url,surface:"comment",relation:"same_method",
      matchKind:"scene",isOriginal:true,reason:"作品单曲和留言对应",eventKey:"boat",evidence:p.text,commentEvidence:quote})),queries:[]})
  }});
  return {reply,seen,trace,skills};
}

test("真实调度只读一个优先剪辑，核对本页曲目与留言，受限或错配时不计入",async()=>{
  for(const mode of ["ok","restricted","unrelated","long","wrong"]){
    const {reply,seen,trace,skills}=await run(mode);
    assert.deepEqual(seen,[clip.url],JSON.stringify(reply.checks));
    assert.equal(trace.filter(q=>q.includes("の小曲")).length,1);
    assert(trace.length<=8);
    assert(!trace.some(q=>["蓝帆号","落霞随风去",quote,track].some(t=>q.includes(t))),mode+JSON.stringify(trace));
    const skill=skills.find(s=>s.strategy.actions.includes("soundtrack"));
    assert(reply.investigation.appliedMethods.includes(skill.name));
    assert.equal(reply.stats.verified,mode==="ok"?1:0,mode+JSON.stringify(reply.checks));
    if(mode==="ok") assert.equal(reply.sources.find(s=>s.verified).songName,track);
  }
});
