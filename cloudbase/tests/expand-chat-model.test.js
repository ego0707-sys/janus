"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {createModelTools}=require("../functions/expandAgent/models");
const env={DEEPSEEK_API_KEY:"fixture",EXPAND_STREAM:"0"};
const name="那家独立书店，是叫“海湾书局”还是“海弯书局”？";
const url="https://example.org/report";
const page={title:"新店开业",url,text:"独立书店海湾书局正式开业。"};
const output=value=>({ok:true,json:async()=>({status:"completed",output:[
  {type:"message",role:"assistant",content:[{type:"output_text",text:typeof value==="string"?value:JSON.stringify(value)}]}
]})});

test("普通问答从提交到恢复不依赖目录或经验，联网查证和离线追问共用上下文",async()=>{
  const seen=[],dependencies=[];
  const fetch=async (endpoint,options)=>{
    const body=JSON.parse(options.body);
    if (endpoint.endsWith("/tools/search")) {
      seen.push(["search",body.query]);
      return {ok:true,json:async()=>({results:[page]})};
    }
    const task=body.text?.format?.name || "compose_reply",data=JSON.parse(body.input[0].content[0].text);
    seen.push([task,data]);
    if (task==="answer_question")
      return output({text:"叫海湾书局，写作“湾”。",citations:[{ref:"1",quote:"海湾书局"}]});
    if (task==="route_conversation") return output({intent:"lookup",queries:["独立书店 新店开业"]});
    return output("海湾书局");
  };
  const api=service({db:database(),env,load:async()=>{dependencies.push("catalog");throw Error()},
    skills:async()=>{dependencies.push("skills");throw Error()},modelTools:o=>createModelTools({...o,fetch}),
    inspector:()=>async()=>({...page,status:"ok"})});
  const send=e=>api.dispatch("owner",e);
  let threadId;
  for (const [i,text] of [name,"不用联网，再说一次刚才的全名。"].entries()){
    const sub=await send({action:"submit",model:"deepseek",searchWeb:"auto",threadId,
      requestId:"conversation-round-"+i,text});
    assert.ok(sub.ok);threadId=sub.thread.id;
    const run=await send({action:"execute",threadId});
    const saved=await send({action:"get",threadId});
    assert.deepEqual(run.messages,saved.messages);
    const reply=saved.messages.at(-1);
    assert.equal(reply.kind,"reply");
    assert.equal(reply.question,true);
    assert.equal(reply.discovery,false);
    assert.match(reply.text,/海湾书局/);
    assert.deepEqual(reply.citations,i?[]:[{url,title:page.title,kind:"page"}]);
    assert.equal(reply.stats,undefined);
    assert.equal(reply.historyRef,undefined);
  }
  assert.equal((await api.dispatch("another",{action:"get",threadId})).ok,false);
  assert.deepEqual(dependencies,[]);
  assert.deepEqual(seen.map(item=>item[0]),["route_conversation","search","answer_question","compose_reply"]);
  assert.deepEqual(Object.keys(seen[0][1]).sort(),["history","text","web"]);
  assert.equal(seen[2][1].evidence[0].url,undefined);
  assert.deepEqual(Object.keys(seen[3][1]).sort(),["history","text"]);
  assert.deepEqual(seen[3][1].history.map(m=>m.text),[name,"叫海湾书局，写作“湾”。"]);
});

test("不从往轮调查带入上下文，不采纳伪造引用、错误编号或模型提供的网址",async()=>{
  const pages=[page],input={text:name,web:true};
  const history=[{role:"member",text:"旧问题"},{role:"reply",discovery:true,text:"上一轮调查"}];
  for(const answer of [
    {text:"叫海弯书局",citations:[{ref:1,quote:"海弯书局"}]},
    {text:"叫海湾书局",citations:[{ref:"01",quote:"海湾书局"},{ref:3,quote:"海湾书局"}]},
    {text:"https://example.net",citations:[{ref:1,quote:"海湾书局"}]}
  ]) {
    let payload;
    const t=createModelTools({model:"deepseek",env,fetch:async(_,options)=>{
      payload=JSON.parse(JSON.parse(options.body).input[0].content[0].text);
      return output(answer);
    }});
    const result=await t.answerQuestion({pages,input,history});
    assert.deepEqual(payload.history,[]);
    assert.deepEqual(result.refs,[]);
    assert.match(result.text,/不能确定/);
  }
});

test("仅对已完成但格式无效的回答重试一次，不重搜、不携带错误正文，限流和拒答不重试",async()=>{
  const input={text:name,web:true};
  for (const mode of ["repair","broken","busy","refusal"]) {
    const calls=[];
    const t=createModelTools({model:"deepseek",env,fetch:async(_,options)=>{
      const body=JSON.parse(options.body);
      calls.push(body);
      if (mode==="busy") return {ok:false,status:429};
      if (mode==="refusal") return {ok:true,json:async()=>({status:"completed",output:[
        {type:"message",role:"assistant",content:[{type:"refusal",refusal:"declined"}]}]})};
      if (calls.length===1 || mode==="broken") return {ok:true,json:async()=>({status:"completed",output:[
        {type:"message",role:"assistant",content:[{type:"output_text",text:'{"text":"broken-body"'}]}]})};
      return output({text:"海湾书局",citations:[{ref:1,quote:"海湾书局"}]});
    }});
    const answer=t.answerQuestion({input,pages:[page]});
    if (mode==="repair") assert.deepEqual(await answer,{text:"海湾书局",refs:[1]});
    else await assert.rejects(answer);
    assert.equal(calls.length,["repair","broken"].includes(mode)?2:1);
    assert.ok(calls.every(c=>c.text.format.name==="answer_question"));
    assert.doesNotMatch(JSON.stringify(calls),/broken-body/);
    if (calls.length>1) assert.deepEqual(calls[0].input,calls[1].input);
  }
});

test("离线长文直接保留换行、引号和代码块，不要求模型生成包裹正文的 JSON",async()=>{
  const calls=[];
  const text='原句中的 "好" 表示同意。\n\n```json\n{"ok":true}\n```';
  const t=createModelTools({model:"deepseek",env,fetch:async(_,options)=>{
    calls.push(JSON.parse(options.body));
    return output(text);
  }});
  const r=await t.plan({input:{text:"不用联网，解释刚才的内容并用代码举例。",web:false,
      question:true,autoSearch:true,images:[],clueIds:[]},
    history:[{role:"reply",question:true,text:"好"}]});
  assert.equal(r.summary,text);
  assert.equal(r.needsSearch,false);
  assert.deepEqual(r.queries,[]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].text,undefined);
  assert.equal(calls[0].tools,undefined);
  assert.doesNotMatch(calls[0].instructions,/JSON|needsSearch/);
});

test("普通正文也拒绝残缺消息、拒答、工具内容和非答复字段",async()=>{
  for(const status of ["incomplete","refusal","tool_call","reasoning"]){
    const m={type:"message",role:"assistant",content:[{type:status==="incomplete"?"output_text":status,text:"不可显示"}]};
    const t=createModelTools({model:"deepseek",env,fetch:async()=>({ok:true,json:async()=>({
      status:status==="incomplete"?"incomplete":"completed",output:[m]})})});
    await assert.rejects(t.plan({input:{text:"说个故事",web:false,question:true,autoSearch:true}}));
  }
});

test("调整语气时保留原译文请求与前文，防止错译在后续改写中沿用",async()=>{
  let sent;
  const api=createModelTools({env,model:"deepseek",fetch:async(_,options)=>{
    sent=JSON.parse(options.body);
    if(sent.text?.format?.name==="route_conversation")return output({intent:"answer",queries:[]});
    return output("I'll arrive a little early.");
  }});
  const history=[{role:"member",text:"帮我把“我会早些到”译成自然的英文"},
    {role:"reply",text:"I'll get there soon.",question:true}];
  const r=await api.plan({input:{text:"再口语一点",autoSearch:true,question:true,web:true},history});
  assert.equal(r.question,true);
  assert.equal(r.needsSearch,false);
  const packet=JSON.parse(sent.input[0].content[0].text);
  assert.deepEqual(packet.history,[{role:"user",text:history[0].text},{role:"assistant",text:history[1].text}]);
  assert.match(sent.instructions,/用户原句/);
  assert.match(sent.instructions,/时间关系/);
});

test("二选一的名称核对只保留有出处的直接答案，求解释或无法判断时不截断",async()=>{
  const material={url,title:"书讯",text:"散文集《听风》作者杨晓东。"};
  const question="《听风》的作者是杨小东还是杨晓东？请核实一下。";
  const long="《听风》的作者是杨晓东，出版于十年前。还有其他作品。";
  const ambiguous="可能是杨晓东。暂时无法确认。";
  for (const [prompt,answer,expected] of [
    [question,long,"《听风》的作者是杨晓东。"],
    [question+"请解释依据。",long,long],
    [question,ambiguous,ambiguous],
    ["该作家是叫“杨小东”还是“杨晓东”？","据公开摘要，通常写作“杨晓东”。此外还有其他同音人名。","据公开摘要，通常写作“杨晓东”。"],
    ["《听风》的作者是杨晓东还是杨小东？",long,"《听风》的作者是杨晓东。"]
  ]) {
    const api=createModelTools({env,model:"deepseek",fetch:async()=>output({text:answer,citations:[{ref:1,quote:"杨晓东"}]})});
    const r=await api.answerQuestion({input:{text:prompt,web:true},pages:[material]});
    assert.deepEqual(r,{text:expected,refs:[1]});
  }
});

test("只移除完整的流程自述，不删除分类结论、翻译、约定首句或用户对工具的提问",()=>{
  const {answerBody}=require("../functions/expandAgent/conversation");
  const note="这是一个逻辑问题。无需检索。",answer="关键是排除冲突。";
  assert.equal(answerBody(note+answer,"不用联网，帮我找出推理漏洞。"),answer);
  assert.equal(answerBody("这是一个论证写作任务，不需要检索。下面给出一个严密的论证。"+answer,
    "请从反面论证这个观点。"),answer);
  for (const prompt of ["这道题考察的是逻辑还是记忆？","请把上一句译为中文。",
    "请以第一句开始。","需要联网检索吗？","请把下文原样保留。"])
    assert.equal(answerBody(note+answer,prompt),note+answer);
  for(const text of ["这是一个逻辑问题。"+answer,"这是一个前提错误的推论。"+answer,"无需检索。"+answer,note])
    assert.equal(answerBody(text,"请分析这段话"),text);
});

test("名称选择保留两种原字和顺序，不把普通二选一或要求论证的问题当作辨名",()=>{
  const {nameChoices}=require("../functions/expandAgent/conversation");
  for(const options of [["小桥书屋","晓桥书屋"],["晓桥书屋","小桥书屋"]]) {
    assert.deepEqual(nameChoices("上次那间书店，是叫“"+options[0]+"”还是“"+options[1]+"”？"),options);
  }
  for (const prompt of ["这次是火山还是地震？","是叫小桥书屋还是晓桥书屋？请列出依据。","用作者的观点论证这段话。"])
    assert.equal(nameChoices(prompt),undefined);
});

test("公开页面缺少名称但索引有引文时只保留摘要，拒绝登录墙和不相关跳转",async()=>{
  const {investigate}=require("../functions/expandAgent/investigate");
  for (const mode of ["excerpt","body","denied","moved"]) {
    const snippet=mode==="denied"?"请登录后继续阅读海湾书局":"书店招牌写着海湾书局。";
    const reply=await investigate({input:{text:name,web:true,autoSearch:true,images:[],clueIds:[]}, tools:{
      plan:async()=>({needsSearch:true,queries:["书店 牌匾"]}),
      search:async()=>({status:"ok",results:[{url,title:"独立书店",snippet}]}),
      inspect:async()=>({status:"ok",url:mode==="moved"?url+"/news":url,text:mode==="body"?page.text:"开业照片",title:page.title}),
      answerQuestion:async({pages})=>({text:"叫海湾书局。",refs:pages[0].snippet?.includes("海湾书局")||
        pages[0].text.includes("海湾书局")?[1]:[]})
    }});
    assert.equal(reply.citations[0]?.kind, mode==="excerpt"?"index":mode==="body"?"page":undefined);
    assert.equal(reply.text.includes("据公开摘要"),mode==="excerpt");
  }
});

test("相近的笔名只报告可核对的用字，交换选项不改变结果，同站镜像、无关材料和纠错不能投票",()=>{
  const {reportedSpelling,nameChoices}=require("../functions/expandAgent/conversation");
  const q="写过《晚风吹过河岸》的作者，是叫“何冬林”还是“何东林”？";
  const pages=[
    {ref:1,publisher:"a.example.org",title:"晚风吹过河岸",text:"作者何东林谈短篇小说创作"},
    {ref:2,publisher:"b.example.org",title:"阅读分享",text:"专访作家何东林，代表作《晚风吹过河岸》。"},
    {ref:3,publisher:"c.example.org",title:"读者随笔",text:"作者何冬林的文字细腻"}
  ];
  for (const question of [q,q.replace("何冬林”还是“何东林","何东林”还是“何冬林")]){
    const usage=reportedSpelling(question,nameChoices(question),pages);
    assert.equal(usage.spelling,"何东林");
    assert.deepEqual(usage.refs,[1,2,3]);
    assert.equal(usage.text,undefined);
  }
  const row=pages[1];
  for(const extra of [{...row,publisher:"global.a.example.org"},
    {...row,text:"何东林与何冬林是同名吗？"},{...row,text:"纠正误写，何东林"},
    {...row,text:"运动员何东林在外地比赛"},{...row,text:"晚风吹过河岸，何冬林"}])
    assert.equal(reportedSpelling(q,nameChoices(q),[pages[0],extra,pages[2]]),undefined);
  assert.equal(reportedSpelling(q,nameChoices(q),[{...row,text:"作者何东林"},pages[2]]),undefined);
});

test("相近名字的原文提示交给答复模型，保留有依据的原话",async()=>{
  const text="写过《晚风吹过河岸》的作者，是叫“何冬林”还是“何东林”？";
  const pages=[
    {url:"https://a.example.org/report",title:"晚风吹过河岸",text:"作者何东林谈短篇小说创作"},
    {url:"https://b.example.org/story",title:"阅读分享",text:"专访作家何东林，代表作《晚风吹过河岸》。"}
  ];
  const body="这篇专访把作者的名字写作“何东林”。";
  let packet;
  const api=createModelTools({env,model:"deepseek",fetch:async(_,options)=>{
    packet=JSON.parse(JSON.parse(options.body).input[0].content[0].text);
    return output({text:body,citations:[{ref:2,quote:"专访作家何东林"}]});
  }});
  const result=await api.answerQuestion({input:{text,web:true},pages});
  assert.deepEqual(packet.bylineRefs,[1,2]);
  assert.deepEqual(result,{text:body,refs:[2]});
});
