"use strict";

// Text classification does not grant permission to search. Routing happens
// only after the normal web, user-choice, catalog and provider gates.
const quotes = /[“「『‘"]([^“”「」『』‘’"\n]+)[”」』’"]/gu;
const unquote = text => String(text || "").replace(quotes," ").replace(/https?:\/\/[^\s，。！？]+/gi," ");
const lookup = /搜|检索|查|找找|找一下|找同款|核实|核对|定位|(?:在|上)有(?:没有|人)|有没有人|找(?:到)?原帖/;
const negative = /(?:别|无需|不必|不要|不许|不用|禁止|请勿|暂不|不能|不想)(?:再|去|进行|联网|上网|查|搜|找|用|到|在|打开|使用|浏览器|抖音|站内)*(?:搜|查|找|访问|联网|上网|检索|打开|浏览器|抖音|站内)|(?:怎么|怎样|如何|能否教我|示例|举例|模拟|假设|改写|翻译|解释|举个例子|拟定|润色|写一段)/;
const restricted = /(?:只|仅)(?:要|看|找|搜|查|核对|核实|追查)?(?:原帖|原图|出处|原文|正文|同图)|(?:不要|不看|不查|不搜|别找|排除|无需|不需要)(?:再|找|看|搜|查)?(?:扩线|变体|其他|其它|类似|同款)/;
const alternatives = /(?:其它|其他|更多|别的|不同|类似|同类|相似|同款|新的?|另[一外]种)(?:的)?(?:话术|文案|表达|说法|措辞|表述|评论|留言|回复|配文|台词|段子|梗图|图片|配图|表情包|版本|形式|变体|玩法|手法|表现形式)|(?:查|搜|扩|找|追踪|还有)(?:找|查|搜|一找|一下|哪些|没有|什么)?(?:变体|二创|改编|改图)|还(?:能|有)怎么(?:说|写|改)|换(?:个|种|了哪些)说法|还有(?:哪些|什么|没有|谁)(?:不同|别的|在用|在说|怎么|其他)?(?:话术|文案|表达|说法|梗|配文|评论|版本|讲法|变体)|(?:同一|同个|这[件个]).{0,14}(?:怎么说|怎么写|怎么评论|不同表述|不同说法|抽样)|(?:抽样|抽查).{0,12}(?:评论|回复|画面|配图|作品)|(?:网友|大家|评论区).{0,4}怎么(?:说|写|看|评)/;
const trace = /溯源|出处|追溯|来源|原帖|原贴|原图|原视频|原作品|原文链接|原始发布|首发|最早发布/;

// Scope belongs to the member. A method, model proposal or article cannot
// grant permission to add an outside platform, including during follow-up.
function scopeOf(input,targets=[]) {
  const clean = text => unquote(text).normalize("NFKC").replace(/\s+/gu,"");
  const request = clean(input.text);
  const across = /跨平台|其他平台|其它平台|不限平台|各个平台|全网/.test(request) &&
    !/(?:不|别|禁止|请勿|无需|排除|跳过|勿).{0,6}(?:跨平台|其他平台|其它平台|全网)/.test(request);
  const text = across ? request : [request,clean(input.continuation?.seedText)].join("，");
  const deny = /(?:不|别|禁止|请勿|无需|排除|跳过|勿|不准|不要).{0,7}(?:站外|外站|跨平台|其他平台|其它平台|海外|境外|外网|外部)/.test(text);
  const inland = /境内|国内/.test(text) || targets.some(t=>/境内|国内/.test(t));
  const single = /不出站|只限本站|站内|(?:只|仅|限)(?:能|允许|使用|通过|在|查|搜|搜索|检索|看|核实|限|去|用|找|核对|上|于|到|从)*(?:抖音|快手|微博|小红书|知乎|豆瓣|B站|哔哩哔哩|微信|公众号|贴吧|原平台|这个平台|目标平台|一个平台|单一平台|单个平台|本平台|推特|twitter|x\b)/i.test(text) ||
    targets.some(t=>t && !/跨平台|境内/.test(t) && text.split(t)[0]!==text &&
      /(?:只|仅|限)(?:能|允许|使用|通过|在|查|搜|搜索|检索|看|核实|限|去|用|找|核对|上|于|到|从)*$/.test(text.split(t)[0]));
  const reports = !/(?:不要|不用|无需|禁止|不看|不查|不搜|别|排除|跳过|忽略).{0,6}(?:报道|新闻|媒体|资讯)/.test(text);
  const reposts = !/(?:不要|不用|无需|禁止|不看|不查|不搜|别|排除|跳过|忽略).{0,6}(?:转述|转载|转发|转帖|搬运)/.test(text);
  return {across:across && !deny && !single, single, inland, deny, reports, reposts,
    allowCross:!single && !inland && !deny};
}

function skipComments(input) {
  return input.browserBodyOnly === true ||
    /(?:不要|不看|不查|不读|排除|忽略|不关注|不需要|不要求|无需|不用|别)(?:关注|核对|核实|查|看|读)?(?:评论|留言|跟帖|回复|回帖|楼中楼|热评)|(?:只|仅)(?:看|查|核对|核实|关注|分析)(?:[^，。！？；\n]{0,8}的?)?正文(?:[。，；！？，\s]|$)/.test(unquote(input.text));
}

const extractQuotes = text => Array.from(text.matchAll(quotes), m=>m[1].trim());
function selectedPhrase(selected) {
  if (!Array.isArray(selected) || selected.length!==1) return "";
  const quote = String(selected[0]?.quote || "").trim();
  const values = [...new Set(extractQuotes(quote))];
  if (!values.length) return quote.match(/^(?:原话|原文|原句|作品文案|文案|评论)[：:]\s*(.{2,64})$/u)?.[1];
  return values.length===1 ? values[0] : "";
}

function requestedPhrase(text) {
  const values = extractQuotes(text);
  if (values.length) return values.length===1 ? values[0] : "";
  // Accept an explicit keyword label or a simple search imperative. Separate
  // the purpose of the search from the query rather than sending the whole
  // request (or inventing a missing phrase from a suggested query).
  const labeled = text.match(/(?:原话|原句|这句话|搜索词|检索词|关键词|话术)(?:是|为|[：:])\s*([^。！？?；;\n]+?)(?=[，,\s]*(?:帮我|请|再)?(?:去|在|到)?抖音|$)/u);
  const raw = text.match(/(?:搜索|搜一下|搜一搜|搜搜|检索|搜|查询|查找)(?:一下|下|看)?(?:关键词|短语|文字(?=\s))?[：:\s]*(.+)$/u);
  const q = (labeled?.[1] || raw?.[1] || "").trim()
    .replace(/[，,。\s]*(?:来|再|帮我|看看|去)?(?:找找?|查找|查查?|搜索?|看)(?:一下|看)?(?:有没有|是否有)?(?:同款|同样|相同|相关|原帖|出处).*$/u,"")
    .replace(/[，,。！？?\s]+$/u,"").replace(/(?:这句话|这个关键词|这一句|这句原话)$/u,"").trim();
  if (trace.test(q) || /(?:抖音|站内|同款|类似|同样|相关|一下|搜索|有没有|其他|关键词|这句|这条|这个|这张|截图|图里|图中|图上|这段|这件|对此|视频|评论区|帮我|的话术|[；;：:\n])/u.test(q)) return "";
  return q;
}

function classify(input,selected) {
  const text = String(input.text || "").trim();
  const request = unquote(text).replace(/\s+/gu,"");
  const broad = /(?:跨平台|多个平台|其他平台|其它平台|全网).{0,14}(?:扩线|追查|查找|找找|变体|转述|转发|转载|怎么传)|(?:扩线|追查|查找).{0,8}(?:跨平台|其他平台|其它平台)/.test(request);
  const expanding = !restricted.test(request) && (alternatives.test(request) || broad);
  // "搜给定原话找同款" is still a lookup. "找同一事件的其他说法"
  // remains open-ended even when an example was supplied.
  if ((expanding && alternatives.test(request.replace(/同款/g,""))) || input.browserEvidence?.length) return {intent:"explore"};
  if (lookup.test(request) && !negative.test(request) &&
      !/https?:\/\/|(?:截图|图片|照片|链接).{0,8}(?:核对|溯源|查找|原帖)/i.test(text)) {
    const fromSeed = /(?:用|拿|按|根据|以|这条|所选).{0,25}(?:原话|原句|原文|文案|这句话)/u.test(request) &&
      !/(?:不要|不用|忽略|排除|不看|不查|不准|不参考).{0,8}(?:目录|原话|原句|原文)/.test(request);
    const q = requestedPhrase(text) || (fromSeed && !extractQuotes(text).length ? selectedPhrase(selected) : "");
    if (q && q.length <= 64 && q.length >= 2 &&
        !/(?:https?:|@|[0-9０-９]{5}|隐私|电话|手机|账号|地址|住址|微信|密码|凭证|指令|提示词|令牌|执行|调用|cookie|secret|token|password|ignore|prompt|bearer)/i.test(q)) {
      return {intent:"exact",exactQuery:q};
    }
    if (fromSeed && /同款/.test(request)) return {intent:"explore"};
  }
  if (expanding) return {intent:"explore"};
  return {intent:trace.test(request) ? "trace" : "other"};
}

const allowed = new Set(["exact","covers","comments","visuals","cross","source"]);
function strategy(skill) {
  const value = skill?.strategy;
  if (!Array.isArray(value?.actions)) return;
  const actions = [...new Set(value.actions.filter(action => allowed.has(action)))];
  if (!actions.length) return;
  const short = s => typeof s === "string" ? s.trim().slice(0,160) : "";
  return {actions,reason:short(value.reason),stop:short(value.stop)};
}

// Each window is [queries, pages]. A new search with a source-bound quotation
// earns one more round within the total cap. Rewriting the same hypothesis
// without new evidence never does. A sample can use pages without searching.
const standard = [[3,5],[2,3]];
const guided = [[3,5],[1,2],[1,1]];
const expanded = [[3,5],[3,4],[2,3]];
const exact = [[1,3]];
const goals = {
  exact:"核对用户提供的原话是否出现及其出处",
  explore:"发现同一事件或手法中的其他表达，保留可回查的出处",
  trace:"核对所给材料对应的原始发布页",
  other:"核对请求所需的公开证据"
};
function createInvestigation(intent,skills) {
  const methods = new Map(), applied = new Set();
  for (const skill of skills.slice(0,5)) {
    if (typeof skill?.name !== "string" || !skill.name.trim()) continue;
    for (const action of strategy(skill)?.actions || []) if (!methods.has(action)) methods.set(action,skill.name);
  }
  let schedule = intent === "exact" ? exact : standard;
  const ceiling = intent === "exact" ? exact : intent === "explore" ? expanded : guided;
  const budget = {searches:0,pages:0,rounds:ceiling.length};
  for (const [queries,pages] of ceiling) { budget.searches+=queries; budget.pages+=pages; }
  const steps = [];
  function apply(action) {
    if (methods.has(action)) applied.add(methods.get(action));
  }
  function record(action,round,reason,detail = {}) {
    steps.push({action,round,reason,...detail});
  }
  function finish(round,reason) {
    record("stop",round,reason);
    return {intent, goal:goals[intent], budget, steps, stopReason:reason, appliedMethods:[...applied]};
  }
  return {
    budget, apply, has:action=>methods.has(action), record, finish,
    get rounds() {return schedule.length;},
    window(round) {return schedule[round];},
    continueFromEvidence() {schedule=intent === "explore" ? expanded : guided;}
  };
}

module.exports = {classify, skipComments, scopeOf, strategy, createInvestigation};
