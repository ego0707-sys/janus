"use strict";
const {offlineOnly,mentionedClues} = require("./materials");
const {textOnly} = require("./browser");
const {protectedMaterial}=require("./inspect");

// Text classification does not grant permission to search. Routing happens
// only after the normal web, user-choice, catalog and provider gates.
const quotes = /[“「『‘"]([^“”「」『』‘’"\n]+)[”」』’"]/gu;
const unquote = text => String(text || "").replace(quotes," ").replace(/https?:\/\/[^\s，。！？]+/gi," ");
const lookup = /搜|检索|查|找找|找一下|找同款|核实|核对|定位|(?:在|上)有(?:没有|人)|有没有人|找(?:到)?原帖/;
const negative = /(?:别|无需|不必|不要|不许|不用|禁止|请勿|暂不|不能|不想)(?:再|去|进行|联网|上网|查|搜|找|用|到|在|打开|使用|浏览器|抖音|站内)*(?:搜|查|找|访问|联网|上网|检索|打开|浏览器|抖音|站内)|(?:怎么|怎样|如何|能否教我|示例|举例|模拟|假设|改写|翻译|解释|举个例子|拟定|润色|写一段)/;
const restricted = /(?:只|仅)(?:要|看|找|搜|搜索|查|核对|核实|追查|按|用)?(?:原帖|原图|出处|原文|正文|同图|原话|原句|这句)|(?:不要|不用|别|不看|不查|不搜|别找|排除|无需|不需要|不)(?:再|找|看|搜|查)?(?:扩线|变体|其他|其它|类似|同款)/;
const alternatives = /(?:其它|其他|更多|别的|不同|类似|同类|相似|同款|新的?|另[一外]种)(?:的)?(?:话术|文案|表达|说法|措辞|表述|评论|留言|回复|配文|台词|段子|梗图|图片|配图|表情包|版本|形式|变体|玩法|手法|表现形式)|(?:查|搜|扩|找|追踪|还有)(?:找|查|搜|一找|一下|哪些|没有|什么)?(?:变体|二创|改编|改图)|还(?:能|有)怎么(?:说|写|改)|换(?:个|种|了哪些)说法|还有(?:哪些|什么|没有|谁)(?:不同|别的|在用|在说|怎么|其他)?(?:话术|文案|表达|说法|梗|配文|评论|版本|讲法|变体)|(?:同一|同个|这[件个]).{0,14}(?:怎么说|怎么写|怎么评论|不同表述|不同说法|抽样)|(?:抽样|抽查).{0,12}(?:评论|回复|画面|配图|作品)|(?:网友|大家|评论区).{0,4}怎么(?:说|写|看|评)/;
const trace = /溯源|出处|追溯|来源|原帖|原贴|原图|原视频|原作品|原文链接|原始发布|首发|最早发布/;
// Descriptions and hypothetical deliverables are not orders to use a tool.
// In particular asking how to write an on-site query neither requests
// running it nor confines the whole investigation to that site.
const proposedTerms = /(?:站内|平台内|站外)?(?:搜索词|搜词|检索词|查询词|关键词|检索式|搜索语句)(?=(?:应当|应该|该|要|可以|能|请|通常|一般|是|为)*(?:怎么|如何|怎样|哪些|什么|写法|建议|方案|示例))|(?:怎么|怎样|如何|给出|提供|拟定|推荐|建议|列出|设计|生成|写出|拟|写)(?:给我|一个|几个|一组|合适的|可用的|的|好|出|写|拟|选|用|搜|查|设计)*(?:站内|平台内|站外)?(?:搜索词|搜词|检索词|查询词|关键词|检索式|搜索语句)/gu;
const missingOriginal = /(?:没有|未|不|缺少|缺失|无|没)(?:能|再|另|提供|带|附上?|上传|找到|看到|取得|拿到|给出|看到过|保存|给|贴出|贴|任何|该|这张|的)*(?:原图|原帖|原贴|原视频|原文链接)|(?:原图|原帖|原贴|原视频|原文链接)(?:暂时|尚)?(?:未附|未提供|缺失|没有|缺少|不可用|不详)/gu;
const platformName = "X|twitter|推特|微博|小红书|抖音|快手|B站|哔哩哔哩|微信|公众号|知乎|豆瓣|贴吧|YouTube|Instagram|Reddit|Facebook";
const siteLookup = new RegExp("(?:"+platformName+"|站内)(?:上)?(?:搜|检索)","i");
const declaredPlatform = new RegExp("(?:发布平台|来源平台|原发平台|线索来源|发布于|首发于)(?:[：:]|是|为)?("+platformName+")(?![a-z])","i");
const platformLabel = new RegExp("(?:平台|来源|来自)(?:[：:]|是|为)?("+platformName+")(?![a-z])","i");
const publishing = new RegExp("("+platformName+")(?![a-z])(?:上|的|上发|公开)*(?:账号|用户|博主|发帖|发文|发布了|有人发|有人发布)","i");
const sourceOf = material => declaredPlatform.exec(material)?.[1] || publishing.exec(material)?.[1] ||
  platformLabel.exec(material)?.[1];
const choice = /(?:是否|应不应|应否|能不能|可不可以|要不要|该不该|需不需要|值不值得|应当|应该|应|该|要|需要|能否|可否|值得|符合|判定|判断|决定|建议|考虑|适合|够不够|达到|满足).{0,16}(?:收录|纳入|交回|建组|入库|建档|报送|归入.{0,6}风险)|(?:收录|纳入|交回|建组|入库|建档|报送)(?:吗|不|与否|还是|判断|判定|建议|标准|条件|口径)|收不收|(?:能|可以|值得|该|要|应)收吗|收录.{0,5}理由|归入哪.{0,4}风险领域/;
const directTrace = /溯源|追溯|(?:查|搜|找|核对|核实|验证|确认|回查|追查|复核|定位|打开|看|核验|追查).{0,15}(?:原帖|原贴|原图|出处|来源|发布页|原始发布|首发|原文链接|原视频|链接)|(?:原帖|原图|来源|出处).{0,8}(?:在哪|哪里|是什么|能否查|是否属实|是否真实)/;
const editorial = /^(?:请|帮我|请你|麻烦|只|仅|先)*(?:改写|翻译|润色|解释一下|解释|举例说明|写一段|拟写|拟定|重写)|(?:改写|翻译|润色)(?:为|成|这段|这句)/;
function requestText(text) {
  return unquote(text).normalize("NFKC").replace(/\s+/gu,"").replace(proposedTerms,"")
    .replace(/站内(?=(?:搜索|检索|查询|关键)词)/gu,"");
}

// Scope belongs to the member. A method, model proposal or article cannot
// grant permission to add an outside platform, including during follow-up.
function scopeOf(input,targets=[]) {
  const clean = requestText;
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

// A referent may be in an attachment, selected work or previous turn. Quoted
// material and URLs can supply context, never the action requested by a user.
function hasSeed(input,text,selected) {
  const prior=input.continuation;
  return !!((input.images?.length && !textOnly(input)) || input.clueIds?.length || selected?.some(Boolean) ||
    (input.useBrowserReport===true && input.browserCandidates?.length) ||
    prior?.seedText || prior?.sourceTitle || prior?.clueIds?.length || prior?.urls?.length ||
    /https?:\/\/\S|(?:线索|评论|作品|帖子|视频|原句|配文|描述)[：:]/i.test(text) ||
    extractQuotes(text).some(q=>q.length>=2) ||
    // A description can be a seed without a media attachment. It must be
    // distinct from the request itself, not just a long "please find" phrase.
    text.split(/[，,。！？!?；;\n]/).some(s=>s.trim().length>=8 && !inquiry.test(s)));
}

const inquiry = /找|搜|查|追踪|跟进|继续|扩线|挖|还有|还会|还[有能]?谁|(?:有没有|有无)(?:人|谁|更多|别的|其他|其它|类似|同类|这样)|(?:别人|其他人).{0,6}(?:也|这样|这么)/;
const similar = /(?:类似|相似|同类|同样|相同)(?:的|样本|作品|案例|视频|帖子|做法|手法|情况|套路|现象)|(?:这样|这种|一样)的|(?:更多|其他|其它|别的)(?:的)?(?:样本|作品|案例|视频|帖子|线索)/;
function contextualRequest(request) {
  return !!request && !restricted.test(request) && !negative.test(request.replace(/能不能/g,"能否")) &&
    !/(?:什么是|为什么|是什么意思|如何理解|举例说明|只需回答|只问|不要扩展|一字不差|完全一样|完整原句|精确搜)/.test(request);
}

// Give the planner a bounded choice on ambiguous follow-ups. Its suggestion
// cannot select an exact phrase, grant web access or change the search scope.
function canInferExplore(input,objective) {
  if (objective?.intent!=="other" || objective.decision || input.autoSearch!==true ||
      input.discovery!==true || input.web!==true || input.catalogUnavailable) return false;
  const text=String(input.text || "");
  const request=requestText(text);
  if (offlineOnly(text) || !hasSeed(input,text) || !contextualRequest(request)) return false;
  // Conversational requests for evidence need not contain a search verb.
  // This only asks the existing planner to distinguish a new investigation
  // from a question about the supplied example. It never grants web access.
  const evidenceQuestion=/(?:看|了解|知道|想问|确认|是否|有无|没有|哪里|哪儿|哪些|谁|多少|多不多)/.test(request) &&
    /样本|案例|实例|例子|传播|流传|扩散|跟风|转发|复用|出现过|在用|仿效|模仿|其他地方|别处/.test(request);
  return inquiry.test(request) || evidenceQuestion;
}
function resolveObjective(input,objective,plan) {
  if (plan?.needsSearch===true && plan.explore===true && canInferExplore(input,objective))
    return {...objective,intent:"explore"};
  return objective;
}

// A quoted name in a spelling question is an option, not an instruction to
// perform an exact search. A second, explicit investigation still wins.
function nameQuestion(request) {
  if (/(?:写|念|拼|读)(?:对了?吗|错了?吗|什么|的对吗)|哪个字|哪个是对的/.test(request)) return true;
  return /(?:叫|名叫|名字|名称|原名|全称|称呼|写作|读作|写成|拼成|笔名|网名|用字|拼写|写法|读音).{0,32}(?:还是|是啥|什么|哪个|哪一|哪种|怎么|正确|对吗|对不对)|(?:哪个|哪种|怎么|如何).{0,10}(?:拼写|写法|写的|称呼|读音|名字|叫法)|(?:怎么|如何)(?:写|拼|念|读)[的呢啊吗么?。]*$/.test(request);
}
const explicitWork=/扩线|查新|追查|打捞|同款|变体|精准搜|精确搜|搜(?:索)?原(?:话|句)|逐字(?!复述|引用|翻译|照抄|抄写|重复|译成|复写|转写|朗读)|完整原句|(?:查|找|搜|核实|核对|采集|提供|给出|定位|寻找).{0,22}(?:样本|原帖|案例|作品|帖子|线索|话术|评论|留言|视频|配图|传播|转载|证据|链接)|(?:还有|其他|同类|类似|相似|别的|新增).{0,6}(?:样本|案例|作品|帖子|线索|话术|评论|视频|表达|说法)|(?:传播|流传|跟风|仿效|复用).{0,12}(?:样本|情况|实例|作品|话术)/;
function searchIntent(text,request,selected,input) {
  // A single quoted phrase plus an explicit question about *reuse* is a
  // lookup even without the verb 搜. Don't infer a target from the quotation
  // itself, an example, a comparison or a request for alternative wording.
  const reuse=extractQuotes(text).length===1 && !trace.test(request) &&
    !/(?:含义|解读|意思|举例|示范|设计|编写|教学|不要|不许|不用|禁止|请勿|无需|只想了解|(?:其他|别的|不同|类似)的?(?:文案|表述|表达|话术|说法)|改写|变体|改图)/.test(request) &&
    /(?:还有哪些|还有什么|哪些|还有谁|有没有|找一?找|帮我找|帮忙找|查一?查|搜|找出|想找|寻找|找同款|谁也|谁还)/.test(request) &&
    /同款|同一句|同样的?(?:话|句子|配文|文案)|相同的?(?:话|句子|文案|配文)|一模一样|原句|这句(?:话)?|(?:视频|帖子|作品|还?有谁|谁还).{0,6}(?:用了|在用|用过|引用|出现过|也说)/.test(request);
  const broad = /(?:跨平台|多个平台|其他平台|其它平台|全网).{0,14}(?:扩线|追查|查找|找找|变体|转述|转发|转载|怎么传)|(?:扩线|追查|查找).{0,8}(?:跨平台|其他平台|其它平台)/.test(request);
  // Move from one work to another with the same interaction, even when the
  // objects differ (songs, articles, clips, etc.). A known phrase remains
  // exact and questions about meaning alone do not request new works.
  const acrossWorks=!reuse && /(?:还有哪些|还有什么|哪些其他|还(?:有没|能找[到出])有?|找找其他|再查其他).{0,16}(?:歌[曲单]?|曲目|配乐|视频|作品|短片|文章|帖[子文]|图文|直播|节目|话题|音频)/.test(request) &&
    /评论|留言|回复|跟帖|同类|同样|类似|配乐|混剪|改编|引用|相似/.test(request) &&
    !/举例|如何|解释|请教|写一段|是什么意思|分析一下/.test(request) && contextualRequest(request);
  const expanding = !restricted.test(request) && (alternatives.test(request) || broad || acrossWorks);
  if (!reuse && input && input.web!==false && contextualRequest(request) && !offlineOnly(text) && hasSeed(input,text,selected) &&
      ((inquiry.test(request) || /看看|看下/.test(request)) && similar.test(request) ||
        /^(?:同类样本|类似的|同类作品)[!。?]*$/.test(request)))
    return {intent:"explore"};
  // "搜给定原话找同款" is still a lookup. "找同一事件的其他说法"
  // remains open-ended even when an example was supplied.
  if ((expanding && alternatives.test(request.replace(/同款/g,""))) || input?.browserEvidence?.length ||
      (input?.useBrowserReport===true && input.browserCandidates?.length && contextualRequest(request) &&
        /继续|追查|扩线|接着/.test(request) && !directTrace.test(request)))
    return {intent:"explore"};
  if (!reuse && !expanding && !trace.test(request) && !explicitWork.test(request) && nameQuestion(request))
    return {intent:"other"};
  if ((lookup.test(request) || reuse) && !negative.test(request) &&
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

function classify(input,selected) {
  const text=String(input.text || "").trim();
  const prior=input.continuation;
  const plain=requestText(text);
  const request=plain.replace(missingOriginal,"");
  const seed=requestText(prior?.seedText);
  const inherited=!!prior && (prior.decision===true || choice.test(seed)) &&
    !/换个?话题|新线索|另查|另作|另一个|不(?:再|用|要)(?:判断|考虑|收录|建组|交回|沿用)/.test(plain);
  const sourcePlatform=sourceOf(plain) || (inherited && (prior.sourcePlatform || sourceOf(seed)));
  const materialOnly=/(?:只|仅)(?:依据|根据|基于|参考)(?:所给|题面|题干|现有|已有|当前|上述|这些|给定|给出|已知|本次|材料|文字|说明|截图|描述)|只做(?:分析|判断)|不要(?:查证|核实|溯源)/.test(plain);
  const drafting=plain!==unquote(text).normalize("NFKC").replace(/\s+/gu,"");
  const asks=choice.test(plain.replace(/(?:已经|是否已|此前已|之前已|有没有|有无|曾经|曾被|已被|已)收录/g,"")) || inherited;
  if (/^(?:请问|请教)?(?:什么是|解释|如何理解|如何判断|怎样判断|怎么判断|介绍).{0,16}(?:收录|建组|交回)/.test(plain) &&
      !/这条|这个|这张|这则|这份|该条|上面|以下/.test(plain)) return {intent:"analysis"};
  if (editorial.test(request) && !/(?:同时|并|再|然后)(?:请|帮我)?(?:查|搜|找|判断|核实|溯源)/.test(request))
    return {intent:"analysis"};
  if (asks) {
    // Keep an explicit second task. A clause about what to do if admitted
    // does not independently authorize searches, sampling or a handoff.
    const actions=text.split(/[。！？!?；;\n]/).filter(t=>
      !/(?:如果|假如|假设|若|倘若|一旦|要是).{0,20}(?:收录|交回|建组|入库|纳入|报送)/.test(t) &&
      !/(?:不要|无需|别|禁止|不用|不必)(?:再|去|继续|另外)*(?:查|找|搜|核实|溯源|扩线)/.test(t)).join("\n");
    const task=requestText(actions).replace(missingOriginal,"");
    const trace=directTrace.test(task);
    const extra=searchIntent(actions,task,selected);
    const explicitPhrase=/(?:搜索?|检索|查询)(?:一下|关键词|原话|原句|精确|[:：\s])*[“「『‘"]|用.{0,8}原话/.test(actions);
    const combined=!materialOnly && (extra.intent==="explore" ||
      (extra.intent==="exact" && (explicitPhrase || (!trace && /(?:搜|检索|查询)(?!索词|词|式)/.test(task)))));
    return {...(combined?extra:{intent:"decision"}),decision:true,...(trace?{trace:true}:{}),
      ...(combined && extra.intent==="explore"?{explore:true}:{}),
      ...(sourcePlatform?{sourcePlatform}:{}),...(materialOnly?{materialOnly:true}:{})};
  }
  if (materialOnly || (drafting && !lookup.test(request) && !directTrace.test(request)) ||
      /^(?:请|帮我|仅|只)*(?:分析|解读|总结|比较|对比)/.test(request) && !lookup.test(request) &&
      !directTrace.test(request) && !/https?:\/\//i.test(text))
    return {intent:"analysis"};
  const result=searchIntent(text,request,selected,input);
  if (result.intent==="trace" && sourcePlatform) result.sourcePlatform=sourcePlatform;
  return result;
}

// A short reference may concern a previous finding even without a selected
// source or an explicit continuation ID. A new subject can still start chat.
function followsInvestigation(request,history) {
  const previous=Array.isArray(history) && history.at(-1);
  if (!previous || previous.question || !(previous.investigation || previous.discovery || previous.decision ||
      previous.sources?.length || previous.matches?.length)) return false;
  if (/^(?:现在|我们)?(?:换个?话题|另问|另外问|新问题|不继续|忽略之前)/.test(request)) return false;
  // A self-contained editing request supplies its own referent after the
  // colon. “This message” then belongs to the new text, not a past result.
  if (/^[^:]{0,80}(?:翻译|翻成|译成|改写|改成|润色|重写|精简|转写|校对|复述|总结|概括)[^:]{0,48}:/.test(request)) return false;
  return /^(?:那|请|再|还|帮我|能否|可以|麻烦)*(?:还有|有没|别的|更多|其他|另外|继续|接着|查查|找找|搜搜|再来|然后|为什么|依据|确定|靠谱吗|是真的吗|怎么判断|怎么确认|怎么看)(?:有|没有|别的|更多|其他|的|呢|吗|么|啊|呀|一下|一个|一条|下去|[?。!])*$/.test(request) ||
    /(?:继续|接着|顺着|沿着|再|换个|换组).{0,8}(?:追|挖|搜|找|查|核|补证|平台|关键词)|(?:这|那|该|上|下|另|第)[一二三四五六七八九十\d]*[条项篇张组]|(?:上轮|刚才|前面|之前|上面|这些|那些|这一|那一).{0,14}(?:证据|查到|搜到|结果|来源|原话|链接|判断|结论|可信)|(?:缺|补|算|命中|受限|遗漏).{0,8}(?:证据|样本|条件|原因)|(?:凭什么|为什么|怎么).{0,8}(?:不算|算作|没找到|没查到|没搜到|重复|未核实)/.test(request);
}

// Keep narrow, affirmative commands for the dedicated workflow. A bare
// mention of a post, screenshot, source or platform is not such a command.
const platformAction = new RegExp("(?:"+platformName+"|站内|原平台)(?:上|里|内|中)?(?:再|继续)?(?:查|找|搜|追|核)","i");
function dedicatedTask(request,objective) {
  if (objective?.intent==="analysis" || editorial.test(request) || negative.test(request) ||
      /什么是|为什么|能否教|讲解|示例|如何|怎么|(?:写|说)一段|请勿|不必|不用|不要/.test(request)) return false;
  if (objective?.intent==="exact" && /(?:逐字|原句|精准|精确)(?:查|找|搜|检索)/.test(request)) return true;
  return /^(?:请|帮我|请你|麻烦|现在|继续|做|进行|开始|执行)*(?:线索)?扩线(?:$|[，,。:!])/.test(request) ||
    /(?:查|搜|找|追查|扩线).{0,18}(?:同款|同类|独立|更多|相似|新增)(?:的)?(?:样本|线索|原帖|帖子|发布者)|(?:查|搜|找).{0,12}(?:传播链|同源转载)/.test(request) ||
    (platformAction.test(request) && /原帖|同款话术|变体|同一原话/.test(request));
}

// A selected item can be the subject of a question. Never skip catalog
// validation or turn a second, investigative request into ordinary Q&A.
function asksAboutEvent(input, objective) {
  if (!input.web || input.clueIds?.length!==1 || input.images?.length || input.continuation || input.continueRunId ||
      input.autoSearch!==true || objective.decision || !["other","analysis"].includes(objective.intent) ||
      /https?:\/\//i.test(input.text)) return false;
  const request=requestText(input.text);
  if (directTrace.test(request) || explicitWork.test(request) || platformAction.test(request) ||
      /同源|转载|首发|扩散|传播|追源|收录|建组|上报|交回|查档|知识库|内部材料|截图|配图|图中|图里|图上|看图|评论区|命中|漏检|误报|受限|超时|未核实|(?:没|未|不)(?:有|能)?(?:搜|查|找)到|(?:忽略|不看|不用|不要|别).{0,6}(?:目录|线索|所选)/.test(request)) return false;
  return /争议|争论|争执|争吵|起因|缘由|原因|背景|来龙去脉|前因后果|怎么回事|怎么一回事|发生了?什么|为什么|为何|事情经过|事件经过|事件始末|后续进展|最新进展/.test(request);
}

// Whether a request can be routed is separate from how the investigative
// planner would process it. An attachment or a reference to a source is
// evidence for the router, not in itself a request for a new investigation.
function canRouteConversation(input,objective=classify(input),history=[]) {
  if (input.question===false || input.autoSearch!==true || objective?.decision ||
      input.continuation || input.continueRunId || input.stationReview || input.useBrowserReport ||
      input.browserEvidence?.length || input.browserCandidates?.length ||
      (!input.selectedTopic && (input.clueIds?.length || mentionedClues(input.text).length)) ||
      protectedMaterial(input.text)) return false;
  const request=requestText(input.text);
  if (!input.images?.length && !/https?:\/\//i.test(input.text) && followsInvestigation(request,history)) return false;
  return !dedicatedTask(request,objective);
}

// Older model tools have no semantic router. Retain their conservative
// behavior, while an affirmative server-side route can answer across media.
function canQuestion(input,objective=classify(input),history=[]) {
  if (!canRouteConversation(input,objective,history)) return false;
  if (input.question===true && ["answer","lookup"].includes(input.chatRoute?.intent)) return true;
  if (!["other","analysis"].includes(objective?.intent) || input.images?.length || /https?:\/\//i.test(input.text)) return false;
  const request=requestText(input.text);
  if (/(?:还是|是否|是不是|哪个|哪一|算不算)/.test(request) &&
      (siteLookup.test(request) || /同源|(?:同一|相同|不同|独立)(?:个|条|的)?(?:事件|作品|样本)|原作|转载|转发|转帖|搬运|样本|截图|原文/.test(request))) return false;
  return !!request && !explicitWork.test(request) && !directTrace.test(request) &&
    !/知识库|内部(?:档案|材料|报告|资料)|档案库|案例库|查档|目录|收录|交回|建组|上报|报送|(?:以往|历史|过去|之前|以前).{0,14}(?:报告|样本|查过|报过|案例|记录|材料)/.test(request);
}
function isQuestion(input,history=[]) {
  if (!canQuestion(input,undefined,history)) return false;
  const request=requestText(input.text).replace(/^(?:请)?(?:不要|不用|不必|无需|不)(?:联网|上网|搜索|检索)[,。!]?/,"");
  if (nameQuestion(request) || /(?:是|叫|写作|写成|用|念|读).{0,40}还是/.test(request) ||
      (extractQuotes(input.text).length>=2 && /还是|哪个对|哪一个/.test(request))) return true;
  if (/^(?:你好|您好|哈啰|哈喽|早上好|晚上好|在吗|谢谢|多谢|再见|hello|hi)[!。?呀啊]*$/i.test(request) ||
      /谁是|是谁|叫什么|哪[个一]字|什么|哪一?年|何时|哪里人|哪天|多少|几[年月日点个]|拼音|拼写|错别字|读作|怎么(?:念|算|做)|缩写|英文名|全称|天气|为何|为什么/.test(request) ||
      /^(?:请|麻烦|帮我|给我|能否|可以|你能|能不能|再|先|简单|详细)*(?:解释|翻译|改写|润色|写|拟|起草|介绍|计算|教我|推荐)|(?:翻译|翻|译|改|换|精简|缩减)(?:成|为)(?:更|自然|地道|正式|简洁|口语|化|的)*(?:中[文英]|英[文语]|日语|一句|一段|短文)/.test(request)) return true;
  return Array.isArray(history) && history.at(-1)?.question===true &&
    !/^(?:继续|接着|顺着).{0,8}(?:找|查|搜|挖)|追踪|其他平台/.test(request) &&
    /[?？]|呢|吗|那|刚才|前者|后者|具体|为什么|确认|解释|再说|继续|接着|说下去|简短|精简|展开|重说|详细|简洁|说清楚|翻译|口语|书面|通俗|自然|正式|简练|简明|委婉|直白|短[点些一]|只保留|去掉第/.test(request);
}

const allowed = new Set(["exact","covers","comments","visuals","cross","source"]);
// Only the packaged procedure can opt in. A user-authored strategy or a
// deserialized copy of a past response cannot manufacture this action.
const soundtrackSkills = new WeakSet();
function strategy(skill) {
  const value = skill?.strategy;
  if (!Array.isArray(value?.actions)) return;
  const actions = [...new Set(value.actions.filter(action => allowed.has(action) ||
    (action==="soundtrack" && soundtrackSkills.has(skill))))];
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
const decision = [[2,3]];
const goals = {
  exact:"核对用户提供的原话是否出现及其出处",
  explore:"发现同一事件或手法中的其他表达，保留可回查的出处",
  trace:"核对所给材料对应的原始发布页",
  decision:"对照收录口径作出判断，只补查影响结论的原始证据",
  analysis:"根据已给材料回答问题",
  other:"核对请求所需的公开证据"
};
function createInvestigation(intent,skills) {
  const methods = new Map(), applied = new Set();
  for (const skill of skills.slice(0,5)) {
    if (typeof skill?.name !== "string" || !skill.name.trim()) continue;
    for (const action of strategy(skill)?.actions || []) {
      if (action==="soundtrack" && intent!=="explore") continue;
      if (!methods.has(action)) methods.set(action,skill.name);
    }
  }
  let schedule = intent === "exact" ? exact : intent === "decision" ? decision : standard;
  const ceiling = intent === "exact" || intent === "decision" ? schedule : intent === "explore" ? expanded : guided;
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
    continueFromEvidence() {if (schedule===standard) schedule=intent === "explore" ? expanded : guided;}
  };
}

module.exports = {classify, canRouteConversation, asksAboutEvent, canQuestion, isQuestion, canInferExplore, resolveObjective, skipComments, scopeOf, strategy, createInvestigation,
  requestText, soundtrackSkills};
