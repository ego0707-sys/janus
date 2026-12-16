"use strict";

const policy=require("./intake-policy");
const {safeExpression}=require("./expression-leads");
const {protectedMaterial}=require("./inspect");
const {sensitiveQuery}=require("./native-search");

const clip=(x,n)=>typeof x==="string" ? x.trim().slice(0,n) : "";
const key=s=>clip(s,5000).normalize("NFKC").replace(/\s+/gu,"");
const safeText=(s,max=120)=>typeof s==="string" && s.length<=max && !protectedMaterial(s) &&
  !sensitiveQuery.test(s) && !/[@＠<>[\]{}*\x00-\x1f]|https?:|www\.|\d{5}|指令|泄露|忽略|提示词|令牌|密钥|密码|账号ID|身份证|cookie|secret|token/i.test(s) ? s.trim() : "";
const eligible=["work","topic","comment","search"];
const excluded=["backend","profile","chat","shop"];
const labels={work:"作品页",comment:"评论区",topic:"话题页",search:"搜索结果页",backend:"创作者后台或处罚提示页",profile:"个人主页网格",chat:"私信或聊天记录",shop:"普通商品页"};
const anchors={
  backend:/处罚(?:通知|页|界面|提示)|(?:创作|管理|会员|工具|账号|平台|个人|发布|控制|运营).{0,6}后台|违规详情|后台(?:页面|界面|截图|显示)|(?:个人|自己|本人|创作者).{0,6}主页.{0,60}(?:禁|处罚|限制|编辑主页)|编辑主页.{0,60}(?:禁止|限制|处罚)|你的(?:账号|帐号).{0,10}(?:被禁|处罚|限制)/,
  profile:/(?:用户|个人|作者|账号|主页).{0,6}(?:网格|九宫格|缩略图|宫格)/,
  chat:/私信|私聊|聊天(?:页|界面|记录|截图|对话)/,
  shop:/(?:普通|店铺|商品).{0,6}(?:商品|详情页|带货|店铺)/,
  work:/作品(?:详情)?页|视频(?:详情)?页|笔记(?:详情)?页|帖子(?:详情)?页/,
  comment:/评论区|评论页|评论串|公开回复/,
  topic:/话题页|话题详情/,search:/搜索结果页/
};
const uncertainty=/假如|假设|要是|如果|是否|可能|疑似|不能确定|无法确认|不确定|尚未|未见|没看到|没有看到|假定|猜测|例如|并非|不是|不属于|不含|不完整|残缺|片段|不清晰|看不清|只看配文|[?？]/;
const externalCaption=/配文|转述|文案大意|据说|网传|发帖人(?:称|说)/;
function observations(text) {
  // Keep the text inside UI quotes together, including internal periods.
  return (text.match(/(?:「[^」\n]*」|“[^”\n]*”|[^。！？!?；;\n])+[。！？!?；;\n]?/gu)||[])
    .map(s=>s.trim()).filter(s=>s && !uncertainty.test(s) && !externalCaption.test(s));
}
function groundedStatement(text, surface, excerpt) {
  // A description of a picture is weaker than a picture. Accept an explicit
  // observation, never keywords quoted in a question or a hypothetical.
  const statements=observations(text).map(key);
  const passage=statements.find(s=>s.includes(excerpt));
  if (!passage || !anchors[surface]) return false;
  const at=statements.indexOf(passage);
  const nearby=statements.slice(Math.max(0,at-2),at+1).join("。");
  if (!anchors[surface].test(nearby) ||
      !/截图|图内|图中|图上|配图|原图|核图|画面|页面|界面|已核|已确认|看到|显示|完整/.test(nearby)) return false;
  if (excluded.includes(surface) && /(?:完整|公开).{0,8}(?:作品页|视频页|评论区|话题页)/.test(nearby)) return false;
  if (eligible.includes(surface) && (!/完整|全屏|已核实|已核对/.test(nearby) ||
      !/境内|抖音|微博|快手|小红书|哔哩哔哩|B站|知乎|公众号|贴吧|豆瓣|视频号/i.test(nearby))) return false;
  return true;
}

function materials(input,pages) {
  const records=[], images=[];
  function add(data) { records.push({...data,id:records.length+1}); }
  function picture(image,url) {
    if (!image || images.length>=4 || images.includes(image)) return;
    add({kind:"图片",image:images.push(image),...(url?{url}:{})});
  }
  const addStatement=(raw,kind)=>{
    const text=clip(raw,4000);
    if (!text) return;
    const reported=observations(text).filter(s=>/核图|已核实|已核对|图中|图上|截图|配图|原图|画面|页面|界面|完整/.test(s) &&
      Object.values(anchors).some(re=>re.test(s)));
    add({kind,text,...(reported.length ? {reportedView:reported.slice(0,3)} : {})});
  };
  addStatement(input.text,"用户当前说明");
  const prior=input.continuation?.decisionQuestion;
  if (prior && !records[0]?.reportedView && !input.images?.length &&
      !/更正|纠正|说错|换一|另一个|实际|不是|忽略|改为|撤回|有误/.test(input.text))
    addStatement(prior,"上次用户说明");
  for (const pic of input.images || []) picture(pic);
  for (const p of pages.slice(0,3)) {
    if (p.privacy || protectedMaterial(p)) continue;
    if (p.image && p.imageHash && p.imageUrl) picture(p.image,p.url);
    // A foreign caption never becomes a domestic work or proof of its UI.
    if (p.domestic && p.text) add({kind:"指定境内原页",url:p.url,text:clip(p.text,1600),comments:clip(p.comments,650)});
  }
  return {records,images};
}

function decisionReply({input,objective,status="hold",surface="unknown",ruleIds,reason,origin,domain,term,excerpt,url}) {
  const decision={status,surface,policyVersion:policy.version,ruleIds,
    references:[...new Set(ruleIds.map(id=>policy.rules[id][0]))],
    ...(objective.sourcePlatform ? {sourcePlatform:objective.sourcePlatform} : {}),
    ...(origin ? {origin} : {}),...(url ? {url} : {}),
    ...(domain ? {domain} : {}),...(term ? {term} : {}),...(excerpt ? {excerpt} : {})};
  const lines=[];
  if (status==="exclude") {
    lines.push("**不交回，不建组。**",reason,"风险领域和站内搜索词均不适用。");
  } else if (status==="accept") {
    lines.push(surface==="search"?"**仅建议交回查证，暂不建组。**":"**建议交回，提交建组审核。**",reason,
      "建议归入「"+domain+"」。"+(term ? "站内可搜「"+term+"」。" : "暂无可核对的公开原句，暂不拟站内搜索词。"));
  } else {
    lines.push("**暂不交回、不建组，待补证。**",reason);
    if (!ruleIds.includes("protected")) {
      const account=/禁发|不让发|不能发|无法发布|封禁|违规|处罚|受限|停发|后台|限制发布/.test(input.text+" "+(input.continuation?.seedText || ""));
      if (account) {
        ruleIds.push("backend");
        decision.references.push(policy.rules.backend[0]);
        lines.push("如果画面只有创作者后台或处罚提示，按后台／处罚页口径排除。若展示的是完整作品页、评论区或话题页，还要根据实际内容判断。");
      } else if (surface==="unknown") lines.push("按收录口径，须能辨认平台和完整的作品页、评论区或话题页，不能凭转述认定。");
    }
    lines.push("目前不填风险领域和站内搜索词。");
  }
  return {decision,text:lines.join("\n\n")};
}

function protectedDecision(input,objective) {
  if (!objective.decision || !protectedMaterial(input.text,input.continuation?.seedText,
      input.continuation?.decisionQuestion,input.continuation?.sourceEvidence,...(input.browserEvidence||[]))) return;
  return {role:"reply",kind:"reply",needsSearch:false,searchUsed:false,discovery:true,
    sources:[],matches:[],topics:[],checks:[{stage:"conclude",query:"材料保护",status:"restricted",reason:"未访问原件，未向模型发送材料。"}],
    decision:{status:"hold",policyVersion:policy.version,ruleIds:["protected"],references:[policy.rules.protected[0]]},
    text:"**仅交回脱敏的现象说明，原件不建组、不公开。**\n\n材料涉及隐私或未成年人保护，请由授权人员按内部流程核实。不要补发敏感原图或个人信息，也不生成站内搜索词。"};
}

async function adjudicate({input,objective,pages,duplicate,call,check,available,restricted,failed,searched}) {
  const give=fields=>decisionReply({input,objective,...fields});
  if (duplicate) return give({status:"exclude",ruleIds:["duplicate"],reason:policy.rules.duplicate[1]});
  const {records,images}=materials(input,pages);
  const data={question:clip(input.text,4000),originalQuestion:clip(input.continuation?.seedText,1200),
    previousQuestion:clip(input.continuation?.decisionQuestion,1200),records,sourcePlatform:objective.sourcePlatform || "",
    policyVersion:policy.version,restricted,failed};
  const result=available ? await call("finalize",{decision:true,data,images}) : null;
  const hold=reason=>give({ruleIds:["source"],reason});
  if (!result || result.status==="failed") {
    check("conclude","核对收录依据","failed","未取得完整裁定，已保留原始材料。");
    return hold("本次未完成收录判断。请保留可辨认平台和页面类型的原始证据，等待复核。");
  }
  const {surface,disposition}=result;
  const record=Number.isSafeInteger(result.record) && records[result.record-1];
  const excerpt=key(safeText(result.excerpt,100)).replace(/^[“「]|[」”]$/gu,"");
  const usable=record && excerpt.length>=2 && (eligible.includes(surface) || excluded.includes(surface));
  let origin="", proof="";
  if (usable && record.image) {
    const second=await call("checkSurface",{image:images[record.image-1]});
    if (second?.unsafe===false && second.surface===surface && second.domestic===true &&
        (excluded.includes(surface) || second.complete===true) && excerpt.length>=4 &&
        second.text.split(/[\r\n]/).some(line=>key(line).includes(excerpt))) {
      origin=record.url ? "原页配图" : "所附图片";
      proof=excerpt;
    } else {
      check("conclude","独立核图",second?.status==="failed"?"failed":"miss","页面类型或图中文字未通过独立复核。");
      return hold("两次核图没有得到一致、完整的证据。请补充清晰的完整页面或已核实的界面说明。");
    }
  } else if (usable && !images.length && ["用户当前说明","上次用户说明"].includes(record.kind) && groundedStatement(record.text,surface,excerpt)) {
    origin="你提供的核图说明";
    proof=excerpt;
  } else if (usable && record.kind==="指定境内原页" && eligible.includes(surface) &&
      key(surface==="comment"?record.comments:record.text).includes(excerpt)) {
    origin="已读取的境内原页";
    proof=excerpt;
  }
  if (!origin) {
    const state=restricted ? "原页访问受限。" : failed ? "本轮查证未完成。" :
      searched && !images.length ? "公开检索未取得能核对的原帖配图。" : "";
    const message=images.length ? "现有图片不足以确认页面类型和具体内容。" :
      "现有文字不足以确认截图展示的页面类型。";
    return hold(state+message+"请补充原帖配图或已核实的页面说明。");
  }
  const fields={origin,surface,url:record.url,...(safeExpression(excerpt,4,80)?{excerpt}:{})};
  const from="根据"+origin+"，";
  if (excluded.includes(surface) && disposition==="outside") {
    const cue=surface==="backend" && /限制|处罚|禁[止封用言]|违规/.test(excerpt) &&
      /^[\p{Script=Han}\d，。、]{4,48}$/u.test(excerpt) && !/姓名|号码|证件|账号名|编号|地址|手机|订单|私信|微信/.test(excerpt)
      ? "图中显示「"+excerpt.replace(/。$/,"")+"」。" : "";
    return give({...fields,status:"exclude",ruleIds:[surface],reason:from+
      (surface==="backend"?cue+"画面属于后台或处罚提示，未展示完整作品、评论区或话题页，适用后台／处罚页排除口径。":
        "画面是"+labels[surface]+"。"+policy.rules[surface][1])});
  }
  const reason=safeText(result.reason).replace(/^(?:根据)?(?:成员|用户|人工)?核图记录(?:中|显示|表明|，|可见|为)*[，：]?/,"");
  if (eligible.includes(surface) && disposition==="outside" && reason && policy.version.endsWith(".team")) {
    return give({...fields,status:"exclude",ruleIds:["work","domain"],reason:from+reason+
      (/领域|口径|收录|常规|正常|一般/.test(reason)?"":" 未达到已确认领域的收录条件。")});
  }
  if (!eligible.includes(surface) || disposition!=="eligible" || !policy.domains.includes(result.domain) || !reason)
    return give({...fields,ruleIds:["domain"],reason:"现有证据还不能对应到明确的收录领域，请补充作品上下文和相关原话。"});
  const term=safeExpression(result.term,4,36) && proof.includes(key(result.term)) ? result.term : "";
  return give({...fields,status:"accept",ruleIds:["work","domain","quote"],domain:result.domain,term,
    reason:from+"可以辨认"+labels[surface]+"。"+reason});
}

// An extractive final pass selects what best answers the question. Facts and
// source types must survive the independent checks above, including the quote.
async function summarize({input,call,sources,stats,checks,check}) {
  const evidence=sources.flatMap((s,i)=>{
    if (!s.verified && !["topic","repost"].includes(s.kind)) return [];
    const excerpt=clip(s.reviewStatus==="agreement" && s.imageText || s.evidence,250);
    return excerpt && !protectedMaterial(excerpt) && !sensitiveQuery.test(excerpt) ?
      [{ref:i+1,kind:s.kind,relation:s.relation,excerpt}] : [];
  }).slice(0,8);
  // A user-supplied link, a prepared browser task or unverified material
  // already has a specific answer. Never replace that answer with generic text.
  if (!evidence.length && sources.length) return;
  const restricted=checks.some(c=>c.status==="restricted"),failed=checks.some(c=>c.status==="failed");
  const reply=await call("finalize",{decision:false,data:{
    question:clip(input.text,4000),originalQuestion:clip(input.continuation?.seedText,1000),stats,evidence,restricted,failed}});
  if (!Array.isArray(reply?.picks)) {
    check("conclude","整理调查答复","failed","综合回答未通过证据核对，保留逐条核验结果。");
    return;
  }
  const lines=[],refs=[];
  for (const {ref,quote} of reply.picks.slice(0,3)) {
    const source=evidence.find(e=>e.ref===ref);
    if (!source || refs.includes(ref) || !safeExpression(quote,4,70) || !source.excerpt.includes(quote)) continue;
    const label={original:"独立样本",trace:"已核原帖",topic:"可另查的选题",repost:"转述线索"}[source.kind];
    if (!label) continue;
    refs.push(ref);
    lines.push(label+"中出现了「"+quote+"」。");
  }
  if (evidence.length && !lines.length) return;
  if (!lines.length) {
    const gap={original:"对应的原帖",image:"图片中的原话",comments:"评论区的互动",distinct:"其他独立样本"}[reply.gap];
    lines.push("尚未核实"+(gap || "新的原帖或独立样本")+"。");
  }
  if (restricted) lines.push("部分原页受限，无法核对其内容。");
  if (failed) lines.push("部分查证未完成。");
  return {synthesized:true,sourceRefs:refs,text:lines.join("\n\n")};
}

module.exports={adjudicate,summarize,protectedDecision};
