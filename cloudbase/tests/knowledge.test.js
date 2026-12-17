"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {searchKnowledge}=require("../functions/expandAgent/knowledge");

const make=(id,change={})=>({
  id,group:"folder-"+id,kind:"report",title:"河畔展馆的折纸星图",summary:"游客把星图折成小船",
  terms:["折纸星图"],evidence:["请用纸船给星星写信"],limits:["没有开放夜场"],reason:"保留了原始说明",
  source:{title:"展馆简报",date:"2025-03-01",pages:"1–3",url:"https://archive.example/item/"+id},
  ...change
});
const find=(query,cards,options)=>searchKnowledge(query,{version:"v1",cards},options);
const ids=results=>results.map(c=>c.id);

test("标题、术语及逐字摘录能召回，频繁出现的界面词、旧裁定和限制条件不会充当事实",()=>{
  const noise=Array.from({length:35},(_,i)=>make("L"+i,{kind:"reject",title:"评论区截图里的视频回复",
    terms:["评论区","视频","河畔"],summary:"评论区的网友跟帖留言".repeat(12),evidence:["水面倒影"],
    reason:"没有折纸星图",limits:["不足以判断折纸星图"]}));
  const entries=[...noise,make("K1")];
  assert.deepEqual(ids(find("以前有没有河畔评论区里关于折纸星图的样本？",entries)),["K1"]);
  assert.deepEqual(ids(find("请用纸船给星星写信",entries)),["K1"]);
  assert.deepEqual(ids(find("星图折成小船",entries)),["K1"]);
  for (const q of ["跟帖 评论区 回复","你们以前有没有查过类似的旧案例？","怎么补证","没有开放夜场",
    "河畔夜跑","看一下最新的汽车评测","1–3","https://archive.example/item/K1"]) {
    assert.deepEqual(find(q,entries),[],q);
  }
});

test("完整编号、短标签和中英混排兼容大小写及全角差异，单个偶然的两字重合不会扩散",()=>{
  const cards=[make("NX-17",{terms:["鲸落","MirrorLane"]}),make("NX-171",{title:"鲸落海底图解"})];
  assert.deepEqual(ids(find("以前有关于鲸落的样本吗",cards)),["NX-17"]);
  assert.deepEqual(ids(find("看看ｍｉｒｒｏｒｌａｎｅ 的旧材料",cards)),["NX-17"]);
  assert.deepEqual(ids(find("请找编号 ｎｘ－１７",cards)),["NX-17"]);
  assert.deepEqual(ids(find("NX-171",cards)),["NX-171"]);
  assert.deepEqual(find("NX-1",cards),[]);
  assert.deepEqual(find("鲸落边界",cards),[]);
  assert.deepEqual(find("Mirror",cards),[]);
});

test("只按完整编号定位原资料，来源名称和主题标签只能辅助排序",()=>{
  const cards=[make("K1",{source:{title:"展馆简报 JS-52"}}),
    make("K2",{source:{title:"展馆简报 JS-521"}}),make("K3",{kind:"reject",topics:["展馆简报"]}),
    make("K4",{kind:"pending",group:"JS-12"}),make("K5",{title:"展馆夏令营 JS-13"})];
  assert.deepEqual(ids(find("编号 js-52",cards)),["K1"]);
  assert.deepEqual(ids(find("编号 JS-12",cards)),["K4"]);
  assert.deepEqual(ids(find("编号 JS-13",cards)),["K5"]);
  assert.deepEqual(find("编号 JS-5",cards),[]);
  assert.deepEqual(find("展馆简报",cards),[]);
});

test("相同大主题下优先具体做法，避免把只有共同题材的反例挤进对照",()=>{
  const cards=Array.from({length:16},(_,i)=>make("T"+i,{title:"纸艺体验日",terms:["纸艺体验日"],
    kind:i%2?"reject":"report",summary:"剪窗花的现场记录",evidence:["用红纸剪出一扇窗"]}));
  cards.push(make("T41",{title:"纸艺体验日",terms:["纸艺体验日","折纸星图"]}));
  assert.deepEqual(ids(find("纸艺体验日的折纸星图",cards)),["T41"]);
  const common=find("纸艺体验日",cards);
  assert.equal(common.filter(c=>c.kind==="reject").length,1);
  assert.ok(common.every(c=>!Object.hasOwn(c,"decision")));
});

test("排除主来源后，两个散落的短词、连接词和文档套话不能将无关材料递补进来",()=>{
  const topic="气象报告";
  const q="查一查知识库目前的手绘气象报告";
  const template="报告主题为港口开放日。目前仅核对了主题与原文位置。";
  const unrelated=make("S1",{title:"手绘明信片",terms:["明信片"],summary:template,evidence:[],
    reason:"需要核对原文位置"});
  const near=make("S2",{title:topic+"与风向图",summary:template,terms:[topic]});
  const pending=make("S3",{kind:"pending",title:"游客展示"+topic,terms:[],summary:template});
  const reject=make("S4",{kind:"reject",title:"打印纪念卡",terms:[],summary:"公开原页出现"+topic+"。"});
  const cards=[unrelated,near,pending,reject];
  assert.deepEqual(new Set(ids(find(q,cards))),new Set(["S2","S3","S4"]));
  assert.deepEqual(find(q,cards,{excludeGroups:cards.slice(1).map(card=>card.group)}),[]);
  assert.deepEqual(find("目前只核对了报告主题和原文位置",cards),[]);
  const broad=make("S5",{title:"灯塔的倒影与潮汐",terms:["倒影"],summary:"游客的倒影留在照片里"});
  assert.deepEqual(find("现在有旧码头围栏的倒影吗？",[broad]),[]);
});

test("连续原话和两个独立的完整标签可命中，分散在摘要里的两个片段不足以证明相关",()=>{
  const focused=make("H1",{terms:["墙绘","飞鱼"]});
  const weak=make("H2",{terms:["织物"],summary:"墙绘前的灯光",evidence:["捉飞鱼的时候遇上下雨"]});
  assert.deepEqual(ids(find("墙绘与飞鱼的往期案例",[focused,weak])),["H1"]);
  assert.deepEqual(ids(find("原文是捉飞鱼的时候遇上下雨",[focused,weak])),["H2"]);
});

test("标题与术语优先于摘要，重复摘录不增分，保留出处、限制与历史裁定",()=>{
  const a=make("A",{title:"其他展馆",terms:[],summary:"一览折纸星图",evidence:[]});
  const repeated={...a,evidence:Array(12).fill("一览折纸星图")};
  const b=make("B",{title:"折纸星图",terms:[],summary:"其他角度"});
  const c=make("C",{title:"手工展品"});
  const before=structuredClone([a,b,c]);
  const results=find("折纸星图",[a,b,c]);
  assert.deepEqual(ids(results),["C","B","A"]);
  assert.deepEqual(find("折纸星图",[repeated,b,c]).map(c=>c.score),results.map(c=>c.score));
  assert.deepEqual([a,b,c],before);
  const [{score,...raw}]=results;
  assert.ok(Number.isFinite(score) && score>0);
  assert.deepEqual(raw,c);
  assert.deepEqual(find("折纸星图",[c,b,a]),results);
});

test("同源的编号、分组和网址即使靠无关副本间接连接，留出时也一起排除，剩余排序不受其影响",()=>{
  const url="https://archive.example/r/?id=41&from=message#photo";
  const hidden=[
    make("A",{group:"Secret"}),
    make("B",{group:"secret",title:"未命中",terms:[],kind:"unused"}),
    make("Ｂ",{group:"copy",source:{url}}),
    make("D",{group:"next",kind:"reject",source:{url:"https://ARCHIVE.example/r?id=41&utm_source=x"}}),
    make("E",{group:"next",kind:"pending"})
  ];
  const clean=[make("P",{source:{url:"https://archive.example/r?id=42"}})];
  for (const cards of [[...hidden,...clean],[...clean,...hidden.reverse()]]) {
    const options={excludeGroups:["  ＳＥＣＲＥＴ  "]};
    assert.deepEqual(find("折纸星图",cards,options),find("折纸星图",clean));
    assert.deepEqual(find("D",cards,options),[]);
  }
});

test("主题留出以完整标签或术语为准，同源副本也不能用于评分",()=>{
  const entries=[make("A",{topics:["水边展览"]}),make("B",{group:"folder-A",kind:"pending"}),
    make("C",{terms:["水边展览"]}),make("D",{terms:["水边展览季"]})];
  assert.deepEqual(ids(find("折纸星图",entries,{excludeTopics:["水边展览"]})),["D"]);
});

test("同组每种裁定最多一条，重复编号只出现一次，全局分别不超过 3、1、1",()=>{
  const entries=["A","B","C","D","E","F","G","H","I"].map(id=>make(id));
  entries[1].group=entries[0].group;
  entries[2].source.url=entries[0].source.url;
  entries[3].kind="reject";
  entries[3].group=entries[0].group;
  entries[4].kind="reject";
  entries[5].kind="pending";
  entries[6].kind="pending";
  entries.push(make("A",{kind:"pending"}));
  const out=find("折纸星图",entries);
  assert.deepEqual(ids(out),["A","D","F","H","I"]);
  assert.equal(new Set(out.map(row=>row.id)).size,5);
  assert.ok(out.every(row=>row.score===out[0].score));
});

test("停用不读取语料，不联网，对缺失数据与非法排除参数关闭召回",()=>{
  assert.deepEqual(searchKnowledge("折纸星图",{get cards(){throw Error("不应访问");}},{disabled:true}),[]);
  for (const q of ["","    ",undefined,null,123,{},[],false]) assert.deepEqual(find(q,[make("M")]),[]);
  for (const c of [undefined,null,{}, {cards:{}},{cards:[null,[],{},make("M",{kind:"other"})]}])
    assert.deepEqual(searchKnowledge("折纸星图",c),[]);
  for (const opts of [{excludeGroups:"group"},{excludeGroups:[null]},{excludeTopics:[{}]},null,[]])
    assert.deepEqual(find("折纸星图",[make("M")],opts),[]);
  const fetch=globalThis.fetch;
  try {
    globalThis.fetch=()=>{throw Error("禁止外发");};
    assert.deepEqual(ids(find("折纸星图",[make("M")])),["M"]);
  } finally {globalThis.fetch=fetch;}
});
