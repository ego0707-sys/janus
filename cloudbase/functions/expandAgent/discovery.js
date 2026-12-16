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

function variantQueries(planned, original, skipComments, readImages) {
  const {scene, words} = original || {};
  if (!scene || key(scene).length < 4 || !publicPhrase(scene)) return planned;
  const word = words.find(w => key(w).length >= 5 && publicPhrase(w));
  const literal = item => word && key(item.query).includes(key(word));
  const broad = planned.filter(item => !literal(item));
  const quoted = planned.find(item => literal(item) && !/\bsite:/i.test(item.query) &&
    item.query.includes(scene.slice(0,5)));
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

module.exports = {openVariants, publicPhrase, imageQuote, variantQueries, expressions};
