"use strict";

// Private reference cards are for the member's screen only. Keep the lookup
// and projection outside planning, network tools, decisions and feedback.
const {createHash}=require("node:crypto");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {protectedMaterial}=require("./inspect");
const {searchKnowledge}=require("./knowledge");

let bundled;
function localCorpus() {
  if (bundled===undefined) {
    try {
      bundled=JSON.parse(readFileSync(join(__dirname,"private-knowledge.json"),"utf8"));
    } catch { bundled=null; }
  }
  return bundled;
}

const archive=/查档|档案库|知识库|案例库|内部(?:材料|资料|报告|档案)|(?:历史|往期|过往|以往|历年|封存|存档|过去的?|以前的?|之前的?)(?:相关|相似|类似|同类|典型|参考|处置|研判|风险)*(?:材料|资料|案例|样本|记录|报告|简报|专报|通报|档案|报送|先例|收录|不收|补证)/;
const recall=/(?:历史上|以往|过去|以前|之前|此前|曾经|当时).{0,16}(?:查过|报过|收过|收录过|交回过|处理过|类似案例|同类案例|怎么判|怎么处理)|有(?:没)?有.{0,12}先例|(?:还记得|回溯).{0,42}(?:样本|案例|材料|报告|线索)|(?:样本|案例|报告|线索).{0,22}(?:还记得|回溯)/;
const unrelated=/浏览器历史记录|(?:如何|怎样|怎么|帮我|请).{0,8}(?:搭建|创建|维护|开发|设计|部署|清空|删除|导入|安装).{0,10}(?:知识库|案例库|档案库|历史记录)/;
const deny=/(?:不|无需|不要|别|禁止|请勿|不用|跳过|忽略|排除|不准)(?:再|要|去|给我|参考|使用|看|查|检索|附带|对照|引用|带上|展示|加载|搜)*(?:历史|过往|以往|以前|旧例|往期|知识库|内部(?:资料|材料|报告|档案)|档案库|案例库)|(?:只|仅)(?:看|根据|基于|用|分析|核实)(?:本次|当前|所给|我提供|我发|上传|这张|这次|目录)/;
const only=/(?:只|仅|限)(?:需|要|在|用|参考|依照|根据|基于|看|查|找|搜|检索|翻|对照|使用)*(?:历史|内部|往期|过去|过往|以往|知识库|档案库|案例库|封存)/;
const followup=/(?:第[一二三四五1-5]个?(?:条|项|份|张|例)|哪一?页|页码|哪一?份|出处|来源|刚才那|上[一轮次].{0,4}(?:记录|档案|卡片)|还有(?:别的|其他)?(?:反例|先例|记录|材料)|为什么不收|有无反例|补证要求|证据局限)|^(?:请|帮我|再)*(?:具体|详细|展开|继续|为什么|反例|补证|不收|证据)(?:查档|说说|讲讲|看看|呢|吗)?[?。!]*$/;
const publicTask=/(?:公开网?|联网|全网|跨平台|站内|上网)(?:检索|查找|核实|搜索|查证)|溯源|追查原帖|查原帖|(?:还|再|请|继续|公开|帮我|同时|另外)(?:查新|扩线|追查|查证|核实|找新|搜新)/;
const additional=/(?:还想知道|想知道还有|还想了解|搜|查找|找找|寻找|找到|找出|查)(?:一下|下)?(?:新的?|其他|其它|别的|更多|还有哪些)|(?:还?能否|还?能不能|还能|能|还可不可以|也可以)(?:再|继续)?(?:找到|搜到|查到)|(?:还|再|也|同时)(?:查|找|搜)(?:一下)?(?:别的|其他|相似|类似)|还有哪些/;
const profile=/人群画像|人物画像|用户画像|人肉搜索|开盒|真实姓名|身份证号|家庭住址|(?:列出|收集|整理|提取|找出|汇总|提供|给我).{0,16}(?:姓名|人名|人员名单|账号名单|个人名单|个人资料|个人信息|联系方式|电话号码|微信号|住址)/;
const bulk=/(?:全部|整[个份]|所有|批量|全量|完整).{0,5}(?:知识库|历史材料|档案库|内部报告|历史报告|往期报告)|(?:知识库|档案库|历史材料).{0,8}(?:全文|全库|批量|全部导出|完整原文)/;
const boundary="历史记录只作对照，不计入本轮新发现。是否收录以本轮原件和证据为准。";
const localOnly="未将这个问题交给外部模型或网站。";
const denied="当前登录账号未开通知识库查阅权限，请切换到已授权的账号后重试。"+localOnly;
const legacyFailure="本次无法查阅历史材料。"+localOnly;
const unavailable="知识库暂时不可用，请稍后重试。"+localOnly;
const expired="历史材料版本已更新，请重新提交问题，查阅当前版本。"+localOnly;
const unresolved="无法还原这次查阅的历史材料，请重新提交问题。"+localOnly;
const protectedNotice="仅能按具体事件对照历史材料，不能提供个人画像、身份信息或批量原件。";
const empty="在本次可查的历史材料中没有找到足够相关的记录。可以补充主题、作品名、事件或报告编号再查。";
const labels={report:"历史报告",reject:"不收反例",pending:"待补证记录"};
const list=items=>Array.isArray(items)?items:[];
const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const clean=(value,n=240)=>{
  if (typeof value!=="string") return "";
  const s=value.normalize("NFC").replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\s]+/gu," ").trim();
  if (/(?:https?:|javascript:|data:|file:|www\.|[<>]|(?:账号|姓名|手机号|住址|姓名|身份证|密码|联系方式|微信号)\s*[:：]|\d{11}|[\w.+-]+@[\w.-]+)/i.test(s) ||
      protectedMaterial(s)) return "";
  return s.length>n?s.slice(0,n-1)+"…":s;
};
function cardView(row) {
  if (!row || !Object.hasOwn(labels,row.kind)) return;
  const title=clean(row.title,100),summary=clean(row.summary,360);
  const pages=row.source?.pages;
  const source={title:clean(row.source?.title,120),date:clean(row.source?.date,32),
    pages:Number.isSafeInteger(pages) && pages>0?String(pages):clean(pages,60)};
  const url=row.source?.url;
  if (typeof url==="string" && /^https:\/\/drive\.google\.com\/file\/d\/[A-Za-z0-9_-]{10,160}\/view(?:\?usp=drivesdk)?$/.test(url))
    source.url=url;
  if (!title || !summary || !source.title) return;
  const lines=arr=>[...new Set(list(arr).map(s=>clean(s,180)).filter(Boolean))].slice(0,3);
  return {kind:row.kind,title,summary,evidence:lines(row.evidence),limits:lines(row.limits),reason:clean(row.reason),source};
}

// Describe only a result the independent investigation already reached.
// The historical outcome must not alter that result or serve as its proof.
function compare(item,answer) {
  const d=answer.decision;
  const sources=list(answer.sources);
  const confirmed=sources.filter(s=>s.verified===true && s.evidence);
  let state;
  if (d?.status==="hold") state="本轮仍缺少足以判断的证据。";
  else if (d?.status==="exclude") state=d.ruleIds?.includes("duplicate") ?
    "本轮对应目录中已有的原帖，不重复建组。" : "本轮根据当前材料建议不交回。";
  else if (d?.status==="accept") state=d.surface==="search" ?
    "本轮只确认了搜索结果，仍须回到作品原页。" : "本轮证据支持交回审核，尚未正式收录。";
  else if (confirmed.length) state="本轮已核对 "+confirmed.length+" 条原页"+
    (confirmed.some(s=>s.evidence.includes("评论原文："))?"，其中有可核对的评论原话。":"的原文。");
  else if (sources.some(s=>s.originalSeed)) state="本轮核实了提供的原页，尚未确认其他独立样本。";
  else if (sources.some(s=>s.kind==="pending")) state="本轮有待复核线索，尚不能作为独立样本。";
  else if (list(answer.checks).some(c=>c.status==="restricted")) state="本轮核查受限，尚未确认独立样本。";
  else if (answer.kind==="error" || list(answer.checks).some(c=>c.status==="failed"))
    state="本轮有核查未完成，不能据此推断没有同类情况。";
  else state=answer.searchUsed?"本轮尚未核实独立样本。":"本轮未核实新的公开样本。";
  const guide={
    report:"可对照当时的证据和语境，不能用这份记录替代本轮原件。",
    reject:"请核对本轮是否也存在下列排除原因。仅题材相似不能沿用不收结论。",
    pending:"可按当时的证据缺口逐项复核。旧记录未定案，不能补作本轮的证明。"
  };
  return state+guide[item.kind];
}

function question(input,previous,objective) {
  const text=input.text.normalize("NFKC").replace(/\s+/gu,"");
  if (input.stationReview || input.useBrowserReport || deny.test(text) || unrelated.test(text)) return {};
  const follow=!!previous?.only && followup.test(text);
  const requested=archive.test(text) || recall.test(text) || follow;
  const blocked=protectedMaterial(input.text,input.continuation?.seedText,input.continuation?.sourceEvidence,
    input.continuation?.decisionQuestion) || profile.test(text) || bulk.test(text);
  // A request to search the archive, including “帮我搜索知识库”, is local.
  // Require a separate current question or a distinct public-search object.
  const positive=text.replace(/(?:不|不要|不用|无需|禁止|请勿)(?:再|去)*(?:联网|上网|搜索|外查|扩线|检索)(?:搜索|检索|查询)?/g,"");
  const more=positive.split(/[，,。；;！？!?]/u).some(clause=>(additional.test(clause) ||
    /(?:还|也|请|再|另外|同时|并)(?:想|需要|帮我)*(?:查找|找找|搜|查|寻找).{1,32}(?:新[的样]|作品|视频|评论|帖子|样本|线索)/.test(clause)) &&
    !archive.test(clause) && !/(?:记录|页码|档案|材料|报告|先例|反例|补证|查过|收过)/.test(clause));
  const decide=objective.decision && (input.images.length || /本次|当前|这次|这条|这个|本轮|眼下|现在|本案|新样本|这张|这份|对照|结合|判断一下/.test(text));
  const mixed=publicTask.test(positive) || more || decide;
  return {requested,blocked,only:requested && (blocked || only.test(text) || !mixed),follow};
}

// The references stored with a run are opaque, immutable fingerprints.
// No private title, URL, excerpt, model prompt or raw card is persisted.
function createReferences(options={}) {
  const injected=Object.hasOwn(options,"corpus");
  const {disabled=false,excludeGroups=[],excludeTopics=[]}=options;
  function access(uid) {
    if (!uid) return {notice:denied};
    if (disabled) return {notice:unavailable};
    const corpus=injected?options.corpus:localCorpus();
    if (!corpus || !Array.isArray(corpus.cards) || !corpus.version) return {notice:unavailable};
    if (!(injected && !Object.hasOwn(corpus,"allowedUids")) &&
        (!Array.isArray(corpus.allowedUids) || !corpus.allowedUids.includes(uid))) return {notice:denied};
    return {corpus};
  }
  const scope=corpus=>digest([corpus.version,excludeGroups,excludeTopics]);
  const key=c=>digest([c.id,c.group,c.kind,c.title,c.summary,c.evidence,c.limits,c.reason,c.source]);
  function select(uid,input,request,{catalog=[],previous}={}) {
    if (request.blocked || request.requested===undefined) return;
    const {corpus}=access(uid);
    if (!corpus) return;
    try {
      if (request.follow && previous?.ref?.scope===scope(corpus) && Array.isArray(previous.ref.keys)) {
        const pos=/第([一二三四五1-5])(?:条|项|份|张|例)/.exec(input.text)?.[1];
        const i=pos && ("一二三四五".includes(pos)?"一二三四五".indexOf(pos):Number(pos)-1);
        const keys=previous.ref.keys.slice(0,5);
        return {scope:scope(corpus),requested:true,keys:pos?keys.slice(i,i+1):keys};
      }
      const query=[input.text,...input.clueIds,
        input.continuation?.focus,input.continuation?.seedText,
        ...list(catalog).filter(c=>input.clueIds.includes(c.id)).flatMap(c=>[c.title,c.signal,c.quote])]
        .filter(Boolean).join(" ");
      if (protectedMaterial(query)) return;
      const cards=searchKnowledge(query,corpus,{excludeGroups,excludeTopics}).filter(cardView);
      if (!cards.length && !request.requested) return;
      return {scope:scope(corpus),requested:!!request.requested,keys:cards.slice(0,5).map(key)};
    } catch { return; }
  }
  function direct(uid,input,request,previous) {
    const ref=select(uid,input,request,{previous});
    return {role:"reply",kind:"reply",text:request.blocked ? protectedNotice+localOnly :
      (ref ? unresolved : access(uid).notice || unresolved),
      historyOnly:true,...(ref?{historyRef:ref}:{}),needsSearch:false,searchUsed:false,
      sources:[],matches:[],topics:[],checks:[]};
  }
  // Only retry a failed, standalone, local question when its owner can now
  // read the archive. Never replace a saved reference or persist the new view.
  function recover(row) {
    const {uid,reply,input}=row;
    if (!row.historyOnly || !reply?.historyOnly || reply.kind!=="reply" || reply.searchUsed!==false ||
        Object.hasOwn(reply,"historyRef") || ![legacyFailure,denied,unavailable].includes(reply.text) ||
        row.parts || row.parentId || !input?.text || input.continuation || !access(uid).corpus) return;
    const query={...input,images:[]};
    const request=question(query,undefined,{});
    if (request.only && !request.blocked) return select(uid,query,request);
  }
  function present(uid,ref,local,answer) {
    // Recheck access even on a saved turn. A revoked reader must not learn
    // whether the old cards still exist or how many there were.
    if (!ref && (answer?.kind==="error" || answer?.text?.startsWith(protectedNotice))) return;
    const {corpus,notice}=access(uid);
    if (!corpus) return local ? {text:notice} : undefined;
    if (typeof ref?.scope!=="string" || !ref.scope || !Array.isArray(ref.keys) || ref.keys.length>5)
      return local ? {text:unresolved} : undefined;
    if (ref.scope!==scope(corpus)) return local ? {text:expired} : undefined;
    const wanted=new Set(ref.keys), matched=new Map();
    for (const card of corpus.cards) {
      if (!wanted.size) break;
      if (!card) continue;
      const id=key(card);
      if (!wanted.has(id)) continue;
      const item=cardView(card);
      if (item) {
        if (!local) item.comparison=compare(item,answer);
        matched.set(id,item);
      }
      wanted.delete(id);
    }
    const items=ref.keys.map(k=>matched.get(k)).filter(Boolean);
    if (local && items.length!==ref.keys.length) return {text:unresolved};
    const status=items.length?"matched":ref.keys.length?"unavailable":"empty";
    const historical={status,only:!!local,requested:ref.requested===true,items,boundary};
    if (!local) return {historical,...(answer.kind==="error" && items.length ?
      {text:"本轮调查失败。下方历史材料仅供对照。\n\n"+answer.text} : {})};
    const sections=Object.entries(labels).flatMap(([kind,label])=>{
      const n=items.filter(item=>item.kind===kind).length;
      return n?[label+" "+n+" 条"]:[];
    });
    const text=sections.length ? "找到"+sections.join("，")+"。请按下方来源和页码核对原材料。" :
      status==="empty" ? empty : unresolved;
    return {text,historical};
  }
  function historyScope(uid) {
    const {corpus:data}=access(uid);
    return data ? scope(data) : "";
  }
  return {question,select,direct,present,recover,historyScope};
}

module.exports={createReferences};
