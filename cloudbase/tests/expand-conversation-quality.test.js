"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {database}=require("./memory-db");
const {service}=require("../functions/expandAgent");
const {createModelTools}=require("../functions/expandAgent/models");
const {page,tick}=require("../../src/tests/expand-page");

// Synthetic exchanges test delivery, not the accuracy of a live language model.
// Recreate both the page and worker on each turn. Only the database survives.
const env={DEEPSEEK_API_KEY:"fixture",EXPAND_STREAM:"0"};
const output=value=>({ok:true,json:async()=>({status:"completed",output:[{
  type:"message",role:"assistant",content:[{type:"output_text",text:typeof value==="string"?value:JSON.stringify(value)}]
}]})});
function conversation() {
  const db=database();
  let threadId;
  return async function send(text,{answer,lookup,plan}) {
    const calls=[],searches=[];
    const fetch=async(_,options)=>{
      const body=JSON.parse(options.body), task=body.text?.format?.name || "compose_reply";
      const data=JSON.parse(body.input[0].content[0].text);
      calls.push({task,data});
      if (task==="route_conversation" && plan) return output({intent:"investigate",queries:[],readLinks:false});
      if (task==="route_conversation") return output(lookup ?
        {intent:"lookup",queries:[lookup.query]} : {intent:"answer",queries:[]});
      if (task==="compose_reply") return output(answer);
      if (task==="answer_question" && lookup)
        return output({text:answer,citations:[{ref:1,quote:lookup.quote}]});
      if (task==="plan" && plan) return output(plan);
      throw Error("Unexpected model request: "+task);
    };
    const api=service({db,env,knowledge:{disabled:true},skills:async()=>[],
      load:async()=>({revision:"a".repeat(16),catalog:[],warnings:[],images:[]}),
      inspector:()=>async({url})=>url===lookup?.page.url?{...lookup.page,status:"ok"}:{status:"failed"},
      modelTools:options=>{
        const tools=createModelTools({...options,fetch});
        return {modelId:tools.modelId,routeConversation:tools.routeConversation,plan:tools.plan,
          answerQuestion:tools.answerQuestion,search:async({query})=>{
            searches.push(query);
            return {status:"ok",results:lookup?[lookup.page]:[]};
          }};
      }});
    let saved;
    const ui=page(async(event,name)=>{
      if (name==="experienceApi") return {ok:true,messages:[]};
      const result=await api.dispatch("test-reader",event);
      if (event.action==="get") saved=result;
      return result;
    },"test-reader");
    await ui.mount();
    if (threadId) {ui.act("open","v1-"+threadId);await tick();}
    ui.draft(text);ui.act("send");await tick();
    await ui.poll();
    assert.equal(saved?.thread.status,"done",JSON.stringify(calls.map(c=>c.task)));
    if (threadId) assert.equal(saved.thread.id,threadId);
    threadId=saved.thread.id;
    assert.equal(saved.messages.at(-2).text,text);
    return {reply:saved.messages.at(-1),html:ui.transcript(),calls,searches};
  };
}

function ordinary(run,expected) {
  const {reply,html}=run;
  assert.equal(reply.question,true);
  assert.equal(reply.text,expected);
  assert.equal(reply.discovery,false);
  assert.equal(reply.investigation,undefined);
  assert.doesNotMatch(html,/class="ex-(?:information|findings|actions)"|data-ex="(?:continue|review|keep|exclude)"/);
}

const preface="这是一个逻辑问题。无需检索。";
for (const [purpose,text,answer,prefix=""] of [
  ["论证","有人说「座位越多，入场人数一定越多」。请指出推论的漏洞，再举一个反例。",
    "座位数只决定容量上限。即使座位从 80 个增加到 100 个，只卖出 60 张票，观众仍只有 60 人。",preface],
  ["反驳","请站在反方，回应“只要延长营业时间，销量一定上涨”。",
    "如果顾客只是把原有订单推迟到晚上，营业时间延长了，订单总数也不会增加。"],
  ["写作","给读者写两行临时闭馆通知，标明星期四、15:30 和北门。",
    "本周四 15:30 起临时闭馆。\n请从北门离馆，谢谢配合。"],
  ["闲聊","忙了一整天，陪我随便说两句吧。","辛苦了。今天有没有一件让你开心的小事？"],
  ["逐字复述","请逐字复述：“"+preface+"我只想听理由。”",preface+"我只想听理由。"],
  ["引述","请原样复述：“待复核，暂不计入新增样本。”","待复核，暂不计入新增样本。"]
]) test("通用问答 · "+purpose+"保留原题和完整答复，不借用扩线模板",async()=>{
  const run=await conversation()(text,{answer:prefix+answer});
  ordinary(run,answer);
  const written=run.calls.filter(c=>c.task==="compose_reply");
  assert.equal(written.length,1);
  assert.equal(written[0].data.text,text);
  assert.deepEqual(run.searches,[]);
  assert.deepEqual(run.reply.citations,[]);
  const last=run.html.split('<article class="ex-turn">').at(-1);
  assert.ok(last.includes(answer.replaceAll("\n","<br>")));
});

test("翻译后连续改写，重新打开对话仍保留原句、否定条件和时间关系",async()=>{
  const send=conversation(),history=[];
  for (const [text,answer] of [
    ["不要联网，翻译成英文：“如果周五不下雨，我会比约定时间早到十分钟。”",
      "If it does not rain on Friday, I will arrive ten minutes early."],
    ["再口语一点。","If it doesn't rain on Friday, I'll be there ten minutes early."],
    ["只保留中文。","如果周五不下雨，我会提前十分钟到。"]
  ]) {
    const run=await send(text,{answer});
    ordinary(run,answer);
    assert.deepEqual(run.searches,[]);
    const draft=run.calls.find(c=>c.task==="compose_reply").data;
    assert.equal(draft.text,text);
    assert.deepEqual(draft.history,history);
    if (!history.length) assert.deepEqual(run.calls.map(c=>c.task),["compose_reply"]);
    history.push({role:"user",text},{role:"assistant",text:answer});
  }
});

test("事实查证只引用本次核对的材料，重新打开后可以仅改写正文",async()=>{
  const send=conversation();
  const lookup={query:"青榆书画馆 开放时间",quote:"周三 17:30 闭馆",
    page:{url:"https://example.org/hours",title:"青榆书画馆开放安排",text:"周三 17:30 闭馆，节假日另行公告。"}};
  const text="青榆书画馆周三闭馆时间，帮忙核对。",answer="周三 17:30 闭馆。";
  const run=await send(text,{lookup,answer});
  ordinary(run,answer);
  assert.deepEqual(run.searches,[lookup.query]);
  assert.deepEqual(run.calls.map(c=>c.task),["route_conversation","answer_question"]);
  assert.equal(run.calls[1].data.evidence[0].text,lookup.page.text);
  assert.match(run.html,/href="https:\/\/example.org\/hours"[^>]*>青榆书画馆开放安排/);
  const short="下午五点半。",again=await send("不用联网，改成一句口语。",{answer:short});
  ordinary(again,short);
  assert.deepEqual(again.searches,[]);
  assert.deepEqual(again.reply.citations,[]);
  assert.equal((again.html.match(/href="https:\/\/example.org\/hours"/g)||[]).length,1);
  assert.deepEqual(again.calls.at(-1).data.history,[{role:"user",text},{role:"assistant",text:answer}]);
});

test("相同命令作为引文只复述，作为下一轮实际请求时执行扩线",async()=>{
  const send=conversation(),text="找找这句夜市招牌还有哪些类似说法。";
  const quote=await send("请原样复述：“"+text+"”",{answer:text});
  ordinary(quote,text);
  assert.deepEqual(quote.searches,[]);
  const run=await send(text,{plan:{needsSearch:true,summary:"",focus:"夜市招牌的不同说法",
    criteria:[],exclusions:[],queries:["夜市招牌 创意文案"],requireImages:false,
    requireComments:false,targetPlatforms:[],matches:[],directions:[]}});
  assert.notEqual(run.reply.question,true);
  assert.equal(run.reply.discovery,true);
  assert.equal(run.reply.investigation.intent,"explore");
  assert.ok(run.searches.length>0);
  assert.match(run.html,/data-ex="continue"/);
});
