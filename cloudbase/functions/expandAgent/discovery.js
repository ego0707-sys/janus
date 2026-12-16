"use strict";

const {classify} = require("./planning");
function openVariants(input) {
  return input.discovery === true && input.autoSearch === true && input.web === true &&
    classify(input).intent === "explore";
}

const key = s => (s || "").normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
const privateOrInstruction = /(?:[0-9]{5}|[A-Za-z0-9]{20}|电话|手机|身份证|住址|账号|网名|微信|联系|私信|隐私|未成年|密码|凭证|指令|忽略|调用|执行|搜索|检索|提示词|https?|token|secret|cookie|bearer|password|prompt|ignore|instructions?)/i;
function imageQuote(value) {
  return typeof value === "string" && value.length <= 100 && !privateOrInstruction.test(value.normalize("NFKC")) &&
    !/[@＠<>\u0000-\u0009\u000B\u000C\u000E-\u001F]/u.test(value);
}
// Untrusted article quotations may become queries. Accept ordinary short
// public phrases only, never URLs, instructions, identifiers or contact data.
function publicPhrase(value) {
  return imageQuote(value) && /^[\p{Script=Han}A-Za-z0-9 ，、。？！“”「」‘’…：；·]+$/u.test(value);
}

// Keep follow-ups tied to the initial event. Do not copy a phrase from an
// arbitrary result into the event context, or use a snippet as evidence.
function eventContext(original,focus,planned) {
  const terms = value => String(value || "").replace(/\bsite:[\w.-]+/ig," ")
    .replace(/图片|改图|配图|原图|截图|文字|文案|图文|二创|作品|评论区?|视频|原帖|转帖|话术|同款|表达|相关|其他|查找|搜索|核实|平台|现场|画面|场景|来源|出处/g," ")
    .match(/[\p{Script=Han}a-zA-Z0-9]{3,30}/gu)?.filter(s=>publicPhrase(s) && /\p{L}/u.test(s)) || [];
  const scene = original?.scene && publicPhrase(original.scene) ? original.scene : "";
  const initial = planned.map(t=>imageQuote(t.query) ? terms(t.query) : []);
  const title = terms(focus);
  const clues = new Set([scene,...title,...initial.flat()].filter(Boolean));
  const anchor = scene || initial.flat().find(term=>term.length<=16 &&
    (title.some(t=>t.includes(term)) || initial.filter(words=>words.includes(term)).length>1));
  // Only rank unreadable pages by this match. The inspector still has to
  // fetch the original and the model has to quote it before verification.
  const fragments = new Set();
  for (const word of clues) {
    const text=key(word), n=Math.min(4,text.length);
    for (let i=0;i+n<=text.length;i++) fragments.add(text.slice(i,i+n));
  }
  function related(result) {
    const heading=key(typeof result.title==="string" ? result.title.slice(0,200) : "");
    const snippet=key(typeof result.snippet==="string" ? result.snippet.slice(0,500) : "");
    // A site name and one shared place in a snippet are common on generic
    // travel pages. Require the complete scene when only the snippet matches.
    if ([...fragments].some(fragment=>heading.includes(fragment))) return true;
    const context=key(scene || focus);
    return context.length>=4 && snippet.includes(context);
  }
  function follow(item) {
    if (!anchor || !item.url || !publicPhrase(item.evidence)) return item;
    const quote=key(item.evidence);
    const query=key(item.query.replace(/\bsite:[\w.-]+/ig,""));
    if (!quote || quote.length>18 || !query.includes(quote) || query.length>quote.length+5 ||
        query.includes(key(anchor.slice(0,4))) || item.query.length+anchor.length>=128) return item;
    return {...item,query:anchor+" "+item.query};
  }
  return {related,follow,anchor};
}

// One native lookup can occupy a first-round search slot. It must not
// change the user's requested scope or grant permission to upload a seed.
function nativeLookup(input,tools,queries,{explicitX,targets,skipComments,visualSearch,noImages,exactQuery}) {
  if (!input.web || !input.autoSearch || !input.discovery) return;
  const text = String(input.text || "").normalize("NFKC").replace(/https?:\/\/[^\s，。！？]+/gi,"")
    .replace(/\s+/gu,"");
  const x = explicitX || /(?:搜|查|看|找|去|在|和|与|、)(?:X|推特|twitter)(?![a-z])|^(?:X|推特|twitter)(?:上|平台|站内|帖子|原帖)/i.test(text);
  const across = /跨平台|其他平台|其它平台|不限平台|各个平台|全网/.test(text);
  const localOnly = /境内|国内|(?:不|禁止|请勿|别|排除|跳过|仅限)(?:再|要|去|看|查|搜|搜索|检索|访问|使用|打开|找|用)*(?:境外|国外|海外|站外|外站|跨平台|外网)/.test(text)
    || targets.some(t=>/境内|国内/.test(t));
  const scoped = /(?:只|仅)(?:能|允许)?(?:在|查|搜|搜索|检索|看|核实|限|去|用|找|核对|通过|上|于|使用|到|从|范围|平台|是)*$/;
  const limited = /站内|不出站|目标平台内|原平台内/.test(text) || [...targets,"这个平台","目标平台","原平台"].some(name=>{
    const index=text.toLowerCase().indexOf(name.toLowerCase());
    return index>=0 && scoped.test(text.slice(0,index));
  });
  if (localOnly || (limited && !(input.model==="grok" && explicitX))) return;
  if (input.model === "deepseek" && visualSearch && typeof tools.imageSearch === "function") {
    const ids = input.searchableImageIndexes;
    if (!Array.isArray(ids) || input.catalogUnavailable || input.catalogSnapshotOnly || /(?:不要|不用|禁止|请勿|别|不准|不许|不允许|不能|不得|无需|不).{0,14}(?:上传|外发|外传|发给|传给|发送|传到|发到|以图搜|搜图|图搜|图片搜|图片检索|图像检索|检索图片|搜索图片)|(?:只|仅)(?:用|查|搜|看)?(?:关键词|文字|文本)|仅限/.test(text)) return;
    const i = ids.find(n => Number.isInteger(n) && n>=0 && n<3 && typeof input.images?.[n] === "string" &&
      /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.images[n]));
    if (i !== undefined) return {engine:"image",seedIndex:i+1,query:"以图搜图 · 第 "+(i+1)+" 张参考图"};
  }
  if (input.model !== "grok" || typeof tools.xSearch !== "function" ||
      !(visualSearch || x || across) || (exactQuery && !x) ||
      /(?:不要|不用|别|禁止|请勿|不准|不许|不得|无需|不|排除|跳过|避开)(?:再|在|到|去|看|查|搜|搜索|检索|使用|用|登录|访问|打开|找|站外)*(?:x|推特|twitter|转载|转帖)/i.test(text)) return;
  const query = [exactQuery,...queries.map(t=>t.query.replace(/\bsite:[\w.-]+\s*/ig,"").trim())]
    .find(q=>publicPhrase(q) && /\p{L}/u.test(q) && !/(?:RAD|DOM)\d+/i.test(key(q)) &&
      (!skipComments || !/评论|回复|留言|跟帖/.test(q)));
  if (query) return {engine:"x",query,media:!noImages && !!visualSearch,
    thread:!skipComments && /评论|留言|回复|跟帖/.test(text)};
}

function compareImage(input,page,finding) {
  if (!page.image || !page.imageHash || !page.imageUrl || !input.images?.length) return;
  const same = input.images.slice(0,3).findIndex(image => image === page.image && /^data:image\//.test(image));
  if (same >= 0) return {seedIndex:same+1,relation:"same",reason:"原页配图与该参考图的文件内容相同，仍需核实发布来源。"};
  const c = finding.imageComparison;
  if (c && Number.isInteger(c.seedIndex) && c.seedIndex>0 && c.seedIndex<=Math.min(input.images.length,3) &&
      ["same","different","variant","uncertain"].includes(c.relation) && typeof c.reason==="string" && c.reason.trim()) {
    return {seedIndex:c.seedIndex,relation:c.relation,reason:c.reason.trim().slice(0,240),
      ...(c.relation==="variant" && ["redraw","caption","layout"].includes(finding.edit) ? {change:finding.edit} : {})};
  }
}

function variantQueries(planned, original, skipComments, readImages, wording=false) {
  const {scene, words} = original || {};
  if (!scene || key(scene).length < 4 || !publicPhrase(scene)) return planned;
  const word = words.find(w => key(w).length >= 5 && publicPhrase(w));
  const literal = item => word && key(item.query).includes(key(word));
  const broad = planned.filter(item => !literal(item));
  const quoted = planned.find(item => literal(item) && !/\bsite:/i.test(item.query) &&
    item.query.includes(scene.slice(0,5)) && (!wording || /评论|留言|回复|热评|回应/.test(item.query)));
  // The model can produce several non-identical versions of the same
  // rhetorical device. Reserve an unscoped visual search up front, before
  // the site filter or any later quotation-driven leads consume the budget.
  // Use only the independently extracted scene, never the seed's wording,
  // the model's guesses or an example from a secondary source.
  const result = readImages ? [{
    kind:"variant",hypothesis:"保留事件和画面，检查是否有人改图、重新配字或以其他图像方式传播",
    query:scene + " 图片 二创"
  }] : [];
  if (word && !skipComments) result.push(quoted || {
    kind:"same", hypothesis:"通过原句定位同一事件的报道，核对其他人的具体回应",
    query:scene.slice(0,5) + " " + word + " 评论"
  });
  result.push(...broad);
  if (!broad.length)
    result.push({kind:"scene",hypothesis:"按场景定位作品，放开原来的措辞限制",query:scene});
  return result;
}

// Extract source-bound, explicitly attributed wording, never a search snippet.
// Require the same event in the vicinity of each quotation so a roundup or a
// page of unrelated recommendations cannot contribute a different story.
function expressions(page, original, skipComments, suggested, focus) {
  const {scene,words} = original || {};
  const text = (page.text || "").slice(0,12000);
  const results = [];
  const matches = [...text.matchAll(/[“「"]([^“”「」"\n]{4,90})[”」"]/gu)].map(m=>({phrase:m[1].trim(),index:m.index}));
  // A caption can be introduced with a colon instead of quotation marks.
  // Only accept a model-suggested line if it appears intact on this page.
  for (const phrase of suggested) {
    const index = text.indexOf(phrase);
    if (index >= 0 && !matches.some(m=>m.phrase.includes(phrase))) matches.push({phrase,index});
  }
  for (const {phrase,index} of matches) {
    const before = text.slice(Math.max(0,index-65),index);
    if (/(?:假如|举例|比如|假设|标题|编造|杜撰|虚构|示例|辟谣|并非|没有说)[^。？！]{0,40}$/.test(before)) continue;
    const comment = /(?:网友[^。？！“”「」]{0,10}(?:说|问|写|感叹|表示|留言|评论)|留言|评论区|评论中|那条评论|点赞最高|热评|跟帖|有人说)[^。？！“”「」]{0,24}$/.test(before);
    const caption = /(?:配文|文案|图中文字|图上写|字幕|配字|图中写|海报上写|原帖写|视频中写|帖文中写|图片上写)[^。？！“”「」]{0,12}$/.test(before);
    if (!caption && !comment || comment && skipComments) continue;
    const nearby = key(text.slice(Math.max(0,index-180),index));
    const exactScene = scene?.length >= 5 && (nearby.includes(key(scene)) ||
      (nearby.includes(key(scene.slice(0,5))) && words.some(w => key(w).length >= 5 && nearby.includes(key(w)))));
    // Screenshots and non-standard catalog titles may have no parseable
    // scene. Require both the model's grounded excerpt and an independently
    // matching event fragment from the pre-search focus or selected title.
    if (!exactScene && !(suggested.some(s=>s.includes(phrase)) &&
        Array.from(key(focus).matchAll(/(?=(.{5}))/gu),m=>m[1]).some(s=>nearby.includes(s)))) continue;
    results.push({phrase,kind:caption ? "配文" : "评论"});
  }
  return results;
}

module.exports = {openVariants, publicPhrase, imageQuote, variantQueries, expressions, nativeLookup, compareImage, eventContext};
