"use strict";

const {createHash} = require("node:crypto");
const {methodSkill,offlineOnly} = require("./materials");
const {classify,skipComments,scopeOf,soundtrackSkills} = require("./planning");
const {textOnly} = require("./browser");
const {learnedGuidance} = require("./skill-loop");

// A team's confirmed procedure can prioritize known actions. It cannot
// introduce a tool, a target, a search term, a budget or evidence.
const methods = {
  exact: {
    cue:/原话|原句|整句|原文检索|精确搜|精准搜|直接搜|搜全句|完整(?:的)?(?:句子|话术)/,
    step:"用已提供的原句精确检索",stop:"已找到足够候选时不重复换词"
  },
  covers: {
    cue:/封面|主图|缩略图|搜索结果页|结果页.{0,8}(?:看图|扫图)/,
    step:"先比对结果页主图，去重后再打开作品",stop:"同一张图重复出现时不重复抽查"
  },
  comments: {
    cue:/评论区|评论|跟帖|热评|楼中楼|回帖|留言|回复/,
    step:"抽查不同来源的公开评论，区分原帖和回复",stop:"重复讨论没有新表达时结束抽样"
  },
  visuals: {
    cue:/配图|贴图|图中文字|画面中(?:的)?文字|图上.{0,4}字|改图|图集|字幕|识图|截图|视频画面|评论.{0,6}图片|OCR/i,
    step:"核对可见画面中的文字与所属作品",stop:"无法确认图片归属时仅保留为候选"
  },
  cross: {
    cue:/境外|海外|外网|站外|跨平台|外站|其他平台|其它平台|推特|Twitter|X平台|公开报道|媒体转述|多平台/i,
    step:"对照其他平台的公开转述，寻找能回到原帖的线索",stop:"同源转述不重复追查"
  },
  source: {
    cue:/原帖|原贴|原页|原作品|原视频|首发|出处|溯源|追溯/,
    step:"回到原页核对出处与时间",stop:"只有转述时不认定原帖"
  }
};
const intents = {
  exact:["exact","covers","source"],
  explore:["comments","cross","visuals","covers","source"],
  trace:["source","exact","visuals","cross"],
  decision:["source","visuals"],
  analysis:[],
  other:[]
};
// A packaged action is never inferred by matching a member's published text.
const soundtrackName="从公开混剪回查配乐和同页评论";
const nameMatches = (text,actions) => actions.some(a => a==="soundtrack" ?
  /配乐标注|音乐卡片|曲目标签|混剪回查/.test(text) : methods[a]?.cue.test(text));
const platforms = text => String(text).match(/抖音|快手|小红书|微博|哔哩哔哩|B站|视频号|知乎|豆瓣|贴吧/g) || [];

// Include a method vote only when a whole-run review identifies one method
// actually used. Do not assign success/failure to all methods on a page vote.
function methodVote(reply,item) {
  if (item.index !== -1 || !item.reason || !["keep","exclude"].includes(item.decision)) return;
  const applied = new Set(reply.investigation?.appliedMethods || []);
  const all = reply.experience?.methods || [];
  let mentioned = all.filter(m => item.reason.includes(m.name));
  if (!mentioned.length) mentioned = all.filter(m => applied.has(m.name) && nameMatches(item.reason,m.actions));
  if (mentioned.length !== 1 || !applied.has(mentioned[0].name) || !mentioned[0].revision) return;
  const {revision,intent} = mentioned[0];
  return {revision,intent};
}

function reviewCounts(entries,revision,intent) {
  let kept=0, excluded=0;
  for (const e of entries) {
    if (e.method?.revision !== revision || e.method.intent !== intent) continue;
    if (e.decision === "keep") kept++;
    if (e.decision === "exclude") excluded++;
  }
  return {kept,excluded};
}

function actionSet(skill,allowed) {
  const found = new Set(), actions = new Set(), cues=[];
  for (const step of [skill.name,skill.description,skill.markdown].join("\n").split(/[\n。；，,;！]/u)) {
    if (/不要|不能|不应|无需|不查|不看|不读|不搜|禁止|跳过|别去|请勿|不可|排除|忽略/.test(step)) continue;
    const matches=Object.keys(methods).filter(action=>methods[action].cue.test(step));
    matches.forEach(a=>found.add(a));
    // A picture in a comment cannot be moved to the body of the post if the
    // member has forbidden comments. Drop that step as a whole.
    if (matches.some(a=>!allowed.has(a) && ["comments","cross","covers","visuals"].includes(a))) continue;
    for (const a of matches) if (allowed.has(a)) actions.add(a);
    if (matches.length) cues.push(step);
  }
  return {found,actions:[...actions],cues:cues.join(" ")};
}

function constraints(input,intent) {
  const request=input.text.replace(/“[^”]*”|「[^」]*」|"[^"]*"/g,"").replace(/\s+/gu,"");
  const allowed=new Set(intents[intent]);
  if (intent==="other" || intent==="trace") for (const [name,{cue}] of Object.entries(methods)) {
    if (cue.test(request)) allowed.add(name);
  }
  if (skipComments(input) || /(?:只|仅)(?:看|查|核对|核实|关注|分析)(?:原文|正文|文案|原帖)/.test(request))
    allowed.delete("comments");
  if (textOnly(input)) { allowed.delete("visuals"); allowed.delete("covers"); }
  const scope=scopeOf(input);
  if (!scope.allowCross || !scope.reposts)
    allowed.delete("cross");
  return allowed;
}

// Transfer a generic procedure by its purpose even if the member did not name
// an action. A topic-specific method still needs evidence of the same topic.
function transferable(skill,actions,intent) {
  const title=skill.name;
  if (intent==="explore") {
    const generic=/同一事件|相同事件|同场景|热点事件|衍生|异文|话术|(?:不同|其他|另一种).{0,3}(?:表达|说法|配文|文案)|新(?:表达|说法|文案)|变体|二创|抽样|随机|抽查|同款|同类/;
    const browse=/^(?:去|先|再|看看|翻看|翻|浏览|挑选|选取|检查|查看|几个|不同|的|视频|作品|热评|评论区|评论|留言|站外|转帖|境外|平台|搜索|结果页|封面|主图)+$/;
    return generic.test(title) || browse.test(title) || (title.length<16 && generic.test(skill.description+" "+skill.markdown));
  }
  if (intent==="trace" || intent==="decision") return actions.includes("source");
  return intent==="exact" && (actions.includes("exact") || actions.includes("covers"));
}

// Preserve useful choices such as which comments to sample without replaying
// the original example or the full post in the model's context.
function instructions(actions,cues) {
  return actions.map(a=>{
    if (a==="comments") {
      const sample=[];
      if (/最新|按时间|时间排序/.test(cues)) sample.push("近期回复");
      if (/高赞|点赞|热门|热评/.test(cues)) sample.push("热门回复");
      if (/楼中楼|回复串|二级评论/.test(cues)) sample.push("楼中楼");
      if (sample.length) return methods[a].step+"，关注"+sample.join("、");
    }
    if (a==="visuals" && actions.includes("comments") && /评论.{0,6}(?:图|贴纸)/.test(cues))
      return "逐条核对评论配图和它所属的回复";
    if (a==="exact" && /完整|整句|全句/.test(cues)) return "优先检索完整原句，不添加题材词";
    return methods[a].step;
  }).join("。");
}

function selectMethods(input,selected,published,entries,focus,overlap,objective) {
  const text=input.text || "";
  if (input.web===false || offlineOnly(text) || /(?:不用|不要|不|忽略|跳过)(?:看|参考|采用|使用|调用)?(?:团队|成员|已有|已发布的?)?(?:经验|技能|skills?)/i.test(text))
    return {skills:[],methods:[]};
  const {intent}=objective || classify(input,selected);
  const allowed=constraints(input,intent);
  const specified=platforms(text);
  const target=specified.length ? specified : selected.flatMap(s=>platforms(s.lookupPlatform));
  const options=[];
  for (const raw of published) {
    const skill=methodSkill(raw);
    if (!skill) continue;
    const {name,description,markdown}=skill;
    const soundtrack=name===soundtrackName;
    if (soundtrack && (!soundtrackSkills.has(raw) || intent!=="explore" || !allowed.has("comments"))) continue;
    const sites=platforms(name);
    if (sites.length && target.length && !sites.some(s=>target.includes(s))) continue;
    // A validated sequence is indivisible. Removing a refused action could
    // turn a comment-to-image check into an unsupported body-only claim.
    const procedure=soundtrack ? {
      found:new Set(["soundtrack"]),actions:["soundtrack"],markdown,stop:description,
      reason:"查找其他歌曲，需要同时核对作品配乐和同页留言"
    } : learnedGuidance(skill,allowed,intent,input);
    if (procedure===false) continue;
    const {found,actions,cues}=procedure || actionSet(skill,allowed);
    if (found.size && !actions.length) continue;
    const lexical=2*overlap(name)+overlap(description+" "+markdown);
    const named=name.length>=2 && focus.includes(name);
    const transfer=actions.length && (procedure || transferable(skill,actions,intent));
    if (!transfer && !named && lexical<2) continue;
    let score=Math.min(lexical,8)+(named?10:0);
    if (!actions.length) {
      options.push({score,skill});
      continue;
    }
    const revision=createHash("sha256").update(JSON.stringify(skill)).digest("hex").slice(0,20);
    const {kept,excluded}=reviewCounts(entries,revision,intent);
    const reason=procedure?.reason || (named ? "本轮材料提到了该方法" : transfer ?
      {explore:"可用于发现与原表达不同的说法",trace:"可用于从现有材料回查原帖",decision:"只核对影响收录判断的原始证据",exact:"已提供原话，适合直接查找同款"}[intent] :
      "方法与这次线索中的具体特征相符");
    const stop=procedure?.stop || methods[actions[0]].stop;
    const strategy={actions,reason,stop};
    // Send only the relevant procedure to the planner. In particular do not
    // use an example from the original skill as a lead in this investigation.
    const guidance={name,description:procedure?.description || reason,markdown:procedure?.markdown || instructions(actions,cues),strategy};
    const method={name,...strategy,intent,revision,...(kept||excluded ? {kept,excluded} : {})};
    score+=(transfer?6:2)+Math.max(-5,Math.min(5,3*(kept-excluded)));
    options.push({score,skill:guidance,method});
  }
  // Prefer one procedure per distinct action before filling duplicate slots.
  const seen=new Set(),names=new Set(),first=[],rest=[];
  for (const choice of options.sort((a,b)=>b.score-a.score)) {
    if (names.has(choice.skill.name)) continue;
    names.add(choice.skill.name);
    const actions=choice.method?.actions || [];
    if (!actions.length || actions.some(a=>!seen.has(a))) first.push(choice);
    else rest.push(choice);
    actions.forEach(a=>seen.add(a));
  }
  const picked=first.concat(rest).slice(0,5);
  return {skills:picked.map(s=>s.skill),methods:picked.map(s=>s.method).filter(Boolean)};
}
module.exports={selectMethods,methodVote,soundtrackName};
