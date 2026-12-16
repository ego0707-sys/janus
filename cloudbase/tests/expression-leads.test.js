"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {investigate}=require("../functions/expandAgent/investigate");
const {service}=require("../functions/expandAgent");
const {database}=require("./memory-db");

const page="https://news.example/river";
const baseTitle="河堤书市夜读";
const description=baseTitle+"，参加者在灯光下朗读。";
const caption="灯火照亮每一本故事";
const extra="把没有读完的夜晚带回家";
const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGPgAgAADAALZzornAAAAABJRU5ErkJggg==";
const seed="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMQAQAAFgAVbm54LgAAAABJRU5ErkJggg==";
const hash=createHash("sha256").update(Buffer.from(png.split(",")[1],"base64")).digest("hex");
const picture={image:png,imageHash:hash,imageUrl:"https://cdn.example/lantern.png"};
const input={text:"查查同一事件的其他配文",images:[seed],model:"gpt",requestedVersion:"gpt-test",
  web:true,autoSearch:true,discovery:true};
const plan={needsSearch:true,focus:baseTitle,eventTerms:["河堤书市","夜读"],queries:["河堤书市 夜读"]};
const finding={url:page,relation:"variant",matchKind:"variant",surface:"article",isOriginal:false,
  reason:"同一场公开活动的配图",eventKey:"夜读活动",imageText:caption};
function fixture({term=caption,second=term,body=description,photo=picture,assess,search,proposal={}}={}) {
  const queries=[],history=[];
  return {queries,history,tools:{
    modelId:"gpt-test",
    plan:async args=>{history.push(args.history);return {...plan,...proposal};},
    search:async({round,query})=>{
      queries.push({round,query});
      return {status:"ok",results:search?search({round,query}):round===1?[{url:page}]:[]};
    },
    inspect:async({url})=>({status:"ok",url,title:baseTitle,text:body,...photo}),
    assess:assess || (async({pages})=>({findings:pages.map(p=>({...finding,url:p.url,imageText:term})),queries:[]})),
    readPicture:async()=>({status:"ok",imageText:second})
  }};
}

test("原文与事件可复核的配字仅在同图核读一致时进入下一轮，保留图片哈希和来源，不增加原帖数",async()=>{
  const {tools,queries}=fixture();
  const result=await investigate({input,tools});
  assert.ok(queries.some(t=>t.round===2 && t.query.includes(caption) && t.query.includes("河堤书市")));
  const trace=result.trails.find(t=>t.evidence===caption);
  assert.equal(trace.url,page);
  assert.equal(trace.imageHash,hash);
  assert.equal(result.sources[0].reviewStatus,"agreement");
  assert.equal(result.stats.verified,0);
  assert.equal(result.stats.traced,0);
  assert.equal(result.expressionLeads[0].phrase,caption);
  assert.equal(result.expressionLeads[0].imageHash,hash);
  assert.ok(result.stats.searches<=result.investigation.budget.searches);
});

test("跨页图片、核读冲突、只读出一行、无事件锚点、链接和低质量内容不产生检索词",async()=>{
  for (const options of [{photo:{...picture,imageHash:"f".repeat(64)}},{second:"不一致的核读结果"},
    {term:caption+"\n"+extra,second:caption+"\n另一种说法"},{body:"其他活动在湖边举行"},
    {term:"关注我查看更多"},{term:"点击下载 https://example.test/secret"},{term:"私信获取联系方式"},
    {term:"哈哈哈哈哈哈哈哈"}]) {
    const {tools,queries}=fixture(options);
    const result=await investigate({input,tools});
    assert.ok(!queries.some(q=>q.query.includes((options.term || caption).split("\n")[0])));
    assert.ok(!result.expressionLeads?.some(t=>t.kind==="image"));
    if (options.second) assert.ok(!result.sources.some(s=>s.reviewStatus==="agreement"));
  }
});

test("未确认图字不能通过模型续查词或未读摘要绕开核读，受限与执行失败仍单独列出",async()=>{
  const urls=[page,page+"-restricted",page+"-failed"];
  const {tools,queries}=fixture({second:extra,search:({round})=>round===1?urls.map(url=>({url})):[],
    assess:async({round})=>round===1?{findings:[finding],queries:[caption,baseTitle+" "+caption]}:
      {findings:[],queries:[]}});
  const inspect=tools.inspect;
  tools.inspect=async args=>args.url===page?inspect(args):
    {url:args.url,status:args.url.endsWith("failed")?"failed":"restricted",reason:"无法核对原页"};
  const result=await investigate({input,tools});
  assert.ok(!queries.some(q=>q.query.includes(caption)));
  assert.ok(!result.expressionLeads);
  assert.ok(!result.sources.some(s=>urls.slice(1).includes(s.url)));
  for (const [i,status] of [[1,"restricted"],[2,"failed"]]) {
    assert.ok(result.checks.some(c=>c.query===urls[i] && c.status===status));
  }
});

test("缺失评估或无依据的文章仅保留记录，可核对的相关转载仍可复查",async()=>{
  const urls=[1,2,3,4].map(n=>page+n);
  const {tools}=fixture({photo:{},search:({round})=>round===1?urls.map(url=>({url})):[],
    assess:async()=>({findings:[
      {...finding,url:urls[1],relation:"unrelated",matchKind:"unrelated"},
      {...finding,url:urls[2],relation:"unknown",imageText:"",evidence:"正文没有这句话"},
      {...finding,url:urls[3],relation:"repost",matchKind:"repost",evidence:description}],queries:[]})});
  const result=await investigate({input,tools});
  assert.deepEqual(result.sources.map(s=>s.url),[urls[3]]);
  assert.equal(result.stats.pending,0);
  assert.equal(result.stats.reposts,1);
  assert.ok(result.checks.some(c=>c.query===urls[0] && c.status==="failed"));
  assert.ok(result.checks.some(c=>c.query===urls[1] && c.status==="miss"));
  assert.match(result.text,/失败/);
});

const runId="a".repeat(32);
const continuation={focus:baseTitle,previousQueries:[]};
const prior={role:"reply",kind:"reply",discovery:true,requestedVersion:input.requestedVersion,
  requestedModel:input.model,runId,checks:[{stage:"inspect",query:page,status:"miss"}]};
const phrase={url:page,phrase:caption,anchor:baseTitle};
async function follow(reply,options={},proposal={}) {
  const {tools,queries}=fixture({search:()=>[],proposal});
  const result=await investigate({input:{...input,text:"继续查",continuation,...options},history:[reply],tools});
  return {queries,trails:result.trails?.filter(t=>t.fromHistory) || []};
}

test("续查须同时核对原页和其保存的具体图片，主图与附图分开；旧模型、受限、排除与已查内容不复用",async()=>{
  const image={imageText:caption,imageHash:hash,reviewStatus:"agreement",evidenceIndex:1,evidenceRunId:runId};
  const record={...phrase,kind:"image",imageHash:hash};
  const source={url:page,extraPictures:[image]};
  const reply={...prior,sources:[source],expressionLeads:[record,record]};
  const ok=await follow(reply);
  assert.deepEqual(ok.trails.map(t=>t.evidence),[caption]);
  assert.equal(ok.trails[0].imageHash,hash);
  for (const change of [{reviewStatus:"partial"},{reviewStatus:"conflict"},{imageHash:"b".repeat(64)},
    {imageText:extra},{evidenceIndex:3},{evidenceRunId:"b".repeat(32)}]) {
    const result=await follow({...reply,sources:[{url:page,imageText:caption,extraPictures:[{...image,...change}]}]});
    assert.equal(result.trails.length,0);
  }
  for (const change of [{checks:[]},{checks:[{...prior.checks[0],status:"restricted"}]},
    {requestedVersion:"another"},{requestedModel:"another"},{sources:[{...source,url:page+"-other"}]},
    {checks:[...prior.checks,{stage:"search",query:"site:news.example "+caption}]}]) {
    assert.equal((await follow({...reply,...change})).trails.length,0);
  }
  for (const options of [{web:false},{images:[]},{browserTextOnly:true},{continuation:undefined},
    {lessons:[{decision:"exclude",url:page}]},{continuation:{...continuation,previousQueries:[caption]}},
    {continuation:{...continuation,sourceTitle:"另一条",urls:[page+"-other"]}},
    {text:"继续查，只查抖音上的其他文案"},{text:"继续查，只看文字"}]) {
    const result=await follow(reply,options);
    assert.ok(!result.queries.some(q=>q.query.includes(caption)),JSON.stringify(options));
  }
});

test("续查正文、报道和评论分别绑定原话，排除来源、禁用评论等条件不能被续查覆盖",async()=>{
  const attribution={url:page,phrases:[caption]};
  for (const [kind,detail,deny] of [
    ["body",{sources:[{url:page,evidence:caption}]}],
    ["comment",{commentLeads:[attribution]},"不要评论"],
    ["report",{wordingLeads:[attribution]},"不看报道"]
  ]) {
    const record={...phrase,kind};
    const reply={...prior,...detail,expressionLeads:[record]};
    const result=await follow(reply);
    assert.deepEqual(result.trails.map(t=>t.evidence),[caption]);
    assert.equal(result.trails[0].url,page);
    if (deny) assert.equal((await follow(reply,{text:"继续查，"+deny})).trails.length,0);
    for (const change of [{phrase:extra},{url:page+"-other"},{phrase:"点赞关注转发收藏"}]) {
      assert.equal((await follow({...reply,expressionLeads:[{...record,...change}]})).trails.length,0);
    }
    if (kind==="report") {
      const report={...reply,expressionLeads:[{...record,comment:true}]};
      assert.equal((await follow(report,{text:"继续查，不要评论"})).trails.length,0);
    }
  }
});

test("服务器恢复后只重用同一路由和分支内未搜索的已读图字，保留原页引用且不会重复提取附图",async()=>{
  const db=database();
  const env={OPENAI_API_KEY:"fixture",OPENAI_MODEL:"gpt-test",XAI_API_KEY:"fixture",XAI_MODEL:"grok-test"};
  const proposal={};
  const context=fixture({term:caption+"\n"+extra+"\n借一盏灯读完整个夏夜\n把风装进书页之间",proposal});
  const open=()=>service({db,env,modelTools:()=>context.tools,
    inspector:()=>context.tools.inspect,
    load:async args=>({images:args.images,catalog:[],warnings:[],revision:"test"})});
  let serial=0;
  async function turn(text,more={}) {
    const api=open(), user="member-one";
    const submitted=await api.dispatch(user,{action:"submit",text,requestId:"reading-"+(++serial),model:"gpt",
      searchWeb:"auto",...more});
    assert.ok(submitted.ok,submitted.error);
    const done=await api.dispatch(user,{action:"execute",threadId:submitted.thread.id});
    assert.equal(done.thread.status,"done",done.messages.at(-1)?.text);
    assert.doesNotMatch(JSON.stringify(done),/data:image/);
    return done;
  }
  const first=await turn(input.text,{images:[seed]});
  const root=first.messages.at(-1);
  const missing=root.expressionLeads.find(t=>!context.queries.some(q=>q.query.includes(t.phrase)));
  assert.ok(missing);
  const threadId=first.thread.id;
  const done=await turn("继续查",{threadId});
  const resumed=done.messages.at(-1).trails.filter(t=>t.fromHistory);
  assert.deepEqual(resumed.map(t=>t.evidence),[missing.phrase]);
  assert.equal(resumed[0].url,page);
  assert.equal(resumed[0].imageHash,hash);
  assert.doesNotMatch(JSON.stringify(context.history),/expressionLeads|extraPictures|data:image/);
  for (const props of [{model:"grok",threadId,continueRunId:root.runId,sourceIndex:-1},
    {threadId,continueRunId:root.runId,sourceIndex:-1,text:"继续查，只看文字"},{threadId,text:"换个话题，查一下其他活动"}]) {
    proposal.queries=["书市活动新动态 "+serial];
    const next=await turn("继续查",props);
    assert.ok(!next.messages.at(-1).trails.some(t=>t.fromHistory));
  }
});
