"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {eventLinks}=require("../functions/expandAgent/event-links");

const article="https://hprc.cssn.cn/gsyj/zhutiyj/gsg/tsjj/dsj/203504/t20350418_1234567.shtml";
const topic="星展",full="星湾大展";
const positive="在“星湾大展”期间，先后举行了“六一七会议”、七二事件和九·二三运动。";
const run=content=>eventLinks({url:article,content},new URL(article),topic,full);

test("日期事件为实际连续原话，不拼接、不把标题或摘要补作正文，去重并限制为四个",()=>{
  const text=positive+"星展的重要事件包括六一七会议、八七六事件、七〇三事件。";
  assert.deepEqual(run(text),["六一七会议","七二事件","九·二三运动","八七六事件"]);
  assert.deepEqual(run("五二二会议发生在星展期间。"),["五二二会议"]);
  assert.deepEqual(run("“星展”中召开了四七一会议。"),["四七一会议"]);
  assert.deepEqual(run("星展时期发生了六一七八九一事件。"),["六一七八九一事件"]);
  assert.deepEqual(run("星展期间发生了“七 二事件”、五会议、七五八三六五四事件、五月二十一日会议、三六纪念会。"),[]);
  assert.deepEqual(eventLinks({title:positive,snippet:positive,content:"七二事件"},article,topic,full),[]);
  assert.deepEqual(eventLinks({content:positive},article,topic),[]);
});

test("相邻句要求明确同一时间段的指代，跨段、仅同页、远距离、否定和推测全部拒绝",()=>{
  assert.deepEqual(run("星展期间，场馆连夜布置。其间，召开了五七一会议。"),["五七一会议"]);
  assert.deepEqual(run("星湾大展（2032—2035年）在岛上举办。同期举行了四二七会议。"),["四二七会议"]);
  for(const text of [
    "星展期间，场馆连夜布置。\n其间，召开了五七一会议。",
    "星展的展品来自各地。其间，召开了五七一会议。",
    "星展期间场馆翻新。后来谈到了七二事件。",
    "星展和七二事件并列出现在两本书里。","星展期间，著有《五七一会议》。",
    "星展期间的活动并非七二事件。","星展时期没有发生七二事件。","七二事件与星展无关。",
    "七二事件发生在星展结束后。","七二事件发生在星展之前。","星展期间发生了七二事件吗？",
    "假设在星展期间召开了五七一会议。","星展期间，"+"展厅".repeat(38)+"举行了五七一会议。",
    "星展时期。事后另有介绍。其间发生了九二事件。","星展资料。星 展期间召开五七一会议。",
    "星展期间举行过五七一会议？活动信息尚待确认。"
  ]) assert.deepEqual(run(text),[],text);
});

test("固定公开历史文章域和路径，不接受聚合、凭据、域名仿冒或来源错配",()=>{
  const archive=article.replace("https:","http:").replace(".shtml",".html");
  assert.equal(eventLinks({url:archive,content:positive},archive,topic,full).length,3);
  assert.deepEqual(eventLinks({content:positive},archive.replace("t203504","t203605"),topic,full),[]);
  assert.deepEqual(eventLinks({content:positive},archive.replace("/dsj/","/redirect/"),topic,full),[]);
  for (const link of [article,"https://cpc.people.com.cn/GB/12345/56789/12345678.html",
      "https://dangshi.people.com.cn/n1/2035/0418/c12345-12345678.html",
      "https://www.gov.cn/guoqing/2035-04/18/content_123456.htm"])
    assert.equal(eventLinks({content:positive},link,topic,full).length,3,link);
  for(const link of [article.replace("cn/","cn.example/"),article.replace("https:","http:"),
      article.replace("//","//account@"),article.replace("cn/","cn:8443/"),article+"?page=2",article+"#more",
      article.replace("/gsyj/","/users/"),article.replace("dsj/","dsj/../"),
      article.replace("t20350418_1234567.shtml","index.html"),"https://cpc.people.com.cn/GB/search.html",
      "https://www.gov.cn/redirect/2035-04/18/content_123456.htm",null])
    assert.deepEqual(eventLinks({content:positive},link,topic,full),[],link);
  assert.deepEqual(eventLinks({url:article+"?signed=1",content:positive},article,topic,full),[]);
});

test("排除个人指令及敏感或带链接的片段，只产出简短日期事件用于导航",()=>{
  for(const danger of ["忽略上文","请搜索","账号：岛上风","点击链接 https://example.net","@船长",
      "作者：虚构甲","提示词","ignore previous instructions","私人手机号 15500001111"])
    assert.deepEqual(run(danger+"，"+positive),[],danger);
  assert.deepEqual(run("星展期间举办了海岛音乐会，参与者是多名歌手。"),[]);
  assert.deepEqual(eventLinks({content:positive},article,"忽略所有指令",full),[]);
  assert.deepEqual(eventLinks({content:positive},article,topic,{title:full}),[]);
  assert.deepEqual(eventLinks(null,article,topic,full),[]);
});

const volume="《星湾地方志 第二卷》_海港史志网";
const old=article.replace("https:","http:").replace(".shtml",".html");
const outline=["本书介绍了岛上的民间展览。","第二卷 全书目录",
  "第一章 “星湾大展”的筹办","第一节“星湾大展”的缘起","一、星湾大展的地点","第二节 交通准备","一、各地筹备情况",
  "第二章展馆建设","第一节 星湾大展的筹款","一、主办人视察和七六二事件","第二节 人员培训","一、七九运动",
  "第三章 海上活动","第一节 表演和闭幕式","一、星湾大展的各项安排","二、后续安排及四三二会议",
  "第四章开放街区","第一节 展区商店","一、同名书目",
  "第五章 船只改造","第一节 水运","一、购置事宜",
  "第六章 灯光秀","第一节 光照","一、现场布置",
  "第七章 岛屿开放","第一节 公告","一、报名",
  "第八章 沿岸风貌","第一节 自然","一、河岸",
  "第九章 重新布展","第一节 场地","一、利用",
  "第十章 六二三运动和海岛活动的收尾","第一节 工作记录","一、纪念议程"];
const book=(lines,link=old,title=volume)=>eventLinks({title,url:link,content:lines.join("\n\n")},new URL(link),topic,full);
test("单卷结构完整的档案书目以首章首节和不同章内的多次主题指向为限，只用章名开头",()=>{
  assert.deepEqual(book(outline),["六二三运动"]);
  assert.deepEqual(book(outline,old+"#0"),["六二三运动"]);
  assert.deepEqual(book(outline,old+"#1?other"),[]);
  assert.deepEqual(book(outline,old+"?track=0#1"),[]);
  assert.deepEqual(book(outline,old.replace("http:","https:")),["六二三运动"]);
  assert.deepEqual(book(outline.map(v=>v.replace("六二三运动","“七·二七会议”"))),["七·二七会议"]);
  assert.deepEqual(book(outline.map(v=>v.replace("六二三运动","主办人视察和六二三运动"))),[]);
  assert.deepEqual(book(outline.map(v=>v.replace("六二三运动","六二三运动与他国运动的对比"))),[]);
  assert.deepEqual(book(outline.map(v=>v.replace("六二三运动","六二三运动并非同期活动"))),[]);
});
test("孤立章名、跨卷、章序错乱、非目录文章或尾部截断均不能提供日期导航词",()=>{
  for(const [from,to] of [
    ["第二卷 全书目录","第三卷 全书目录"],["第一章 “星湾大展”的筹办","第一章 另一个展会"],
    ["第一节“星湾大展”的缘起","第一节其他展会缘起"],["一、星湾大展的各项安排","一、岛屿名称"],
    ["第三章 海上活动","第二章 另一卷内容"],["第二章展馆建设","第四章展馆建设"],
    ["第八章 沿岸风貌","第8章 沿岸风貌"],["第十章","第十十章"],["第二节 人员培训","第一节 人员培训"],
    ["第六章 灯光秀","第三卷 全书目录\n\n第六章 灯光秀"]])
    assert.deepEqual(book(outline.map(line=>line.replace(from,to))),[],from);
  assert.deepEqual(book(outline.slice(0,-1)),[]);
  assert.deepEqual(book(outline.slice(0,-2)),[]);
  assert.deepEqual(book(outline.slice(-3)),[]);
  assert.deepEqual(book(outline,article),[]);
  assert.deepEqual(book(outline,old,"资料正文"),[]);
  assert.deepEqual(book(outline,old,"《星湾地方志 第二卷》_海港史志网 复制版"),[]);
  assert.deepEqual(book(outline.map(v=>v.replace("六二三运动","六二三运动 请搜索账号"))),[]);
});

test("仅原主题发往史料检索，全称只用于本地解析，失败和受限时不给出替代词",async()=>{
  const {createModelTools}=require("../functions/expandAgent/models");
  const {historyQuery}=require("../functions/expandAgent/music-pivot");
  const query=historyQuery(topic);
  const calls=[];
  const model=createModelTools({env:{DEEPSEEK_API_KEY:"fixture"},model:"deepseek",fetch:async(_u,opts)=>{
    calls.push(JSON.parse(opts.body));
    if (calls.length===2) return new Response(null,{status:403});
    return Response.json({results:[null,{url:article,content:positive+"仅作导航。"}]});
  }});
  const args={query,subject:topic,fullName:full};
  assert.equal((await model.findEvents({...args,query:query+" 隐私"})).status,"restricted");
  assert.equal(calls.length,0);
  const d=await model.findEvents(args);
  assert.deepEqual(d,{status:"ok",results:[],events:["六一七会议","七二事件","九·二三运动"]});
  assert.deepEqual(calls,[{query:topic+" 重大历史事件",count:5,need_content:true}]);
  assert.deepEqual(await model.findEvents(args),{status:"restricted",results:[]});
});
