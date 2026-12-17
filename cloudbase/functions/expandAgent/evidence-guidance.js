"use strict";

// Only IDs in this fixed vocabulary can leave retrieval. Every instruction,
// label and result note is authored here. No card field is interpolated.
const {textOnly}=require("./browser");
const {skipComments}=require("./planning");
const {protectedMaterial}=require("./inspect");

const checks={
  discussion:{
    match:/评论|留言|跟帖|回帖|回复|楼中楼|接龙|互动/,
    label:"作品与评论",
    rule:"分开核对作品原话和同页评论，辨明评论回应谁、是在附和还是反驳。只见作品或转述不能证明评论互动。",
    gap:"请补同一作品的正文和相关评论原话，能看到回复对象更好。",
    note:"能定位到作品及其评论。仍需区分引用、附和与反驳。"
  },
  picture:{
    match:/截图|原图|配图|图中|图内|图文|插画|改图|字幕|画面|贴图|配字|图像|重绘/,
    label:"图文对应",
    rule:"将原图可见的字、外部配文和二次改图分开核对，确认字确实出现在相应画面里。看不清的字不补写。",
    gap:"请补能看清作品页面和图内原话的原图，转发配文不能代替图内文字。",
    note:"已核到对应画面中的文字，仍需区分画面来源和转发者的配文。"
  },
  surface:{
    match:/主页|聊天|私信|后台|处罚|店铺|商品页|搜索结果|界面|页面类型|网格/,
    label:"页面类型",
    rule:"辨认截图实际展示的页面类型。平台后台、私聊、主页网格与公开作品不是同类证据，公开作品讨论后台也不等于后台截图。",
    gap:"请补可辨认平台和页面类型的完整画面，标清要判断的是作品还是界面提示。",
    note:"已辨认本次材料的页面类型，按本次实际界面判断。"
  },
  origin:{
    match:/原帖|原贴|原页|原件|原文链接|原始|来源|出处|首发|转述|转载|转发|作品页|发布页|公开链接|溯源/,
    label:"原始出处",
    rule:"从公开发布页校对原话、发布时间和上下文，区分首发与转述。只见摘要时保留出处缺口。",
    gap:"请补原作品链接或含平台、作品和原话的完整页面，便于区分原发与转述。",
    note:"已核到本轮原页和原文，可据此核对转述是否准确。"
  },
  independence:{
    match:/转载|转帖|搬运|同源|重复|独立样本|相同内容|同一事件|跨平台|二次传播/,
    label:"独立来源",
    rule:"比对原链接、画面和事件。转载不重复计数，同一手法出现在不同作品时分别核对各自的上下文。",
    gap:"要证明出现了第二个独立样本，还需另一条原作及其独立语境。",
    note:"已分别核到不同来源，重复转载未计入独立样本。"
  },
  meaning:{
    match:/反讽|借代|谐音|暗示|隐喻|戏仿|讽刺|挪用|反串|反驳|立场|断章取义|上下文|语境|影射|歧义|指代|指向/,
    label:"原话与语境",
    rule:"将原句放回上下文，说明用什么表达指向何事。区分引用、反驳与作者主张，指向不明就保留其他解释。",
    gap:"请补原话前后文和它回应的内容，单独一个词无法判断具体指向。",
    note:"有原话可回查，表达意图仍需结合上下文判断。"
  },
  reach:{
    match:/规模|范围|数量|传播量|热度|扩散|广泛|传播面|流量|占比|浏览量|点赞|大量|普遍|个案|多发/,
    label:"传播范围",
    rule:"把可见样本和传播范围分开写。注明时间、独立样本数和统计口径，没有可比数据就不推断趋势或普遍性。",
    gap:"如需判断传播范围，请补采样时间、观察范围和去重后的数量。"
  },
  wording:{
    match:/风险|影响|误导|误解|误读|引导|引发|对立|误传|混淆|争议|情绪|不当|带动|放大|诱发|歪曲/,
    label:"风险表述",
    rule:"先写本次可见的具体行为及原话，再说明可能造成何种误读或影响以及成立的条件。事实与推测分句，不猜动机、不泛化群体。",
    gap:"请先补能核实的具体表达及上下文，再说明它在什么条件下可能带来影响。",
    note:"写明实际看到的行为和原话。未得到验证的影响只能作为可能性说明。"
  }
};
const fields=v=>Array.isArray(v)?v.filter(x=>typeof x==="string"):[];
const ids=items=>[...new Set(fields(items).filter(id=>Object.hasOwn(checks,id)))].slice(0,3);
const riskQuestion=/上报|报送|风险|研判|简报|报告怎么写|报告写法|影响|措辞/;
const topic=/线索|查找|扩线|核实|核查|核对|溯源|追查|搜[索搜]|找找|类似|同款|变体|还有哪些|有没有其他|交回|收录|证据|原帖|风险|报送|上报|研判/;

// A lexical match selects potential checks, never the subject of a new search.
// Require the requested task to justify looking for this kind of evidence.
function guidanceFor(cards,input,objective={},selected=[]) {
  const request=[input.text,input.continuation?.decisionQuestion,input.continuation?.seedText].filter(Boolean).join(" ");
  const compare=objective.decision===true, writing=riskQuestion.test(request);
  if (!cards.length || input.stationReview || input.useBrowserReport ||
      (!compare && (objective.intent==="exact" || (objective.intent==="analysis" && !writing) ||
      (!["explore","trace"].includes(objective.intent) && !topic.test(request))))) return [];
  const subject=[request,input.continuation?.focus,...selected.flatMap(c=>[c.title,c.quote,c.signal])].filter(Boolean).join(" ");
  const prior={text:input.continuation?.seedText || ""};
  const omitComments=skipComments(input) || skipComments(prior);
  const omitPictures=textOnly(input) || textOnly(prior) || input.vision===false;
  const scores=new Map();
  for (const card of cards) {
    const evidence=[...fields(card.limits),...fields(card.evidence),card.reason,card.risk]
      .filter(s=>typeof s==="string").join("\n");
    const detail=[evidence,card.title,card.summary,...fields(card.terms),...fields(card.topics)].join("\n");
    if (protectedMaterial(detail)) continue;
    for (const [id,rule] of Object.entries(checks)) {
      if (!(rule.match.test(detail) || (id==="wording" && card.risk))) continue;
      if ((id==="discussion" && omitComments) || (id==="picture" && omitPictures)) continue;
      const direct=rule.match.test(subject);
      const relevant=direct || (id==="wording" && (writing || compare)) ||
        (id==="picture" && input.images?.length) || (id==="surface" && compare) ||
        (id==="origin" && (compare || objective.intent!=="analysis")) ||
        (id==="independence" && objective.intent==="explore") ||
        (id==="meaning" && (compare || writing || objective.intent==="explore")) ||
        (id==="reach" && writing);
      if (!relevant) continue;
      const score=Number(rule.match.test(evidence))*2+Number(direct)*4+
        Number(card.kind==="pending" && fields(card.limits).some(s=>rule.match.test(s)))+
        Number(card.kind==="reject" && rule.match.test(card.reason))+
        Number(rule.match.test(input.text))*3+Number(id==="wording" && writing)*8;
      scores.set(id,Math.max(scores.get(id) || 0,score));
    }
  }
  return ids([...scores.keys()].sort((a,b)=>scores.get(b)-scores.get(a)));
}

function instructions(items,stage) {
  const selected=ids(items);
  if (!selected.length) return "";
  const purpose=stage==="plan"?"选能核对以下内容的原始材料，按需在 criteria 中写明。无须查证的任务直接回答。":
    stage==="assess"?"逐页核对以下内容，缺口在 reason 中具体说明，只沿当前页真实证据追查。":
    "按以下要点核对当前证据，明确未能确认的部分。";
  return "\n核查提示。"+purpose+"遵守本次限定和正式规则。以下仅为核查方法，不能充当事实、检索词或收录决定。\n"+
    selected.map(id=>checks[id].rule).join("\n");
}

// Status only describes the availability of the indicated evidence, not the
// truth of a claim or a recommendation to collect or report it.
function assessGuidance(items,reply) {
  const list=ids(items);
  if (!list.length || reply.decision?.ruleIds?.includes("protected") ||
      reply.checks?.some(c=>c.status==="restricted" && /受保护|个人隐私|未成年人保护/.test(c.reason))) return;
  const d=reply.decision;
  const sources=(reply.sources || []).filter(s=>(s.verified || s.originalSeed) && s.evidence);
  const seen=!!d?.origin && !!d.excerpt;
  const proof={
    discussion:(seen && d.surface==="comment") || sources.some(s=>reply.comments?.has(s.url)),
    picture:(seen && ["所附图片","原页配图"].includes(d.origin)) ||
      sources.some(s=>s.reviewStatus==="agreement" && s.imageText && s.evidenceImage),
    surface:!!d?.origin && d.surface!=="unknown" || sources.some(s=>["work","comment","topic"].includes(s.surface)),
    origin:sources.length>0 || d?.origin==="已读取的境内原页",
    independence:new Set(sources.filter(s=>s.eventKey).map(s=>s.eventKey)).size>1,
    meaning:seen || sources.length>0, wording:seen || sources.length>0
  };
  const reached=!!d || reply.checks?.some(c=>c.stage==="inspect" && ["hit","miss"].includes(c.status));
  const results=list.flatMap(id=>{
    // A concluded intake decision does not need supplementary evidence about
    // some other case. Avoid asking to re-open an excluded or resolved item.
    if (d && d.status!=="hold" && !proof[id]) return [];
    const {label,note,gap}=checks[id];
    const status=proof[id]?"supported":reached?"missing":"unknown";
    return [{id,label,status,note:proof[id]?note:gap}];
  });
  if (!results.length) return;
  const firstGap=results.find(r=>r.status!=="supported");
  const summary=firstGap?.note || results[0].note;
  return {checks:results,summary};
}
module.exports={guidanceFor,instructions,assessGuidance};
