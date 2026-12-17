"use strict";

// Synchronous, in-process retrieval. URLs identify sources only and are
// never opened. A match is a reference, not a verdict on a new case.
const quotas = new Map([["report",3],["reject",1],["pending",1]]);
const labels = value=>Array.isArray(value)?value.filter(s=>typeof s==="string"):[];
const key = s=>typeof s==="string"?s.normalize("NFKC").trim().toLowerCase():"";

function sourceKey(raw) {
  if (typeof raw!=="string" || !raw.trim()) return "";
  try {
    const url=new URL(raw.trim());
    if (!["http:","https:"].includes(url.protocol)) return raw.trim();
    url.hash="";
    for (const name of [...url.searchParams.keys()])
      if (/^(?:utm_.*|fbclid|gclid|from|share_source)$/i.test(name)) url.searchParams.delete(name);
    url.searchParams.sort();
    return url.origin+url.pathname.replace(/\/+$/,"")+url.search;
  } catch { return raw.trim(); }
}

// Build the closure before validating content or scoring. An out-of-scope
// card can be linked through a nonmatching copy to another group or URL.
function eligible(cards,groups,topics) {
  const parent=cards.map((_,i)=>i), index=new Map(), blocked=[];
  function root(i) {
    while (parent[i]!==i) {
      parent[i]=parent[parent[i]];
      i=parent[i];
    }
    return i;
  }
  cards.forEach((card,i)=>{
    const group=key(card?.group), id=key(card?.id), url=sourceKey(card?.source?.url);
    for (const token of [group && "g:"+group,id && "i:"+id,url && "u:"+url]) {
      if (!token) continue;
      if (index.has(token)) parent[root(i)]=root(index.get(token));
      else index.set(token,i);
    }
    if (groups.has(group) || topics.size && [card?.topics,card?.terms].some(values=>
      labels(values).some(topic=>topics.has(key(topic))))) blocked.push(i);
  });
  const exclude=new Set(blocked.map(root));
  return cards.flatMap((card,i)=>{
    const family=root(i);
    return !exclude.has(family) && quotas.has(card?.kind) && key(card.id) && key(card.group)
      ? [{card,family}] : [];
  });
}

function searchKnowledge(query,corpus,options={}) {
  if (!options || typeof options!=="object" || Array.isArray(options) || options.disabled || typeof query!=="string" ||
      !query.trim() || !Array.isArray(corpus?.cards) || !corpus.cards.length) return [];
  const {excludeGroups=[],excludeTopics=[]}=options;
  if (![excludeGroups,excludeTopics].every(a=>Array.isArray(a) && a.every(s=>key(s)))) return [];
  const rows=eligible(corpus.cards,new Set(excludeGroups.map(key)),new Set(excludeTopics.map(key)));
  const remaining=new Map(quotas), selected=[], used=new Set(), ids=new Set();
  for (const {card,family,score} of rank(key(query.slice(0,4096)),rows)) {
    const bucket=family+":"+card.kind,id=key(card.id);
    if (!remaining.get(card.kind) || used.has(bucket) || ids.has(id)) continue;
    selected.push({...card,score});
    used.add(bucket);
    ids.add(id);
    remaining.set(card.kind,remaining.get(card.kind)-1);
    if (![...remaining.values()].some(Boolean)) break;
  }
  return selected;
}

// Remove request scaffolding and interface labels. Keep boundaries: never
// create an apparent quote by joining separate lines or separate fields.
const context=/(?:历史(?:上|记录|资料)?|以往|以前|过去|曾经|之前|当时|有没有|有没|有无|是否|哪些|什么|怎么|查过|查到|查找|找到|发生过|出现过|遇到过|看过|见过|收过|收录过?|记录过?|请问|麻烦|帮我|查一下|查查|找找|搜搜|看看|关于|类似|同类|同样|相关|其他|这种|这个|一些|一个|知识库|资料库|目录|旧样本|老样本|样本|例子|案例|线索|扩线|选题|作品|评论区?|回复|留言|跟帖|楼中楼|热评|视频|截图|图片|原图|帖子|原帖|正文|平台|网站|站内|账号|网友|内容|话术|说法|搜索|检索|关键词|编号|风险领域|证据|材料|补证|建组|交回|裁定|反例|正例|判定|对照)/gu;
const uninformative=/^(?:我们|大家|用户|这里|可以|还要|有没有|一条|一个|一件|这条|那个|那种|同款|同质化|之前|更多|比较|问题|的话|中的|的?吗|的?呢|报告|简报|专报|通报|文档|资料|档案|原文|记录|题材|主题|来源|位置|说明|目前|当前|当时|已经|核对|查阅|the|and|with|for|from|https?|www|com)$/u;
// Strip editorial boilerplate, not the suffix of a meaningful compound.
// For example a generic document type alone is not the subject of a search.
const metadata=/(?:查一查|搜一搜|看一看|目前|当前|已经|仅?核对了?|原文位置|(?:报告|简报|文档)(?:主题|标题|编号|内容)(?:是|为)?|主题(?:是|为)|出处页码)/gu;
const weakEdge=/^[的了与和或是在有对及把将要也而就为]|[的了与和或是在有对及把将要也而就为]$/u;
function tokens(value,offer,initials) {
  if (typeof value!=="string") return;
  const text=key(value.slice(0,4096)).replace(/https?:\/\/[^\s，。！？]+/gu," ")
    .replace(/\b[a-z]+[-_]\d+\b/gu," ").replace(metadata," ").replace(context," ");
  for (let part of text.match(/[\p{Script=Han}]+|[a-z0-9]+/gu) || []) {
    if (part.length>2) part=part.replace(/[的呢吗吧呀啊]+$/u,"");
    if (part.length<2 || uninformative.test(part)) continue;
    if (/^[a-z0-9]/u.test(part)) {
      if (part.length>=3 && part.length<=48 && /[a-z]/u.test(part)) offer(part,Math.min(part.length,4),true);
      continue;
    }
    const chars=Array.from(part);
    for (let i=0;i<chars.length-1;i++) {
      if (initials && !initials.has(chars[i])) continue;
      let word=chars[i];
      for (let n=2;n<=4 && i+n<=chars.length;n++) {
        word+=chars[i+n-1];
        // A shared connective next to two common characters is not an
        // independent three-character clue. Keep full, deliberate labels.
        if (!(weakEdge.test(word) && n!==chars.length) && !uninformative.test(word) && !/^(.)\1+$/u.test(word))
          offer(word,n,n===chars.length);
      }
    }
  }
}

function rank(query,rows) {
  const wanted=new Map(), families=new Set(), matches=[], initials=new Set();
  tokens(query,(term,width,whole)=>{
    initials.add(String.fromCodePoint(term.codePointAt(0)));
    if (!wanted.has(term)) wanted.set(term,{width,whole,seen:new Set()});
    else if (whole) wanted.get(term).whole=true;
  });
  const identifiers=value=>key(value).match(/[a-z0-9]+(?:[./:_-][a-z0-9]+)*/gu) || [];
  const codes=new Set(identifiers(query.replace(/https?:\/\/[^\s，。！？]+/gu," ")));
  const numbers=new Set([...codes].filter(s=>/[a-z]/u.test(s) && /\d/u.test(s)));
  for (const {card,family} of rows) {
    const id=key(card.id), named=query===id || (id.length>=2 && /[a-z]/u.test(id) && codes.has(id)) ||
      numbers.size>0 && [card.group,card.title,card.source?.title].some(s=>identifiers(s).some(code=>numbers.has(code)));
    const hits=new Map();
    families.add(family);
    if (wanted.size) {
      // One contribution per term, using its strongest field. Repetitions
      // in copies and boilerplate must not dominate relevance or frequency.
      function read(text,weight) {
        tokens(text,(term,width,whole)=>{
          const feature=wanted.get(term);
          if (!feature) return;
          if (weight>=2) feature.seen.add(family);
          const value=weight*(whole && weight>=3?1.25:1);
          if (value>(hits.get(term)||0)) hits.set(term,value);
        },initials);
      }
      read(card.title,3.5);
      for (const term of labels(card.terms)) read(term,4);
      read(card.summary,2);
      for (const excerpt of labels(card.evidence)) read(excerpt,2);
      for (const topic of labels(card.topics)) read(topic,1);
      read(card.source?.title,1);
      read(card.reason,1);
      for (const limit of labels(card.limits)) read(limit,0.5);
    }
    if (named || hits.size) matches.push({card,family,hits,named});
  }
  const ranked=[];
  const distinctive=[...wanted.values()].some(t=>t.width>=3 && t.seen.size && t.seen.size*3<=families.size);
  for (const {card,family,hits,named} of matches) {
    let score=0, extra=0, strong=named, generic=distinctive && !named;
    const fragments=[];
    for (const [term,weight] of hits) {
      const {width,whole,seen}=wanted.get(term);
      const rarity=Math.log((families.size+1)/(seen.size+0.5));
      const points=weight*(width===2?0.4:width===3?1:1.8)*(0.25+rarity);
      if (weight<2) {extra+=points;continue;}
      score+=points;
      if (seen.size*4<families.size*3) generic=false;
      // A limit or previous decision can refine an existing match but
      // never trigger one by itself. A bare bigram needs an exact label.
      if (width>=4 || width===3 && (whole || weight>4) ||
          width===2 && whole && weight>4 && wanted.size===1) strong=true;
      // Scattered pairs in the narrative or template can otherwise pass
      // as two independent clues even after the best match is held out.
      if ((width===2 || width===3) && (weight>4 || whole && weight>=3)) fragments.push(term);
    }
    if (generic || !strong && !fragments.some(a=>fragments.some(b=>
      !a.includes(b) && !b.includes(a) && a.at(-1)!==b[0] && b.at(-1)!==a[0]))) continue;
    score+=Math.min(score/4,extra);
    ranked.push({card,family,score:(named?1000000:0)+Number(score.toFixed(4))});
  }
  // Outcome is deliberately absent from the scoring formula. A similar
  // topic supplies context; its historic decision does not classify the query.
  return ranked.sort((a,b)=>b.score-a.score || String(a.card.id).localeCompare(String(b.card.id),"en"));
}

module.exports={searchKnowledge};
