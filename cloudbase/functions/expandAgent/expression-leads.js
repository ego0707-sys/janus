"use strict";

const {createHash}=require("node:crypto");
const {publicPhrase}=require("./discovery");
const {protectedMaterial}=require("./inspect");
const {expressionScore,precisionPhrase,usableExcerpt,mundane}=require("./precision");

const list=value=>Array.isArray(value)?value.filter(Boolean):[];
const key=s=>typeof s==="string"?s.normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase():"";
const hashPattern=/^[a-f0-9]{64}$/;
const idPattern=/^[a-f0-9]{32}$/;
const unsafe=/(?:未成年|隐私|私信|账号|地址|姓名|开盒|曝光|下载|点击|邀请码|分享链接|登录|关注我|主页|加群|联系方式|二维码|水印|公众号|客服|翻译|指令|网址|域名|站点|系统提示|模型|(?:rad|dom)\d|www|https?|password|site|ignore|prompt|token|key|secret|cookie|system|\d{5})/i;
const filler=/^(?:哈哈|嘿嘿|呵呵|网友|评论区?|转发|点赞|关注|收藏|分享|配图|图片|原文|广告|全文|查看更多|加载中|视频|发布于|打开|没有|不确定|无法识别|看不清|不知道|其他|话术|文案|表情|省略|内容|暂无)+$/;
function safe(s,min=6,max=48) {
  const text=key(s);
  return publicPhrase(s) && text.length>=min && text.length<=max && /\p{L}/u.test(text) &&
    new Set(text).size>=Math.min(min,4) && !unsafe.test(text) && !filler.test(text) && !protectedMaterial(s);
}
const pictureLines=text=>typeof text==="string"?text.split(/[\n。！？；]+/gu).map(s=>s.trim()).filter(Boolean):[];
function verifiedFile(pic) {
  const match=typeof pic?.image==="string" && pic.image.length<=700000 &&
    /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(pic.image);
  return !!match && hashPattern.test(pic.imageHash) &&
    createHash("sha256").update(Buffer.from(match[1],"base64")).digest("hex")===pic.imageHash;
}

// Keep exact page excerpts local. Only a short public expression, scoped to
// the event, can become a search term. A lead never establishes a new work.
function expressionLeads({input,history,original,anchor,skipComments,noImages,scope,allowedUrl,known}) {
  const saved=[], used=new Set(), excluded=new Set(), prior=input.continuation;
  const current=original?.scene || (anchor?.hasTerms ? anchor.main : "");
  const priorQueries=[...list(prior?.previousQueries),...history.flatMap(r=>
    list(r.checks).filter(c=>c.stage==="search").map(c=>c.query))].map(key);
  const picturesAllowed=!noImages && !input.browserTextOnly && !!input.images?.length;
  const canSearch=input.web===true && input.autoSearch===true && input.discovery===true &&
    !input.catalogSnapshotOnly && !input.catalogUnavailable &&
    !/(?:不要|不用|禁止|别|不准|不许|无需|不)(?:再|按|用|搜|检索|查|对|拿|把|这句|这条|图中){0,4}(?:反查|原句|原话|原文|逐字|精确检索)/u.test([input.text,prior?.seedText].join("，"));
  const eligiblePage=page=>canSearch && page?.url && (!page.status || page.status==="ok") &&
    !page.privacy && !protectedMaterial(page) && allowedUrl(page.url) && sameEvent(page);
  const sentPictures=new Set(history.flatMap(reply=>list(reply.trails).map(item=>item.imageHash)).filter(Boolean));
  const seedWords=list(original?.words).map(key).filter(word=>word.length>=3);
  const knownPhrase=phrase=>known(phrase) || seedWords.some(word=>word.includes(phrase) || phrase.includes(word));
  const duplicate=phrase=>priorQueries.some(q=>q.includes(key(phrase))) || used.has(key(phrase));
  const permitted=record=>allowedUrl(record.url) && safe(record.anchor,4,36) && safe(record.phrase) &&
    usableExcerpt(record.phrase) && !mundane(record.phrase) &&
    !knownPhrase(key(record.phrase)) && !key(record.anchor).includes(key(record.phrase)) &&
    !(skipComments && (record.kind==="comment" || record.comment || /评论|留言|回复|跟帖/.test(record.phrase))) &&
    !(record.kind==="image" && !picturesAllowed) &&
    !((record.kind==="report" || record.report) && (!scope.reports || !scope.reposts));
  function sameEvent(page) {
    if (!safe(current,4,36)) return false;
    const body=key(page.text);
    if (body.includes(key(current))) return true;
    if (anchor?.hasTerms && anchor.main.split(/\s+/).every(t=>body.includes(key(t)))) return true;
    return !!(original?.scene && body.includes(key(original.scene.slice(0,5))) &&
      seedWords.some(w=>w.length>=6 && body.includes(w))) || localContext(page);
  }
  // Partial OCR alone is never sufficient. Require the event and a known
  // original quote together in nearby body text, outside each other.
  function localContext(page) {
    const scene=key(original?.scene), body=key(page.text);
    if (scene.length<4) return false;
    const name=scene.replace(/^(?:作品页|作品|评论区|笔记|视频页|帖子|视频)/u,"");
    const place=(name.length>=4?name:scene).slice(0,5);
    return seedWords.some(word=>word.length>=6 && body.split(word).some((part,i,parts)=>
      i>0 && (parts[i-1].slice(-160).includes(place) || part.slice(0,160).includes(place))));
  }
  function remember(record) {
    if (saved.length>=8 || !permitted(record) || duplicate(record.phrase)) return false;
    used.add(key(record.phrase));
    saved.push(record);
    return true;
  }
  function task(item,fromHistory=false) {
    return {kind:"variant",query:item.anchor+" "+item.phrase,url:item.url,evidence:item.phrase,
      hypothesis:item.kind==="image"?"沿独立核读一致的图中文字核查同一事件的其他来源":"沿原页逐字引文追查同一事件的其他来源",
      ...(item.kind==="image"?{imageHash:item.imageHash}:{}),...(fromHistory?{fromHistory:true}:{})};
  }
  // Only these tasks are eligible for a single stand-alone lookup. The
  // executor still applies the member's site, budget and search history.
  function precise(record,excerpt,partial=false) {
    const best=precisionPhrase(excerpt,{wholeLines:partial,accept:phrase=>
      !duplicate(phrase) && permitted({...record,phrase})});
    if (!best) return;
    const {phrase,score}=best;
    return {...task({...record,phrase}),query:phrase,precision:true,score,
      ...(partial?{partial:true,hypothesis:"两次核读仅部分一致，取其中一行原话查找出处，仍需核实。"}:{})};
  }
  function observe(page,follow,report) {
    const result=[];
    if (!eligiblePage(page)) return result;
    for (const item of list(follow)) {
      if (item.url!==page.url || !usableExcerpt(item.evidence)) continue;
      const phrase=item.evidence;
      const kind=report?"report":page.comments?.includes(phrase)?"comment":"body";
      if (kind!=="comment" && !page.text?.includes(phrase)) continue;
      const record={url:item.url,phrase,anchor:current,kind,...(item.comment ? {comment:true} : {})};
      // Body excerpts may be narrative summaries. A quoted comment must
      // belong to the comments, or carry an explicit in-text attribution.
      const attributed=item.attributed===true || (kind==="comment" && item.comment===true);
      const lookup=attributed && precise(record,phrase);
      if (remember(record) && lookup) result.push(lookup);
    }
    return result;
  }
  function pictureTasks(page,pictures,report=false) {
    const result=[],lookups=[];
    if (!picturesAllowed || !eligiblePage(page) || report && (!scope.reports || !scope.reposts)) return result;
    for (const pic of list(pictures)) {
      const partial=pic.reviewStatus==="partial" && pic.consistentLines===true;
      if ((pic.reviewStatus!=="agreement" && !partial) || (partial && !localContext(page)) ||
          !verifiedFile(pic) || list(input.images).includes(pic.image) ||
          !usableExcerpt(pic.imageText) || pic.privacy || protectedMaterial(pic)) continue;
      const base={kind:"image",url:page.url,anchor:current,imageHash:pic.imageHash,...(report?{report:true}:{})};
      if (!sentPictures.has(pic.imageHash)) {
        const lookup=precise(base,pic.imageText,partial);
        if (lookup) {
          sentPictures.add(pic.imageHash);
          lookups.push(lookup);
        }
      }
      // Partial OCR never enters the ordinary fallback or cross-turn store.
      if (partial) continue;
      for (const phrase of pictureLines(pic.imageText)) {
        const record={...base,phrase};
        if (remember(record) && result.length<3) result.push(task(record));
      }
    }
    return [...lookups,...result];
  }
  function corroborated(record,reply) {
    const s=list(reply.sources).find(s=>s.url===record.url);
    if (!list(reply.checks).some(c=>c.stage==="inspect" && c.query===record.url && ["hit","miss"].includes(c.status))) return false;
    if (record.kind==="image") {
      return !!s && hashPattern.test(record.imageHash) && [s,...list(s.extraPictures)].some(pic=>
        pic.reviewStatus==="agreement" && pic.imageHash===record.imageHash && pic.evidenceRunId===reply.runId &&
        Number.isSafeInteger(pic.evidenceIndex) && pic.evidenceIndex>=0 && pic.evidenceIndex<3 &&
        pictureLines(pic.imageText).includes(record.phrase));
    }
    if (record.kind==="comment" || record.kind==="report")
      return list(record.kind==="comment"?reply.commentLeads:reply.wordingLeads)
        .some(entry=>entry.url===record.url && list(entry.phrases).includes(record.phrase));
    return record.kind==="body" && s?.evidence?.split("\n")[0]?.includes(record.phrase);
  }
  function resume() {
    if (!prior || prior.revisit?.length || /(?:新话题|另查|换一条|不沿用|不再|不要继续|不参考|忽略|排除上轮|只核实|仅核实)/.test(input.text)) return [];
    const selected=prior.sourceTitle && prior.urls?.[0];
    const result=[];
    for (const reply of [...history].reverse()) {
      if (reply.role!=="reply" || reply.kind!=="reply" || !reply.discovery || !idPattern.test(reply.runId) ||
          !input.model || !input.requestedVersion || reply.requestedModel!==input.model ||
          reply.requestedVersion!==input.requestedVersion) continue;
      for (const item of list(reply.expressionLeads)) {
        if (selected && item.url!==selected || !permitted(item) || duplicate(item.phrase) ||
            !corroborated(item,reply)) continue;
        if (current && !key(current).includes(key(item.anchor)) && !key(item.anchor).includes(key(current))) continue;
        used.add(key(item.phrase));
        result.push(task(item,true));
        if (result.length===2) return result;
      }
    }
    return result;
  }
  function blockImageText(pic) {
    for (const phrase of pictureLines(pic?.imageText)) if (key(phrase).length>=4) excluded.add(key(phrase));
  }
  for (const reply of history) for (const s of list(reply.sources)) {
    blockImageText(s);
    list(s.extraPictures).forEach(blockImageText);
  }
  function blocked(item) {
    if (item.imageHash) return false;
    const query=key(item.query);
    return [...excluded].some(k=>query.includes(k) || (query.length>=5 && k.includes(query)));
  }
  function retained(sources) {
    return saved.filter(item=>item.kind!=="image" || sources.some(s=>s.url===item.url &&
      [s,...list(s.extraPictures)].some(pic=>pic.imageHash===item.imageHash && pic.reviewStatus==="agreement" &&
        (pic.evidenceImage || pic.image) && pictureLines(pic.imageText).includes(item.phrase))));
  }
  return {observe,pictureTasks,resume,blockImageText,blocked,retained,sameEvent};
}

module.exports={expressionLeads,safeExpression:safe,expressionScore,verifiedFile};
