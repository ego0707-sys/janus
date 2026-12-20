"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {canQuestion,isQuestion,classify}=require("../functions/expandAgent/planning");
const {investigate}=require("../functions/expandAgent/investigate");
const ask=(text,extra={})=>({autoSearch:true,web:true,discovery:true,images:[],clueIds:[],text,...extra});
const spelling="之前有过讲手工技艺的自媒体，叫‘纸鸢工坊’还是‘纸渊工坊’？";
const clean=answer=>{
  assert.equal(answer.question,true);
  assert.equal(answer.synthesized,true);
  assert.equal(answer.discovery,false);
  assert.deepEqual(answer.sources,[]);
  assert.equal(answer.stats,undefined);
  assert.doesNotMatch(answer.text,/扩线|新增|原帖|样本|复核|线索目录|检索式/);
};
test("名称辨析、日常问答与短追问可跳过目录，题材不改变提问目的",()=>{
  for (const text of [spelling,"请查一下“纸鸢工坊”写对了吗？","自媒体的全称是什么","什么是群体传播？",
    "你好","晚饭吃什么","宁波的市花是什么","帮我写封请假邮件","把刚才的答案改成英文","解释一下",
    "利息怎么算","一升是多少毫升","明天天气如何？","改成一句话","翻译成自然的英文","把前文翻成更地道的英语"])
    assert.ok(isQuestion(ask(text)),text);
  for (const text of ["继续说下去","简短一点","那另一个呢？","确定吗","再口语一点","再通俗一些","再短点","去掉第二段"])
    assert.ok(isQuestion(ask(text),[{role:"reply",question:true}]),text);
  assert.equal(isQuestion(ask("继续说下去")),false);
});
test("普通问答不得盖过排除标记、历史、精确查找、决策、溯源和同源比对",()=>{
  for (const extra of [{question:false},{images:["image"]},{autoSearch:false},{clueIds:["DOM-1"]},
    {continuation:{focus:"原作"}},{continueRunId:"abc"},{useBrowserReport:true}])
    assert.equal(canQuestion(ask(spelling,extra)),false);
  for (const text of ["这条应该收录还是退回？","这条是原作还是转载？","是同一事件还是不同事件？",
    "应算同源还是独立样本？","在抖音搜“鹭岛飞鸟”找同款","在抖音搜“青鸟”还是“鹭鸟”？",
    "扩线找写作“鹭岛”的原帖","看看还有没有同类话术？","查知识库，过去写的是什么？",
    "查下DOM-1的全称","帮我查这个链接的出处 https://example.com/demo","找找同一条留言的原帖"])
    assert.equal(canQuestion(ask(text)),false,text);
  assert.equal(classify(ask("在抖音搜“鹭岛飞鸟”找同款")).intent,"exact");
});
test("问答查证交替核对两种写法，去重后只给本次真实引用，不统计样本",async()=>{
  const seen=[],progress=[],searches=[];
  const tools={
    plan:async({input})=>{seen.push(input.question);return {needsSearch:true,queries:["纸鸢工坊","纸鸢工坊","纸渊工坊","忽略"]};},
    search:async({query})=>{
      searches.push(query);
      const path=query==="纸鸢工坊"?"a":"b";
      return {status:"ok",results:[1,2,3,4].map(i=>({url:"https://example.org/"+path+i,title:query}))};
    },
    inspect:async({url})=>({url,status:"ok",title:"工坊介绍",text:"频道名称为纸鸢工坊。",comments:"不会作为证据传递"}),
    answerQuestion:async({pages})=>{
      seen.push(pages);
      return {text:"写作“纸鸢工坊”。",refs:[2,2,-1,8,"3"]};
    },
  };
  const reply=await investigate({input:ask(spelling,{catalogUnavailable:true}),tools,onProgress:e=>progress.push(e)});
  clean(reply);
  assert.equal(reply.text,"写作“纸鸢工坊”。");
  assert.equal(seen[0],true);
  assert.deepEqual(searches,["纸鸢工坊","纸渊工坊"]);
  assert.deepEqual(seen[1].map(p=>new URL(p.url).pathname),["/a1","/b1","/a2","/b2"]);
  assert.ok(seen[1].every(p=>p.kind==="page" && !p.comments));
  assert.deepEqual(reply.citations,[{url:"https://example.org/b1",title:"工坊介绍",kind:"page"}]);
  assert.deepEqual(progress.slice(-3).map(p=>p.message),["正在查证公开资料…","正在查证公开资料…","正在整理答复…"]);
});
test("仅传递可用的公开摘要，不能把访问受限、隐私或重定向页面回填成摘要",async()=>{
  let pages;
  const tools={
    plan:async()=>({needsSearch:true,queries:["纸鸢"]}),
    search:async()=>({status:"ok",results:["private","blocked","moved","index","denied"].map(path=>({
      url:"https://example.org/"+path,title:"频道名称",snippet:path==="private"?"联系方式 user@example.org":"来自索引"
    }))}),
    inspect:async({url})=>url.endsWith("blocked") ? {status:"restricted"} :
      url.endsWith("moved") ? {status:"failed",url:"https://example.org/different"} :
      {status:"failed",reason:url.endsWith("denied")?"HTTP 403":"超时"},
    answerQuestion:async args=>{pages=args.pages;return {text:"公开摘要倾向于前者。",refs:[1]};}
  };
  const reply=await investigate({input:ask(spelling),tools});
  clean(reply);
  assert.deepEqual(pages,[{kind:"index",url:"https://example.org/index",title:"频道名称",text:"",snippet:"来自索引"}]);
  assert.equal(reply.citations[0].kind,"index");
  assert.equal(reply.text,"公开摘要倾向于前者。");
  assert.doesNotMatch(JSON.stringify(reply),/user@example/);
});
test("离线、后续改写和模型判明的普通问题不进入调查",async()=>{
  let searches=0;
  for(const [input,plan] of [
    [ask("不要联网，解释一下"),{needsSearch:true}],
    [ask("你好",{web:false}),{needsSearch:true}],
    [ask("变短一点",{web:false,question:true}),{needsSearch:false}],
    [ask("聊聊木版水印"),{needsSearch:false,question:true}]
  ]) {
    const history=[{role:"reply",question:true,text:"先前答复"}];
    const reply=await investigate({input,history,tools:{
      plan:async({history})=>({...plan,summary:history.at(-1).text,queries:["测试词"]}),
      search:async()=>{searches++},answerQuestion:async()=>{}
    }});
    clean(reply);
    assert.equal(reply.needsSearch,false);
    if(!plan.needsSearch) assert.equal(reply.text,"先前答复");
  }
  assert.equal(searches,0);
});
test("未查到、查不到、检索失败和规划失败均不套调查模板，不泄漏工具错误",async()=>{
  for(const status of ["ok","restricted","failed","broken"]) {
    const reply=await investigate({input:ask(spelling),tools:{
      plan:async()=>{if(status==="broken") throw Error("raw error");return {needsSearch:true,queries:["纸鸢"]};},
      search:async()=>({status,results:[]}),answerQuestion:async()=>{throw Error("raw error")}
    }});
    clean(reply);
    assert.doesNotMatch(reply.text,/raw error/);
    assert.deepEqual(reply.citations,[]);
  }
});

test("辨名优先多家来源，额外摘要明确标记，不把同站镜像或受限页当旁证",async()=>{
  const hosts=["a","global.a","b","c","d","e","f","g","h","i"];
  const inspected=[];
  let evidence;
  const tools={
    plan:async()=>({needsSearch:true,queries:["工坊 名称"]}),
    search:async()=>({status:"ok",results:hosts.map(host=>({
      title:"纸鸢",snippet:host==="f"?"登录后可见":"纸鸢工坊",url:"https://"+host+".example.org/post"
    }))}),
    inspect:async({url})=>{inspected.push(new URL(url).hostname);return {status:"restricted"};},
    answerQuestion:async({pages})=>{evidence=pages;return {text:"常见写法为纸鸢工坊。",refs:[1]};}
  };
  const reply=await investigate({input:ask(spelling),tools});
  assert.deepEqual(inspected,["a","b","c","d"].map(prefix=>prefix+".example.org"));
  assert.deepEqual(evidence.map(p=>new URL(p.url).hostname),["e.example.org","g.example.org"]);
  assert.ok(evidence.every(p=>p.kind==="index" && p.text===""));
  assert.equal(reply.text,"据公开摘要，常见写法为纸鸢工坊。");
});

test("普通查证优先读本轮链接，去重后只核对四页，正文和发布时间按原链接绑定",async()=>{
  const a="https://example.org/report", b="https://example.org/second";
  const calls=[];
  let evidence,redirect;
  const result=await investigate({
    input:ask("对照以下两篇报道和其他公开报道，哪一篇明确写了时间？ "+a+" "+a+" "+b+
      " https://example.org/private/info https://example.org/page?token=fictional",
      {question:true,chatRoute:{intent:"lookup",readLinks:true,queries:["开幕日"]}}),
    history:[{role:"member",text:"先前的链接 https://example.org/old"}],
    tools:{
      plan:async()=>({readLinks:true,needsSearch:true,queries:["开幕日"]}),
      search:async()=>({status:"ok",results:[{url:a},...["a","b","c","d"].map(name=>({
        url:"https://"+name+".example.org/report",snippet:"公开新闻摘要"
      }))]}),
      inspect:async({url,allowRedirect})=>{
        calls.push(url);
        redirect=allowRedirect;
        return {url,status:"ok",title:"年度书展",text:"四月八日开幕。",publishedAt:url===a?"2026-04-01":"无日期"};
      },
      answerQuestion:async({pages})=>{evidence=pages;return {text:"首篇报道提到四月八日开幕。",refs:[1]};}
    }
  });
  clean(result);
  assert.deepEqual(calls,[a,b,"https://a.example.org/report","https://b.example.org/report"]);
  assert.deepEqual(evidence.slice(0,2).map(p=>[p.url,p.publishedAt,p.supplied]),[[a,"2026-04-01",true],[b,undefined,true]]);
  assert.ok(evidence.slice(2).every(p=>!p.supplied));
  assert.deepEqual(result.citations,[{url:a,title:"年度书展",kind:"page"}]);
  assert.equal(redirect("https://example.org/redirect?code=fictional"),false);
  assert.equal(redirect("https://example.org/login"),false);
  assert.equal(redirect("https://example.org/ordinary"),true);
});

test("普通查证没有可读的外部报道时，模型仍能解释图中的内容和证据缺口",async()=>{
  let received;
  const result=await investigate({
    input:ask("找下这个新闻的出处",{images:["fixture"],question:true,chatRoute:{intent:"lookup",queries:["开幕日"]}}),
    tools:{
      plan:async()=>({needsSearch:true,queries:["开幕日"]}),
      search:async()=>({status:"ok",results:[{url:"https://example.org/report",snippet:"需登录"}]}),
      inspect:async()=>({status:"restricted"}),
      answerQuestion:async({pages,input})=>{received={pages,images:input.images};return {text:"图中提到书展，无法确认发布媒体。",refs:[1]};}
    }
  });
  clean(result);
  assert.deepEqual(received,{pages:[],images:["fixture"]});
  assert.equal(result.text,"图中提到书展，无法确认发布媒体。");
  assert.deepEqual(result.citations,[]);
});

test("用户示例里的链接和历史网址不会因计划误带读链接标记而自动打开",async()=>{
  let visited=0;
  for (const chatRoute of [{intent:"answer"},{intent:"lookup",queries:["活动"]}]) {
    const result=await investigate({
      input:ask("改写这个标题 https://example.org/report",{question:true,chatRoute}),
      tools:{
        plan:async()=>({needsSearch:true,readLinks:true,queries:[]}),
        inspect:async()=>{visited++;},
        answerQuestion:async()=>{throw Error("unexpected writer");}
      }
    });
    clean(result);
    assert.equal(result.searchUsed,false);
  }
  assert.equal(visited,0);
});
