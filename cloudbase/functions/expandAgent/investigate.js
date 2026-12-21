"use strict";
const {screenSearch,definitionQuery,historyQuery}=require("./music-pivot");
const {publication,publicArticle}=require("./work-links");
const {browserTask, textOnly} = require("./browser");
const {offlineOnly} = require("./materials");
const {classify, canQuestion, isQuestion, resolveObjective, skipComments:omitComments, scopeOf, createInvestigation} = require("./planning");
const {sensitiveQuery}=require("./native-search");
const {openAIErrorMessage}=require("./protocols");
const execution = require("./execution");
const {createToolRouter}=require("./tool-router");
const {selectCorrection,prioritize,reviewRun}=require("./debrief");
const {workRoutes,pictureRoutes,pendingRoutes,musicDiscussion,primaryTrack,rankEdits}=require("./work-routes");
const {traversal} = require("./related");
const {eventAnchor,redirect,publicationSurface,samePicture} = require("./adaptive");
const {selectPageImage} = require("./visual-evidence");
const {reviewPictures,responseTitle,confirmedReading} = require("./visual-review");
const {createHighlights,preferPicture,followupPictures,summary:highlightSummary} = require("./highlights");
const {usableExcerpt,mundane} = require("./precision");
const {expressionLeads,safeExpression} = require("./expression-leads");
const {openVariants, publicPhrase, imageQuote, variantQueries, expressions, nativeLookup, compareImage, eventContext} = require("./discovery");
const {nameChoices,publicLink,publicLinks}=require("./conversation");
const {pageURL,protectedMaterial} = require("./inspect");
const {adjudicate,summarize,protectedDecision} = require("./conclusion");
const {assessGuidance}=require("./evidence-guidance");

const rows = v => Array.isArray(v) ? v.filter(Boolean) : [];
const cut = (v, n = 300) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const plain = value => cut(value,420).replace(/\s+/gu,' ').replace(/([\\`*_\[\]<>|~])/g,'\\$1');
const norm = v => cut(v, 12000).normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
const strings = v => rows(v).slice(0, 10).map(x => cut(x, 200)).filter(Boolean);
function quoted(text, quote) {
  const excerpt = cut(quote, 180).replace(/\s+/g,' ');
  return excerpt.length >= 2 && cut(text, 12000).replace(/\s+/g,' ').includes(excerpt);
}
function quotedComment(page,quote) {
  return quoted(page.comments,quote) && (!Array.isArray(page.commentQuotes) ||
    page.commentQuotes.some(row=>quoted(row,quote)));
}
function excerpt(page,quote) {
  // Some pages put the visible comment feed after the article in text.
  // Never quote across two comment boundaries, even via that copy.
  if (quoted(page.comments,quote)) return quotedComment(page,quote);
  return quoted(page.text,quote);
}
function url(v) {
  try {
    const u = new URL(v);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.href.length > 2000) return '';
    u.hash = '';
    return u.href;
  } catch { return ''; }
}
function key(v) {
  if (!url(v)) return '';
  const u = new URL(v);
  const host = u.hostname.replace(/^www\./, '');
  const path = u.pathname.replace(/\/+$/, '');
  if (/^(?:mobile\.)?(x|twitter)\.com$/.test(host) && /\/status\/\d+/.test(path)) return 'x:' + path.match(/\/status\/(\d+)/)[1];
  if (host === 'xiaohongshu.com' && /^\/(explore|discovery\/item|note)\//.test(path)) return 'xhs:' + path.split('/').pop();
  if (/^(m\.)?weibo\.(com|cn)$/.test(host) && /^\/(\d+|status|detail)\/[a-zA-Z0-9]+$/.test(path)) return 'weibo:' + path.split('/').pop();
  if (/^(?:m\.)?(?:douyin|iesdouyin)\.com$/.test(host) && /^\/(?:share\/)?(?:video|note)\/\d+$/.test(path))
    return 'douyin:' + path.split('/').pop();
  if (host==="youtu.be" || /^(?:m\.)?(?:bilibili|youtube)\.com$/.test(host)) {
    const work=publication(v);
    if (work) return work.key;
  }
  for (const k of [...u.searchParams.keys()]) if (/^(utm_.+|spm|from|share_source|fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return host + path + u.search;
}
// Restrict mirror matching to cited secondary articles. Never merge two
// original posts based on similar text or a shared event.
function articleMirror(source, prior) {
  const u=new URL(source.url);
  const title=norm(source.title).split(/[-_|｜]/)[0];
  if (title.length<10 || u.pathname.length<6) return;
  const identity=key(source.url).replace(/^(?:m|mobile)\./,"");
  return prior.find(s=>s.kind==="repost" && new URL(s.url).hostname!==u.hostname &&
    key(s.url).replace(/^(?:m|mobile)\./,"")===identity && norm(s.title).split(/[-_|｜]/)[0]===title);
}
function publicCandidate(value) {
  try {
    const u = pageURL(value);
    if (u.href.length > 2000 || [...u.searchParams.keys()].some(k =>
      /(?:^sig$|^sign$|token|^key$|api[_-]?key|^auth$|authorization|passwd|password|secret|cookie|session|credential|signature)/i.test(k))) return "";
    return u.href;
  } catch { return ""; }
}
const nativeSource = candidate => candidate.engine ? {
  engine:candidate.engine, ...(candidate.imageUrl ? {previewUrl:candidate.imageUrl} : {})
} : {};
const reviewStatus = value => ['agreement','partial','conflict','unverified'].includes(value) ? value : '';

// A secondary picture can only point back to a real attachment of this
// page. The selected main picture may itself have been the second or third.
function additionalPictures(page,primary,entries) {
  if (!primary.image || !primary.imageHash || !url(primary.imageUrl) || !Array.isArray(entries)) return [];
  const originals=[page,...rows(page.additionalImages).slice(0,2)];
  const result=[];
  for (const entry of entries.slice(0,6)) {
    const picture=originals.find(p=>p.image===entry?.image && p.imageHash===entry?.imageHash &&
      p.imageUrl===entry?.imageUrl);
    if (!picture || typeof picture.image!=='string' || picture.image.length>700000 ||
        !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(picture.image) ||
        !cut(picture.imageHash,80) || !publicCandidate(picture.imageUrl) ||
        protectedMaterial(entry.imageText,picture.imageUrl)) continue;
    if ([primary,...result].some(p=>p.imageHash===picture.imageHash || p.image===picture.image ||
        p.imageUrl===picture.imageUrl)) continue;
    const status=reviewStatus(entry.reviewStatus);
    const imageText=!['conflict','unverified'].includes(status) && imageQuote(entry.imageText) &&
      phraseKey(entry.imageText).length>=3 ? cut(entry.imageText,100) : '';
    const change=['redraw','caption','layout'].includes(entry.change) ? entry.change : '';
    if (!imageText && !change && !status) continue;
    result.push({image:picture.image,imageUrl:picture.imageUrl,imageHash:picture.imageHash,imageText,change,
      ...(status?{reviewStatus:status}:{})});
    if (result.length===2) break;
  }
  return result;
}

function allocatePictures(pictures, imageScores) {
  const priority=p=>imageScores?.get(p.imageHash) || 0;
  for (const item of pictures) {
    item.extra.sort((a,b)=>priority(b)-priority(a));
    item.score+=Math.max(priority(item.source),priority(item.extra[0] || {}));
  }
  const main=pictures.sort((a,b)=>b.score-a.score).slice(0,3);
  const saved=[];
  for (const {source,bytes,extra} of main) {
    if (saved.length===3) return;
    source.evidenceImage=bytes;
    saved.push({image:bytes,imageHash:source.imageHash,imageUrl:source.imageUrl});
    // Keep an independently read companion attached to its own page.
    const pic=extra[0];
    if (pic && priority(pic) && saved.length<3 && !saved.some(p=>p.imageHash===pic.imageHash)) {
      (source.extraPictures ||= []).push(pic);
      saved.push(pic);
    }
  }
  for (const {source,extra} of main) for (const pic of extra) {
    if (saved.length===3) return;
    if (saved.some(p=>p.imageHash===pic.imageHash || p.image===pic.image || p.imageUrl===pic.imageUrl)) continue;
    (source.extraPictures ||= []).push(pic);
    saved.push(pic);
  }
}
function links(text) {
  return (cut(text, 4000).match(/https?:\/\/[^\s<>"「」【】、，。！？；（）]+/gi) || []).map(x => url(x.replace(/[),.]+$/, ''))).filter(Boolean);
}
const domestic = [
  [/小红书|xiaohongshu|\bxhs\b/i, 'xiaohongshu.com'],
  [/微博|weibo/i, 'weibo.com', 'weibo.cn'],
  [/抖音|douyin/i, 'douyin.com', 'iesdouyin.com'],
  [/快手|kuaishou/i, 'kuaishou.com'], [/哔哩哔哩|B站|bilibili/i, 'bilibili.com'],
  [/微信|公众号|wechat/i, 'weixin.qq.com'], [/贴吧/, 'tieba.baidu.com'], [/知乎|zhihu/i, 'zhihu.com'],
  [/豆瓣|douban/i, 'douban.com'],
  [/虎扑/, 'hupu.com'], [/微店/, 'weidian.com'], [/v2ex/i, 'v2ex.com'],
  [/闲鱼/, 'goofish.com','2.taobao.com'], [/淘宝/, 'taobao.com'], [/天猫/, 'tmall.com'],
  [/京东/, 'jd.com'], [/拼多多/, 'pinduoduo.com','yangkeduo.com'], [/脉脉/, 'maimai.cn'],
  [/支付宝/, 'alipay.com'], [/西瓜视频/, 'ixigua.com'], [/央视频/, 'yangshipin.cn']
];
const platforms = [...domestic, [/\b(?:x|twitter)\b|推特/i, 'x.com', 'twitter.com'],
  [/YouTube/i, 'youtube.com', 'youtu.be'], [/Instagram/i,'instagram.com'], [/Reddit/i,'reddit.com'],
  [/Telegram|电报/i, 't.me','telegram.org'], [/Facebook/i,'facebook.com']];
const foreignHost = /(^|\.)(?:(?:x|twitter|facebook|instagram|reddit|youtube|threads)\.com|threads\.net|t\.me|telegram\.org)$/;
const belongs = (host, domain) => host === domain || host.endsWith("." + domain);
const domesticDomains = domestic.flatMap(([, ...hosts]) => hosts);
function domains(text, list = platforms) {
  return list.filter(([pattern]) => pattern.test(text)).flatMap(([, ...hosts]) => hosts);
}
const within = (host, allowed) => !allowed.length || allowed.some(d => belongs(host,d));

// A search page or account can mention the exact quote. It cannot prove a particular post.
function postPage(link) {
  const {hostname:host, pathname:path} = new URL(link);
  if (/^(?:search|passport|login|accounts|space)\./i.test(host) || host==='so.douyin.com') return false;
  if (belongs(host,'x.com') || belongs(host,'twitter.com')) return /^\/(?:[\w-]+|i\/web)\/status\/\d+(?:\/|$)/.test(path);
  // Douban's /group/topic/<id> is a post, unlike generic topic indexes.
  if (belongs(host,'douban.com')) return /^\/(?:review|annotation|note|group\/topic|people\/[^/]+\/status|subject\/\d+\/discussion)\/\d+\/?$/.test(path);
  if (/\/(?:search(?:_result|s)?|login|signin|passport|topics?|hashtag|tags?|profile|users?|popular|hotlist)(?:\/|$)/i.test(path)) return false;
  if (belongs(host,'xiaohongshu.com')) return /^\/(?:explore|discovery\/item|note)\/[\w-]+\/?$/.test(path);
  if (belongs(host,'weibo.com') || belongs(host,'weibo.cn')) return /^\/(?:\d+|status|detail)\/[\w-]+\/?$/.test(path);
  if (belongs(host,'douyin.com') || belongs(host,'iesdouyin.com')) return /^\/(?:share\/)?(?:video|note)\/[\w-]+\/?$/.test(path);
  if (belongs(host,'tieba.baidu.com')) return /^\/p\/\d+\/?$/.test(path);
  return true;
}

function targetCheck(text, directory, planned, inherited, objective={},excludedHost=()=>false, openExpressions=false) {
  // Avoid treating quoted titles, source hosts and mentions of a repost as destinations.
  const request = cut(text,4000).replace(/https?:\/\/[^\s<>"「」【】、，。！？；（）]+/gi,' ')
    .replace(/“[^”]*”|‘[^’]*’|「[^」]*」|《[^》]*》|"[^"]*"/g,' ');
  const decision=objective.intent==='decision';
  let cross = scopeOf({text:request}).across;
  let inland = decision ? /(?:仅限|只限|查|搜|找|核对|核实|仅在|只在|仅看|只看|范围\s*[：:]?|仅|只|限)\s*(?:境内|国内)/.test(request) :
    /境内|国内/.test(request);
  const eligible = (inland ? domestic : platforms).filter(([,host])=>!excludedHost(host));
  const permitted = name=>!domains(name).some(excludedHost);
  planned=planned.filter(permitted);
  inherited=inherited.filter(permitted);
  const actions = request.split(/[，。；！？\n]/).filter(t =>
    (!decision || objective.trace || /(?:只|仅|限)(?:在|去|允许|能|用|到)*(?:查|找|搜|核实|核对|看|限)/.test(t)) &&
    /查|找|搜(?!索词|词)|核实|核对|回溯|限定|只看/.test(t) && domains(t,eligible).length);
  const source=(decision || objective.intent==='trace') && objective.sourcePlatform;
  const scope = actions.length ? actions.join(' ') : source || (decision?'':request);
  const named = eligible.filter(([pattern]) => {
    const hit = pattern.exec(scope);
    if (!hit) return false;
    const before = scope.slice(0,hit.index).trim(), after = scope.slice(hit.index + hit[0].length).trim();
    if (/^x$/i.test(hit[0]) && scope!==source && !/[查搜找在到去限和及与或、]$/.test(before) &&
        !/^(?:上|站内|平台|推文|原帖|帖子|和|或|、|及|与)/.test(after)) return false;
    return !/^(?:上|里|平台)?\s*(?:的)?\s*(?:转发|转帖|转载|转的|转到|搬运|截图|看到|看见|刷到)/.test(after);
  });
  // A follow-up keeps the selected platform unless this turn changes the scope.
  const carried = !cross && !inland && !named.length ? inherited : [];
  cross ||= carried.includes('跨平台') && scopeOf({text:request}).allowCross;
  inland ||= carried.includes('境内');
  const explicit = cross ? [] : named.length ? named.flatMap(([, ...hosts]) => hosts) : domains(carried.join(' '));
  const lookup = decision ? [] : strings(directory.map(c => c.lookupPlatform)).filter(permitted);
  if (decision && !actions.length) planned=[];
  const trace = lookup.flatMap(s => domains(s, domestic));
  const model = planned.join(' '), inferred = domains(model);
  // Keep the suggested site as a search route and for tracing the seed.
  // Open wording questions also admit distinct, identifiable publications
  // elsewhere. An article, search hit or collection alone is not a work.
  const independent=openExpressions && !cross && !named.length && !carried.length && !inland;
  const targets = explicit.length ? explicit : trace.length ? trace : inland ? [] : inferred;
  const sites = platforms.filter(([,host]) => targets.includes(host));
  const site = !cross && sites.length === 1 ? sites[0][1] : '';
  const target = (link, relation, supplied = false) => {
    const host = new URL(link).hostname;
    if (!postPage(link) || (inland && !within(host,domesticDomains))) return false;
    if (explicit.length) return within(host, explicit);
    if (independent && ['same_method','variant'].includes(relation) && publication(link)) return true;
    // The catalog's requested lookup site outranks a model guess at the repost site.
    // An explicit cross-platform expansion widens variants, never the seed's origin.
    if (trace.length && (!cross || relation === 'original')) return within(host,trace);
    if (inland || cross || supplied) return true;
    if (!inferred.length && /境内|国内/.test(model)) return within(host,domesticDomains);
    return within(host, inferred);
  };
  const targetPlatforms = cross || independent ? (inland ? ['境内','跨平台'] : ['跨平台']) : named.length ? named.map(([pattern]) => pattern.exec(scope)[0]) :
    carried.length ? carried : trace.length ? lookup : inland ? ['境内'] : planned;
  return {target, site, targetPlatforms,explicitX:explicit.includes('x.com'),namedSites:named.map(([,host])=>host)};
}

// A classification request can justify checking its source, never a search
// for unrelated examples. Only use public details supplied by the member.
function sourceLookup(input,objective,site) {
  const prompt=[input.text,input.continuation?.seedText].filter(Boolean).join('\n');
  if (!site || protectedMaterial(prompt) || /私密|私人账号|真实姓名|身份证|住址|手机号|联系方式|密码|凭证|令牌/.test(prompt)) return {};
  const material=prompt.split(/[。！？!?；;\n]/).filter(t=>
    !/(?:如果|假设|例如|比如|示例|若应|若要|要是|建议搜|关键词|检索词|搜索词|怎么写)/.test(t)).join('\n');
  const handle=material.match(/(?:^|[\s，、:：]|账号|用户|博主)@([A-Za-z][A-Za-z0-9_]{1,28})(?![\w.])/u)?.[1];
  const date=material.match(/\b20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}(?!\d)/)?.[0];
  const quote=Array.from(material.matchAll(/[“「『‘"]([^”」』’"\n]{4,60})[”」』’"]/gu),m=>m[1].trim())
    .find(v=>safeExpression(v,4,48) && !/收录|风险领域|建组|交回|是否应|怎么写/.test(v));
  const author=handle && !/\d{5}|secret|token|key|password|cookie/i.test(handle) && domains(objective.sourcePlatform || '').includes(site)
    ? handle : '';
  if (!quote && !(author && date)) return {};
  const terms=[author && quote && [author,quote].join(' '),
    author && date && [author,date].join(' '),quote].filter(Boolean);
  const queries=[...new Set(terms)].slice(0,2).map(term=>({query:'site:'+site+' '+term}));
  return {queries,author};
}

function excludedPlatforms(input) {
  const clean=[input.text,input.continuation?.seedText].join('，').replace(/https?:\/\/[^\s，。！？；]+|“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|"[^"]*"/ig,' ');
  const exclude=Array.from(clean.matchAll(/(?:不要|不用|别|禁止|请勿|无需|不准|排除|跳过|不(?=查|搜|看|访问|打开|读))(?:再|去|在|到|查找|查阅|查|搜索|搜|看|核实|核对|访问|打开|使用|读取|读|检索)*([^，,。！？；\n]{1,14})/g),m=>m[1]);
  const sites=exclude.flatMap(t=>domains(t));
  const foreign=exclude.some(t=>/^(?:任何|所有)?(?:境外|外网|海外|国外)/.test(t));
  const prior=input.continuation;
  const limited=prior && scopeOf({text:prior.seedText}).single && !scopeOf({text:input.text}).single &&
    !scopeOf({text:input.text}).across;
  const inherited=limited ? domains(strings(prior.targetPlatforms).join(' ')) : [];
  return host=>foreign && foreignHost.test(host) || sites.some(site=>belongs(host,site)) || !within(host,inherited);
}

// Keep one query per direction ahead of additional wordings. Follow-up searches
// must point to an excerpt from an actual page in the immediately preceding round.
function tasks(queries, directions, pages) {
  const lead = [], extra = [], kinds = new Set(), proposed = new Set();
  for (const d of rows(directions).slice(0,10)) {
    const query = cut(d.query,200), hypothesis = cut(d.hypothesis,160);
    if (!query) continue;
    proposed.add(norm(query));
    if (!hypothesis || !['same','variant','scene'].includes(d.kind)) continue;
    const item = {kind:d.kind, hypothesis, query};
    if (['work','interaction','expression','visual','report'].includes(d.target)) item.target=d.target;
    if (pages) {
      const page = pages.find(p => p.url === d.url);
      if (!page || !excerpt(page,d.evidence)) continue;
      item.url = page.url;
      item.evidence = cut(d.evidence,180);
    }
    (kinds.has(d.kind) ? extra : lead).push(item);
    kinds.add(d.kind);
  }
  return [...lead,...extra,...strings(queries).filter(q => !proposed.has(norm(q))).map(query => ({query}))];
}

function consistent(f, commentTask) {
  if (f.matchKind === undefined) return true; // Older providers returned relation alone.
  if (f.matchKind === 'scene') return f.relation === 'topic' || f.relation === 'unknown' ||
    (f.relation === 'same_method' && commentTask);
  return f.matchKind === (f.relation === 'same_method' ? 'same' : f.relation);
}

// Only an explicit request for alternatives can replace a damaged plan. Never
// turn an example, a rewrite, an embedded instruction or a question into consent.
const phraseRequest = /(?:其他|其它|别的|更多|类似|同类|相似|同款)(?:的)?(?:话术|文案|表达|说法|措辞)/;
const directLookup = /^(?:请|麻烦)?(?:帮我|帮忙)?(?:再)?(?:查查?|查一下|找找?|找一下|搜搜?|搜一下|搜索)(?:看)?(?:还有没有|还有哪些|还有什么|有没有)?(?:其他|其它|别的|更多|类似|同类|相似|同款)的?(?:话术|文案|表达|说法|措辞)(?:吗|呢)?$/;
const unsafePhrase = /(?:https?:|@|[0-9０-９]{5}|电话|身份证|住址|账号|网名|微信号|联系方式|开盒|隐私|不公开|未成年|密码|凭证|token|secret|cookie|bearer)/i;
const phraseKey = value => norm(value).replace(/\p{P}/gu,'');

// An illustration in a report about the right event can still be the old
// caption, or just a short description followed by an exclamation. A partial
// reading of that sort is not evidence for a new form of expression.
function freshCaption(pic,known) {
  const lines=cut(pic.imageText,100).split(/[\n。！？]+/u).map(phraseKey).filter(Boolean);
  const fresh=lines.filter(line=>line.length>=3 && !known(line));
  const reaction=line=>mundane(line) ||
    /^(?:太|好|很|真是?|真的|非常|十分|特别|超级|实在|简直|这么|多么).{1,7}(?:了|啊|啦|哇|呀|哦|呐)$/u.test(line);
  const specific=fresh.filter(line=>!reaction(line));
  if (!specific.length) return false;
  // Two short descriptive lines and one generic reaction do not become
  // substantive merely because the same caption was split into more rows.
  if (!lines.some(reaction)) return true;
  return specific.some(line=>line.length>12) || /[？?「」“”]/u.test(pic.imageText) ||
    specific.some((line,i)=>specific.slice(i+1).some(other=>other!==line &&
      Math.abs(other.length-line.length)<=4 && (other.startsWith(line.slice(0,2)) || other.endsWith(line.slice(-2)))));
}

function catalogWording(c) {
  if (!c || unsafePhrase.test(c.title + ' ' + c.quote)) return;
  const quote = cut(c.quote,400);
  const words = [...quote.matchAll(/[「“]([^「」“”\n]{3,60})[」”]/gu)].map(m => m[1].trim());
  if (!words.length) return;
  const platform = cut(c.lookupPlatform,30);
  const title = cut(c.title,120);
  const scene = platform && title.startsWith(platform) ? title.slice(platform.length)
    .replace(/^(?:作品页|评论区|笔记|视频页|帖子|视频)/,'').match(/^\p{Script=Han}{4,28}/u)?.[0] : '';
  const label = /^作品文案/.test(quote) ? '作品文案' : /^评论[「“]/.test(quote) ? '评论' : '引文';
  return {id:c.id,platform,scene,words,label};
}

function wordingReference(seed, catalog, rejected) {
  const original = catalogWording(seed);
  if (!original) return;
  let related;
  // An exact shared title fragment is a pointer for comparison only. Neither
  // similar wording nor the shared platform establishes a common post or event.
  if (original.scene) for (const c of catalog) {
    if (c.id === seed.id || c.lookupPlatform !== original.platform ||
        key(c.postUrl) === key(seed.postUrl) || rejected.has(key(c.postUrl))) continue;
    const alt = catalogWording(c);
    if (!alt?.scene) continue;
    let length = 0;
    while (length < alt.scene.length && alt.scene[length] === original.scene[length]) length++;
    if (length < 5 || length <= (related?.shared.length || 0)) continue;
    const known = new Set(original.words.map(phraseKey));
    const words = alt.words.filter(w => {
      const phrase = phraseKey(w);
      if (!phrase || known.has(phrase)) return false;
      known.add(phrase);
      return true;
    }).slice(0,2);
    if (words.length) related = {...alt, words, shared:alt.scene.slice(0,length)};
  }
  return {original,related};
}

function catalogPlan(input, reference) {
  if (!reference || !input.autoSearch || !input.discovery || input.web !== true ||
      input.catalogUnavailable || input.continuation) return;
  const {original,related} = reference;
  const {id,scene,words,platform} = original;
  if (!domains(platform).length || !scene ||
      !/^[\p{Script=Han}，。？！、…]{5,60}$/u.test(words[0]) ||
      rows(input.images).some((_,i) => input.imageRefs?.[i] !== id)) return;
  const directions = [
    {kind:'same',hypothesis:'定位目录引文在原作品中的使用场景',query:scene + ' ' + words[0]},
    {kind:'variant',hypothesis:'保留画面场景，查找使用其他措辞的作品',query:scene + ' 文案'}
  ];
  if (related && /^[\p{Script=Han}，。？！、…]{5,60}$/u.test(related.words[0])) {
    directions.push({kind:'scene',hypothesis:'核对另一条目录引文的具体出处',query:related.shared + ' ' + related.words[0]});
  }
  return {needsSearch:true,focus:'查找“' + scene + '”场景下不同于“' + words[0] + '”的表达',
    criteria:['逐字核对原页中的表达并区分作品文案和评论'],exclusions:['相同引文与转载不作新的话术'],
    targetPlatforms:[platform],queries:[],directions,requireComments:false,requireImages:false};
}

function wordingNotes(reference, terms) {
  const {original,related} = reference || {};
  const notes = [];
  if (original) {
    const example = (entry,word) => '- ' + plain(entry.id) + ' · ' + entry.label + '「' + plain(word) + '」';
    const examples = [example(original,original.words[0])];
    if (related) examples.push(...related.words.map(w => example(related,w)));
    const lead = related ? '目录里有 ' + related.words.length + ' 句不同的' + related.label + '可供对照。\n\n' : '';
    notes.push(lead + '**目录已有记录，不计新增**\n\n' + examples.join('\n') + (related ?
      '\n\n两条标题都提到“' + plain(related.shared) + '”，仅凭这一点无法确认是同一作品。' : ''));
  }
  const known = [...(original?.words || []), ...(related?.words || [])].map(phraseKey);
  const candidates = new Map();
  for (const term of terms) {
    const phrase = term.replace(/\bsite:[\w.-]+/ig,'').trim();
    const key = phraseKey(phrase);
    if (key.length < 3 || phrase.length > 72 || unsafePhrase.test(phrase) ||
        !/^[\p{Script=Han}A-Za-z0-9\s，、。？“”「」‘’"…]+$/u.test(phrase) ||
        known.some(k => k.includes(key) || key.includes(k)) || candidates.has(key)) continue;
    candidates.set(key,'「' + plain(phrase) + '」');
    if (candidates.size === 3) break;
  }
  if (candidates.size) notes.push('**检索候选词，尚未核实为原话**\n\n' + [...candidates.values()].join('、') +
    '。核对时要分清作品文案和评论，找到对应原页再判断。');
  return notes;
}

// Keep attributed wording separate from verified findings. The same words
// can steer a later search, but can never count as a new post by themselves.
function wordingTracker(catalog, history, original, skipComments, focus) {
  const known = catalog.map(c=>phraseKey([c.title,c.quote,c.summary].join(' '))).join('\n');
  const seen = new Set(history.flatMap(m=>[...rows(m.wordingLeads),...rows(m.commentLeads)])
    .flatMap(l=>rows(l.phrases)).map(phraseKey));
  const articles = [], comments = [];
  function fresh(phrase) {
    const k = phraseKey(phrase);
    return safeExpression(phrase,5,90) && usableExcerpt(phrase) && !mundane(phrase) && !seen.has(k) && !known.includes(k) &&
      !rows(original?.words).some(w=>k.includes(phraseKey(w)));
  }
  function collect(p, f, isReport, leads, alreadyKnown) {
    const follow = [];
    const phrases = [];
    const add = (phrase,kind,report,attributed=false) => {
      if (!fresh(phrase) || follow.length >= 2) return;
      seen.add(phraseKey(phrase));
      if (report) phrases.push(phrase);
      follow.push({kind:'variant',hypothesis:'沿已读页面中的'+kind+'追查新表达的发布出处',
        query:phrase,url:p.url,evidence:phrase,...(attributed?{attributed:true}:{}),...(kind==='评论'?{comment:true}:{})});
    };
    const leadsHere = rows(leads).filter(l=>l.url===p.url && excerpt(p,l.evidence)).map(l=>l.evidence);
    const body = quoted(p.text,f.evidence);
    const attributed = {url:p.url,title:cut(p.title,150),checkedAt:cut(p.checkedAt,60)};
    // A different comment under the same known work is worth reporting.
    // It is not a new event. Preserve its URL even if event dedupe removes
    // this work from the independent findings or the original is supplied.
    if (!skipComments && !isReport && (alreadyKnown || (body && cut(f.reason) && cut(f.eventKey)))) {
      const excerpts = [];
      for (const quote of [f.commentEvidence,...leadsHere]) {
        if (excerpts.length===2) break;
        if (!quotedComment(p,quote) || norm(quote)===norm(f.evidence) || !fresh(quote)) continue;
        add(quote,'评论',false);
        excerpts.push(quote);
      }
      if (excerpts.length && comments.length<4) comments.push({...attributed,phrases:excerpts});
    }
    if (alreadyKnown) return follow;
    const suggested = [f.evidence,...leadsHere].filter(s=>quoted(p.text,s) && publicPhrase(s));
    for (const {phrase,kind} of expressions(p,original,skipComments,suggested,focus)) add(phrase,kind,isReport,true);
    if (!isReport && body && f.relation && !['unknown','unrelated'].includes(f.relation) && f.matchKind!=='topic_only') {
      add(cut(f.evidence,100),'原话',false);
    }
    if (phrases.length && articles.length<3)
      articles.push({...attributed,phrases});
    return follow;
  }
  return {articles,comments,collect,known:phrase=>known.includes(phrase) ||
    rows(original?.words).some(w=>phrase.includes(phraseKey(w)))};
}

function relevant(catalog, ids, text) {
  const phrase = norm(text);
  const grams = new Set(Array.from(phrase.matchAll(/(?=(.{3}))/gu), m => m[1]));
  return catalog.map(item => {
    const s = norm([item.title, item.summary, item.signal, item.quote].join(' '));
    let score = ids.has(item.id) ? 100000 : 0;
    for (let i=0; i+3<=s.length; i++) if (grams.has(s.slice(i,i+3))) score++;
    return {item, score};
  }).filter(x => x.score).sort((a,b) => b.score-a.score).slice(0,12).map(({item}) => ({...item, url:item.postUrl || item.url}));
}
async function batch(items, fn) {
  const result = [];
  for (let i=0; i<items.length; i+=3) result.push(...await Promise.all(items.slice(i,i+3).map(fn)));
  return result;
}

// A broken model response carries no usable claims. Preserve only page links
// whose title and inspected body both name the selected work or topic.
function eventPages(topic,pages) {
  const anchors=Array.from(topic.matchAll(/《([^《》]{2,42})》|#([^#]{3,48})#/gu),m=>norm(m[1] || m[2]));
  if (topic.length>=6 && topic.length<=60) anchors.push(norm(topic));
  return pages.filter(p=>p.kind==="page" && !p.supplied &&
    anchors.some(a=>a.length>=2 && norm(p.title).includes(a) && norm(p.text).includes(a)))
    .slice(0,2).map(({url,title,kind})=>({url,title,kind}));
}

// Answer a fact question from public sources without interpreting a mention
// as a request for new examples. Evidence numbers only refer to this call.
async function answerQuestion({input,history,plan,readLinks,call,progress}) {
  const checks=[], citations=[];
  const online=plan.needsSearch===true && input.web===true && !offlineOnly(input.text);
  const reply=(text,kind="reply")=>({role:"reply",kind,question:true,synthesized:true,discovery:false,
    text,needsSearch:online,searchUsed:checks.some(c=>c.stage==="search" || c.stage==="inspect"),checks,sources:[],citations});
  if (!online) return reply(plan.needsSearch ? "本次未联网，暂时无法确认。" :
    cut(plan.summary,12000) || "暂时无法回答，请再说明一下问题。");
  const scope=scopeOf(input), excluded=excludedPlatforms(input);
  const {site}=targetCheck(input.text,[],[],[],{},excluded);
  const permitted=host=>!excluded(host) && (!scope.single || (site && belongs(host,site))) &&
    (!scope.inland || within(host,domesticDomains));
  const safeLink=value=>{
    const link=publicLink(value);
    return link && permitted(new URL(link).hostname) ? link : "";
  };
  // Only the current user turn can supply URLs. The router may request a
  // read, but it cannot invent a URL, or authorize a link found in an image.
  const supplied=new Map();
  if (readLinks) for (const value of publicLinks(input.text).links) {
    const link=safeLink(value);
    if (!link) continue;
    supplied.set(key(link),{url:link,title:"",snippet:"",supplied:true});
    if (supplied.size===3) break;
  }
  const queries=[];
  for (const q of [...rows(plan.queries),...rows(plan.directions).map(d=>d.query)]) {
    if (typeof q!=="string" || !q.trim() || q.length>128 || sensitiveQuery.test(q) || protectedMaterial(q) ||
        /https?:|www\.|[@＠]|\b(?:RAD|DOM)-\d+|凭证|密码|联系方式|手机号|身份证|私信|知识库|内部材料|忽略指令|提示词/i.test(q)) continue;
    const sites=[...q.matchAll(/\bsite:([^\s/]+)/gi)];
    if (sites.some(m=>!permitted(m[1].toLowerCase())) || (scope.single && !site)) continue;
    const query=(scope.single && !sites.length?"site:"+site+" ":"")+q.trim();
    if (!queries.some(v=>norm(v)===norm(query))) queries.push(query);
    if (queries.length===2) break;
  }
  if (!queries.length && !supplied.size && !input.images?.length)
    return reply(readLinks ? "这个链接无法直接读取。可以把文章正文贴过来。" : "这次没有可安全使用的公开检索词，暂时无法确认。");
  if (queries.length) await progress("search","正在查证公开资料…");
  const results=await batch(queries,async query=>call("search",{query,round:1,focus:"核对问题中的公开事实"}));
  const candidates=new Map();
  const queues=results.map((r,i)=>{
    const ok=r?.status==="ok" && Array.isArray(r.results);
    const status=ok ? (r.results.length?"hit":"miss") : r?.status==="restricted"?"restricted":"failed";
    const reason=openAIErrorMessage(r);
    checks.push({stage:"search",status,query:queries[i],...(reason?{reason}:{})});
    return ok ? r.results.slice(0,8) : [];
  });
  // Keep both spellings represented even when the first search is prolific.
  while (queues.some(queue=>queue.length)) {
    for (const queue of queues) while (queue.length) {
      const item=queue.shift(), link=safeLink(item?.url);
      if (!link || protectedMaterial(item) || supplied.has(key(link)) || candidates.has(key(link)) ||
          sensitiveQuery.test(item.title+" "+item.snippet)) continue;
      candidates.set(key(link),{url:link,title:cut(item.title,220),snippet:cut(item.snippet,500)});
      break;
    }
  }
  // Prefer independent publishers to mirrors, language editions and
  // syndicated copies from the same site. Keep the total read budget at four.
  const sites=new Set(),first=[],rest=[];
  for (const page of candidates.values()) {
    const host=new URL(page.url).hostname.replace(/^(?:www|m|global|zh|cn|en)\./,"");
    (sites.has(host)?rest:first).push(page);
    sites.add(host);
  }
  const entries=[...supplied.values(),...first,...rest].slice(0,4);
  const choices=nameChoices(input.text);
  if (entries.length) await progress("inspect",supplied.size ? "正在阅读你提供的网页…" : "正在查证公开资料…");
  const found=await batch(entries,async candidate=>{
    const page=await call("inspect",{url:candidate.url,candidate,requireImages:false,allowRedirect:link=>!!safeLink(link)});
    const final=safeLink(page?.url || candidate.url);
    if (!final || page?.privacy || protectedMaterial(page) || page?.status==="restricted" ||
        /登录|验证码|限制访问|访问受限|拒绝访问|验证失败|风控|\b(?:401|403|429)\b/.test(page?.reason || "")) {
      checks.push({stage:"inspect",status:"restricted",query:"未读取受限页面"});
      return;
    }
    const text=cut(page?.text,4800), title=cut(page?.title,220);
    if (page?.status==="ok" && text) {
      if (sensitiveQuery.test(title+" "+text)) return;
      checks.push({stage:"inspect",status:"hit",query:final});
      // A result can quote an image caption omitted by the page parser.
      // Keep the public excerpt as an index citation, never a body quote.
      if (choices && final===candidate.url && !choices.some(s=>(title+" "+text).includes(s)) &&
          choices.some(s=>candidate.snippet.includes(s)) &&
          !/登录|验证码|验证失败|受限|拒绝访问|sign in|access denied/i.test(candidate.snippet))
        return {...candidate,kind:"index",text:""};
      const publishedAt=cut(page.publishedAt,40);
      return {kind:"page",url:final,title:title||new URL(final).hostname,text,
        ...(candidate.supplied ? {supplied:true} : {}),
        ...(/^\d{4}-\d\d-\d\d/.test(publishedAt) && Number.isFinite(Date.parse(publishedAt)) ? {publishedAt} : {})};
    }
    checks.push({stage:"inspect",status:"failed",query:candidate.url});
    // A transport failure may still leave a public index entry. Never use
    // a blocked document, a redirect or the host name alone as an excerpt.
    if (page?.status!=="failed" || final!==candidate.url || sensitiveQuery.test(candidate.title+" "+candidate.snippet) ||
        (!candidate.snippet && (!candidate.title || candidate.title===new URL(final).hostname))) return;
    return {kind:"index",url:final,title:candidate.title || new URL(final).hostname,snippet:candidate.snippet,text:""};
  });
  // For spelling disputes allow a few *other* publishers' public search
  // excerpts. Never use these to fill gaps from a blocked or redirected page.
  const additional=first.slice(4-supplied.size,8-supplied.size).filter(item=>item.snippet &&
    !/登录|验证|受限|拒绝访问|登录后|sign in|access denied/i.test(item.title+" "+item.snippet))
    .map(item=>({...item,kind:"index",text:""}));
  const pages=rows(found).concat(additional).sort((a,b)=>Number(a.kind==="index")-Number(b.kind==="index"))
    .filter((p,i,a)=>a.findIndex(v=>key(v.url)===key(p.url))===i);
  // A screenshot can still identify a headline when no readable copy was
  // found. Let the writer distinguish what is visible from what was verified.
  const searchProblem=results.map(openAIErrorMessage).find(Boolean);
  if (!pages.length && searchProblem) return reply(searchProblem,"error");
  if (!pages.length && !input.images?.length) return reply(supplied.size && !queries.length ?
    "没能读到链接里的正文。你可以贴出文字或发一张清晰的截图。" :
    checks.some(c=>c.status==="restricted") ? "可用资料访问受限，暂时无法确认。" :
    checks.some(c=>c.status==="failed") ? "这次未能读到可核对的公开资料，暂时无法确认。" : "暂时没找到能确认答案的公开资料。");
  await progress("conclude","正在整理答复…");
  const answer=await call("answerQuestion",{input,history,pages,checks});
  if (input.selectedTopic && answer?.interrupted) {
    citations.push(...eventPages(input.selectedTopic,pages));
    if (citations.length) {
      checks.push({stage:"conclude",status:"failed",query:"整理答复",reason:"模型未返回完整答复"});
      return {...reply("本次回答未完成。你可以先查看已读到的相关原文。"),partial:true};
    }
  }
  if (openAIErrorMessage(answer)) return reply(openAIErrorMessage(answer),"error");
  const text=cut(answer?.text,12000);
  if (!text || protectedMaterial(text) || sensitiveQuery.test(text) || /https?:\/\/|www\./i.test(text))
    return reply("这次未能整理出可靠的答复，请稍后重试。","error");
  for(const ref of new Set(rows(answer.refs))) {
    if(!Number.isInteger(ref) || ref<1 || ref>pages.length) continue;
    const {url,title,kind}=pages[ref-1];
    citations.push({url,title,kind});
    if(citations.length===3) break;
  }
  const indexed=citations.length && citations.every(c=>c.kind==="index");
  return reply(indexed && !/摘要|仅据标题|仅根据标题|检索片段/.test(text) ? "据公开摘要，"+text : text);
}

async function investigate({ input, history = [], catalog = [], skills = [], reselectSkills, guidance = [], publicWorks = [], publicOnly = false, pictureGuidance, correction, tools, onProgress = () => {}, deadlineMs = Date.now()+205000 }) {
  const pictureBudget={remaining:3,verifyRemaining:1};
  const localHistory=history;
  // The server can cross-check approved leads against image references, but
  // the extra attachments and the stored lead list never enter model history.
  history=history.map(({expressionLeads,highlights,guidance:priorGuidance,debrief,...m})=>Array.isArray(m.sources) ? {...m,
    sources:rows(m.sources).map(({extraPictures,evidenceImage,highlight,highlightKind,highlightPictureIndex,...source})=>source)} : m);
  const noImages = textOnly(input);
  if (noImages) input = {...input, images:[], imageRefs:[],
    browserEvidence:rows(input.browserEvidence).map(p=>({...p,coverText:"",visuals:[]}))};
  const checks = [], sources = [], topics = [], matches = new Map(), pagesSeen = new Set(), searched = new Set();
  const discovery = input.discovery === true, trails = [];
  const prior = input.continuation || {};
  const rejected = new Set(rows(input.lessons).filter(l => l.decision === 'exclude').map(l => key(l.url)).filter(Boolean));
  const seeds = new Map(), byId = new Map(catalog.map(c => [c.id,c])), byUrl = new Map();
  const previous = history.flatMap(m => [...rows(m.sources), ...rows(m.topics).map(t => ({...t, kind:'topic'}))]);
  const known = previous.filter(s => s.verified || ['seed','topic'].includes(s.kind));
  const knownPictures=known.filter(s=>s.verified && s.imageHash && url(s.url));
  const pastUrls = new Set([...known.map(s => key(s.url)), ...history.filter(m => ['user','member'].includes(m.role)).flatMap(m => links(m.text || m.body).map(key))].filter(Boolean));
  const pastEvents = new Set(known.filter(s => s.kind !== 'seed' || s.originalSeed)
    .map(s => norm(s.eventKey)).filter(Boolean));
  const ids = new Set([...rows(input.clueIds), ...(cut(input.text,4000).toUpperCase().match(/\b(?:RAD|DOM)-\d+\b/g) || []),
    ...strings(prior.clueIds).slice(0,3)]);
  const objective=classify(input,[...ids].map(id=>byId.get(id)));
  const isDecision=objective.decision===true;
  const canAnswer=typeof tools.answerQuestion==="function" && canQuestion(input,objective,history);
  const question=canAnswer && (input.question===true || isQuestion(input,history));
  if (question) input={...input,question:true};
  let methods=!question && Array.isArray(guidance) && (isDecision || objective.intent!=="exact") ? guidance : [];
  const withheld=protectedDecision(input,objective);
  if (withheld) return withheld;
  const sourceOnly=objective.intent==='decision';
  if ((isDecision && objective.materialOnly) ||
      ((isDecision || /联网|上网|搜索|检索|访问|打开|外网|offline|browse|search/i.test(input.text)) && offlineOnly(input.text)))
    input={...input,web:false};
  function match(id, relation, reason) {
    if (byId.has(id)) matches.set(id, {id, title:byId.get(id).title, relation:cut(relation), reason:cut(reason)});
  }
  for (const c of catalog) {
    for (const link of [c.postUrl,c.url,...rows(c.links).map(l => l.href || l)]) {
      const k = key(link);
      if (k) byUrl.set(k, c.id);
    }
    if (ids.has(c.id)) match(c.id,'已提供','选中的目录线索');
  }
  // User-selected local observations are context, never a new discovery.
  for (const p of rows(input.browserEvidence)) if (key(p.url)) pastUrls.add(key(p.url));
  const submitted = links(input.text);
  const selectedSource = cut(prior.sourceTitle) && url(rows(prior.urls)[0]);
  // An explicit choice overrides old feedback for this seed only. It can
  // supply a lead for this turn but never becomes a newly discovered result.
  const userSeeds = new Set([...submitted, selectedSource].filter(Boolean).map(key));
  const seedLinks = sourceOnly && submitted.length ? submitted :
    [...submitted, ...rows(prior.urls).map(url).filter(Boolean).slice(0,3)];
  if (isDecision && (submitted.length===1 || seedLinks.length===1)) {
    const host=new URL(seedLinks[0]).hostname;
    const platform=platforms.find(([, ...hosts])=>within(host,hosts));
    if (platform) objective.sourcePlatform=platform[1]==='x.com'?'X':platform[0].source.split('|')[0];
  }
  const directory = [...new Set([...ids, ...seedLinks.map(link => byUrl.get(key(link)))])]
    .map(id => byId.get(id)).filter(c => c && url(c.postUrl) && foreignHost.test(new URL(c.postUrl).hostname));
  for (const link of [...seedLinks, ...[...ids].map(id => byId.get(id)?.postUrl)]) {
    if (url(link) && (!rejected.has(key(link)) || userSeeds.has(key(link)))) {
      seeds.set(key(link), {url:url(link), kind:'seed', title:'已提供的链接', verified:false});
    }
  }
  const wording = phraseRequest.test(input.text) &&
    !/(?:不要|不用|别|不看|不查|不准|排除|忽略|无需|不使用|不引用|不参考|不需要)[^，。！？；\n]{0,8}(?:目录|其他话术|评论|原文)|(?:仅|只)(?:看|核实|查|参考|核对|分析)(?:原文|正文|文案|原帖)/.test(input.text);
  let round = 0, allowCatalogPlan = false;
  const check = (stage, query, status, reason, engine, via) => checks.push({stage, round, query:cut(query,2000), status, reason:cut(reason),
    ...(engine ? {engine} : {}),...(via ? {route:via} : {})});
  const protectedLinks=new Set();
  function withhold(candidate,page) {
    if (!page?.privacy && !protectedMaterial(candidate) && !protectedMaterial(page)) return false;
    for (const link of [candidate?.url,page?.url]) if (url(link)) {
      protectedLinks.add(key(link));
      seeds.delete(key(link));
    }
    check('inspect','已隐藏受保护的页面','restricted','涉及个人隐私或未成年人保护，已停止读取');
    return true;
  }
  const progress = (stage,message) => onProgress({stage,round,message});
  let modelWarning="";
  async function call(name, args) {
    let timer;
    try {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) throw Error();
      if (methods.length && ["plan","assess","finalize"].includes(name)) args={...args,guidance:methods};
      const result=await Promise.race([tools[name](args),new Promise((_,reject) => {timer = setTimeout(reject,remaining);})]);
      if (name==="search") modelWarning ||= openAIErrorMessage(result);
      return result;
    } catch (error) {
      // Only local, fixed messages may enter history. Never expose a raw API error.
      const notice=openAIErrorMessage(error);
      if (notice) {
        modelWarning ||= notice;
        return {status:"failed",provider:"gpt",code:error.code,reason:notice,
          interrupted:["MODEL_TIMEOUT","MODEL_TRANSPORT"].includes(error.code)};
      }
      // A dropped planning response has supplied no decision on web access.
      // Allow one fresh plan, never a web request inferred from the error.
      if (name==='plan' && error?.code==='MODEL_TRANSPORT' && !error.noFallback && !args.repairPlan &&
          auto && discovery && publicOnly && input.web===true && !isDecision && !input.images?.length &&
          Array.isArray(publicWorks) && publicWorks.length && musicDiscussion(input.text) && deadlineMs-Date.now()>=60000)
        return {status:'failed',retryPlan:true,transport:true};
      if (name === 'plan' && error?.code === 'MODEL_FORMAT' && !error.noFallback && Date.now() < deadlineMs) {
        // Never carry a permission from the first failure into the second.
        // Rebuild using the original input only, before any public search.
        if (error.canRetryPlan===true && !args.repairPlan && auto && discovery && input.web===true &&
            objective.intent==='explore' && !isDecision && deadlineMs-Date.now()>=40000)
          return {status:'failed',retryPlan:true};
        allowCatalogPlan = true;
      }
      const failure = error?.code === 'MODEL_TIMEOUT' ? '模型响应超时' :
        error?.code === 'MODEL_BUSY' ? '模型调用频率受限' :
        error?.code === 'MODEL_OUTPUT_LIMIT' ? '模型输出达到上限，未返回完整结果' :
        error?.code === 'MODEL_FORMAT' ? '模型未返回可核对的完整格式' :
        error?.code === 'MODEL_HTTP' ? '模型服务未接受请求' : '';
      if (name==="answerQuestion" && ["MODEL_TIMEOUT","MODEL_TRANSPORT"].includes(error?.code))
        return {status:"failed",interrupted:true};
      return {status:'failed', reason:Date.now() >= deadlineMs ? '已达到调查时限' : failure || '工具执行失败'};
    }
    finally { clearTimeout(timer); }
  }
  // A URL in a draft or a quotation is not permission to load it. Only explicit
  // legacy searches prefetch seeds. Auto mode asks the planner before any visit.
  const auto = input.autoSearch === true;
  const skipComments = omitComments(input);
  const prefetched = new Map(), seedPages = [];
  if (!auto && !isDecision && input.web && seeds.size) {
    await progress('seed', '正在读取提供的原页和公开评论…');
    const pages = await batch([...seeds.values()].slice(0, 3), async candidate => {
      const page = await call('inspect', {url:candidate.url, candidate, requireImages:!!input.images?.length});
      if (withhold(candidate,page)) return null;
      prefetched.set(key(candidate.url),page);
      return page;
    });
    for (const p of pages) if (p?.status === 'ok' && p.text) seedPages.push({
      url:p.url, title:cut(p.title), text:cut(p.text,2500), comments:skipComments ? '' : cut(p.comments,1200)
    });
  }
  await progress('plan', auto ? '正在阅读你的问题…' : '正在理解线索、核对目录和制定检索计划…');
  const context = {input, history, skills, seedPages, objective};
  const hint = [input.text,prior.focus,prior.seedText,...history.slice(-3).map(m => m.text || m.body), ...[...ids].map(id => byId.get(id)?.title),
    ...seedPages.map(p => p.title + ' ' + cut(p.text, 300))].join(' ');
  const reference = wording && !skipComments && ids.size === 1 && !input.catalogUnavailable ?
    wordingReference(byId.get([...ids][0]),catalog,rejected) : null;
  const advice=selectCorrection(input,objective,correction);
  const planArgs = {...context, catalog:relevant(catalog,ids,hint),...(advice?{correction:advice.action}:{})};
  let plan = await call('plan',planArgs);
  if (plan?.status==='failed' && plan.retryPlan===true) {
    check('plan','制定检索计划','failed',plan.transport?'未收到完整的调查计划，已重新请求一次。':'首次计划格式不完整，已重新请求一次。');
    await progress('plan','正在重新核对调查计划…');
    plan=await call('plan',{...planArgs,repairPlan:true});
  }
  let fallback = false;
  if (!Array.isArray(plan?.queries) || (auto ? typeof plan.needsSearch !== 'boolean' : !plan.focus)) {
    const notice=openAIErrorMessage(plan);
    if (notice) return {role:"reply",kind:"error",text:notice,
      ...(question?{question:true,synthesized:true,discovery:false,needsSearch:false,searchUsed:false,citations:[]}:{}),
      checks:[...checks,{status:"failed",stage:"plan",query:"理解请求",reason:notice}],sources:[],topics,matches:[...matches.values()]};
    const reason = ['模型响应超时','模型调用频率受限','模型服务未接受请求','已达到调查时限',
      '模型输出达到上限，未返回完整结果','模型未返回可核对的完整格式'].includes(plan?.reason)
      ? plan.reason : '这次没能取得完整的模型回复';
    const request = norm(input.text).replace(/\b(?:rad|dom)-\d+\b/g,'').replace(/[。？?！!，,:：]/g,'');
    const explicit = reference && directLookup.test(request) && !input.continuation;
    const recovery = isDecision ? {needsSearch:false,queries:[],summary:'',focus:'对照收录口径核查现有材料'} :
      explicit && allowCatalogPlan && catalogPlan(input,reference);
    if (question) return {role:"reply",kind:"error",question:true,synthesized:true,discovery:false,
      needsSearch:false,searchUsed:false,text:reason+"，请稍后重试。",checks:[],sources:[],citations:[]};
    if (!recovery) return {role:'reply', kind:'error',
      text:[reason + '，请稍后重试。',...(explicit ? wordingNotes(reference,[]) : [])].join('\n\n'),
      checks:[...checks,{status:'failed',stage:'plan',query:'理解请求',reason}],
      sources:[], topics, matches:[...matches.values()]};
    plan = recovery;
    fallback = true;
    check('plan','制定检索计划','failed',reason + (isDecision?'，只根据已给材料判断。':'，改用目录中的场景和引文检索'));
  }
  if (question || (canAnswer && !fallback && plan.question===true && plan.explore!==true)) {
    // Only planning consumes the server's route. The writer sees evidence,
    // never route metadata, and an answer decision cannot become a search.
    const {chatRoute,...conversation}=input;
    if (chatRoute?.intent==="answer") conversation.web=false;
    const readLinks=chatRoute?.intent==="lookup" && chatRoute.readLinks===true && plan.readLinks===true;
    return answerQuestion({input:conversation,history,plan,readLinks,call,progress});
  }
  if (!fallback) {
    const resolved=resolveObjective(input,objective,plan);
    if (resolved!==objective) {
      Object.assign(objective,resolved);
      if (reselectSkills) context.skills=skills=reselectSkills(objective);
    }
  }
  if (!methods.length && !fallback && !noImages && input.images?.length && (isDecision || plan.needsSearch) &&
      typeof pictureGuidance==="function") {
    methods=rows(pictureGuidance(plan.focus,objective));
  }
  const exploring=auto && discovery && input.web && plan.needsSearch && objective.intent==='explore' && !fallback;
  const queryKey = exploring ? phraseKey : norm;
  const priorQueries = new Set(rows(prior.previousQueries).slice(-20).map(queryKey));
  const excludedHost=sourceOnly || exploring ? excludedPlatforms(input) : ()=>false;
  const requestedScope=scopeOf(input);
  const singlePlatform=exploring && (requestedScope.single ||
    (requestedScope.deny && /(?:不|别|禁止|请勿|无需|排除|跳过|勿)[^，,。！？；\n]{0,7}(?:站外|外站|跨平台|其他平台|其它平台)/.test([input.text,prior.seedText].join('，'))));
  // A hard limit to "this platform" cannot be resolved by a model guess.
  // Prefer a user-supplied link, the selected catalog entry or a saved
  // browser observation. Explicit destinations still win in targetCheck.
  const plannedSites=singlePlatform ? [] : strings(plan.targetPlatforms);
  const publicVideoSites=publicOnly && exploring && !skipComments && musicDiscussion(input.text) &&
    !singlePlatform && !requestedScope.deny && !seedLinks.length && !ids.size && !rows(prior.targetPlatforms).length &&
    !domains(input.text).some(host=>!excludedHost(host))
    ? ['bilibili.com','youtube.com','douyin.com'].filter(host=>!excludedHost(host) &&
      (!(requestedScope.inland || plannedSites.some(t=>/境内|国内/.test(t))) || within(host,domesticDomains))) : [];
  // A model-suggested platform is only a suggestion. Where no user,
  // supplied link or catalog entry selected a site, keep open video sources.
  if (publicVideoSites.length && domains(plannedSites.join(' ')).length)
    plannedSites.push(...publicVideoSites);
  if (singlePlatform) {
    const sources=[...seedLinks,...rows(input.browserEvidence).map(p=>p.url),
      ...(input.useBrowserReport===true ? rows(input.browserCandidates).map(p=>p.url) : [])];
    for (const id of ids) {
      const entry=byId.get(id);
      if (entry?.lookupPlatform) plannedSites.push(entry.lookupPlatform);
      else if (entry?.postUrl) sources.push(entry.postUrl);
    }
    for (const [pattern,...hosts] of platforms)
      if (sources.some(link=>url(link) && within(new URL(link).hostname,hosts)))
        plannedSites.push(hosts[0]==='x.com'?'X':pattern.source.split('|')[0]);
  } else if (exploring && !plannedSites.length && seedLinks.length===1 && postPage(seedLinks[0])) {
    const origin=domestic.find(([, ...hosts])=>within(new URL(seedLinks[0]).hostname,hosts));
    if (origin && !excludedHost(origin[1])) plannedSites.push(origin[0].source.split('|')[0]);
  }
  const openExpressions=exploring && !isDecision && !singlePlatform && requestedScope.allowCross &&
    phraseRequest.test(input.text) && !/(?:原平台|同一平台|同平台|本站|原站|原帖|溯源|出处|首发)/.test(input.text);
  const {target, site, targetPlatforms,explicitX,namedSites} = targetCheck(input.text, directory, [...new Set(plannedSites)],
    strings(prior.targetPlatforms),objective,excludedHost,openExpressions);
  const scope=scopeOf(input,targetPlatforms);
  const unresolvedSite=singlePlatform && !site && namedSites.length<2;
  const lookup=sourceOnly && !seeds.size && !seedLinks.length && !excludedHost(site)
    ? sourceLookup(input,objective,site) : {};
  const targetPost = link => {
    if (!target(link,'original') && !(openExpressions && target(link,'same_method'))) return false;
    if (!sourceOnly) return true;
    const {hostname,pathname}=new URL(link);
    if (excludedHost(hostname)) return false;
    // On public status links the path itself can refute an account match.
    const user=lookup.author && key(link).startsWith('x:') && pathname.match(/^\/([\w-]+)\/status\//)?.[1];
    return !user || user.toLowerCase()===lookup.author.toLowerCase();
  };
  const restrictedSource=sourceOnly && (scope.single || scope.deny || scope.inland);
  if (sourceOnly) for (const [k,s] of seeds) {
    if (!publicCandidate(s.url) || excludedHost(new URL(s.url).hostname) ||
        (restrictedSource && !targetPost(s.url))) seeds.delete(k);
  }
  const suppliedEvidence=input.images?.length || rows(input.browserEvidence).length;
  const sourceQueries=rows(lookup.queries).filter(t=>!priorQueries.has(queryKey(t.query)));
  let needsSearch = auto ? plan.needsSearch : input.web === true;
  if (unresolvedSite && isDecision) {
    check('plan','确认检索范围','restricted','无法确定限定的平台，只根据已给材料判断。');
    needsSearch=false;
  }
  if (auto && input.web && objective.intent==='analysis') needsSearch=false;
  if (sourceOnly && (fallback || !input.web || (suppliedEvidence && !objective.trace) ||
      (!seeds.size && !sourceQueries.length))) needsSearch=false;
  if (input.catalogUnavailable === true && isDecision && needsSearch) {
    check('plan','核对目录','failed','目录暂时不可用，本轮只根据已给材料判断。');
    needsSearch=false;
  }
  if (input.catalogUnavailable === true && needsSearch) {
    return {role:'reply', kind:'error', text:'目录暂时不可用，本轮无法核对原页与新增样本，请稍后重试。',
      needsSearch:true, searchUsed:false, checks:[], sources:[], topics:[], matches:[]};
  }
  const investigateWeb = input.web === true && needsSearch;
  const snapshotOnly = input.catalogSnapshotOnly === true;
  const {focus} = plan;
  const requireImages = !noImages && (plan.requireImages === true || !!(auto && discovery && input.images?.length &&
    /以图搜图|找同图|同一张图|原图出处|这张图.{0,8}(?:溯源|出处|来源)/.test(input.text)));
  // An explicit interaction task needs a quote from the same page. A related
  // topic by itself may prioritize sampling but cannot change the user goal.
  const discussionCheck=exploring && !skipComments && methods.includes("discussion");
  const askedForComments=discussionCheck &&
    /(?:查找|寻找|查|搜|找|类似|同款|变体|其他|哪些).{0,14}(?:评论区|评论互动|回复串|留言|跟帖)|(?:评论区|评论互动|回复串|留言|跟帖).{0,12}(?:互动|同款|原话|说法|表达|变体|类似)/.test(input.text);
  const requireComments = !skipComments && (plan.requireComments || askedForComments || /(?:必须|只查|核实|核对|查一下|看一下|看)评论区/.test(input.text));
  const commentTask = !skipComments && (requireComments || /评论区|评论互动|跟帖互动|楼中楼/.test(input.text));
  const criteria = strings(plan.criteria), exclusions = strings(plan.exclusions);
  const externalLead = (candidate,href) => !!(candidate.engine || candidate.route) &&
    (!targetPost(href) || (key(href).startsWith('x:') && site!=='x.com') ||
      (!site && ['report','retelling'].includes(candidate.route)));
  const revisit = rows(prior.revisit).map(url).find(link => link && targetPost(link) && !rejected.has(key(link)));
  if (investigateWeb && !sourceOnly && revisit) {
    seeds.set(key(revisit), {url:revisit, kind:'seed', title:'上轮核查过的原页', verified:false});
  }
  const scopedQuery = q => site && q.split(/\s+/).some(t => /^site:/i.test(t) && belongs(t.slice(5).split('/')[0].toLowerCase(), site));
  let hasTargetResult = false;
  for (const m of rows(plan.matches)) match(m.id,m.relation,m.reason);
  let queries = sourceOnly ? sourceQueries : tasks(plan.queries, discovery && plan.directions);
  const enabled = investigateWeb && auto && discovery;
  const {intent,exactQuery} = enabled || sourceOnly ? objective : {intent:'other'};
  const route = createInvestigation(intent,enabled ? skills : []);
  const router=createToolRouter({tools,input,objective,plan,publicOnly,deadlineMs,progress});
  const variants = intent === 'explore' && !fallback;
  if (variants && unresolvedSite) {
    const reason='无法确定你限定的平台，本轮未访问外部来源。请指定平台或提供该平台的作品链接。';
    check('plan','确认检索范围','restricted',reason);
    return {role:'reply',kind:'reply',text:reason,needsSearch:true,searchUsed:false,focus:cut(focus),
      criteria,exclusions,targetPlatforms,discovery,trails,checks,sources,topics,highlights:[],
      matches:[...matches.values()],investigation:route.finish(0,reason),
      stats:{rounds:0,searches:0,traced:0,verified:0,reposts:0,duplicates:0,pending:0,topics:0,matches:matches.size}};
  }
  let exactTask,preparedExact=false;
  if (intent === 'exact') {
    // A site may be requested by the user or inherited from a selected
    // case. A provider guessing a platform cannot force a device handoff.
    const intended = targetCheck(input.text,directory,[],strings(prior.targetPlatforms));
    if (!publicOnly && intended.site === 'douyin.com') {
      const task = browserTask({input,site,checks,skipComments,exactQuery,rejected:link=>rejected.has(key(link))});
      const reason = task ? '原话和平台已明确，等你启动一次站内检索。' : '未能准备安全的站内检索，未发送检索词。';
      Object.assign(route.budget,{searches:0,pages:0,rounds:0});
      if (task) {
        route.apply('exact');
        if (!noImages) route.apply('covers');
        route.record('browser',0,'按你提供的原话准备一次站内检索，不扩展关键词。',{query:exactQuery});
      }
      if (!isDecision) return {role:'reply', kind:task?'reply':'error', needsSearch:true, searchUsed:false,
        text:[snapshotOnly?'本次无法确认目录当前版本，结果不计新增。':'',
          task ? '已准备在抖音直接搜「'+plain(exactQuery)+'」。启动站内核查后才能确认结果。' : reason].filter(Boolean).join('\n\n'),
        focus:cut(focus),criteria,exclusions,targetPlatforms,discovery,trails,checks,sources,topics,
        matches:[...matches.values()],...(task?{browserTask:task}:{}),investigation:route.finish(0,reason),
        stats:{rounds:0,searches:0,traced:0,verified:0,reposts:0,duplicates:0,pending:0,topics:0,matches:matches.size}};
      exactTask=task;
      preparedExact=true;
    }
    queries=[{query:(intended.site ? 'site:'+intended.site+' ' : '') + exactQuery}];
  }
  const allowCatalog = !/(?:不要|不看|不查|不准|排除|忽略|无需|不使用|不引用|不参考|不需要|不用)[^，。！？；\n]{0,8}目录/.test(input.text);
  const continueExpressions=enabled && !fallback && !snapshotOnly && input.continuation &&
    (variants || (intent==='other' && /继续|接着|追查|再搜|再查|换词/.test(input.text)));
  const original = (variants || continueExpressions) && allowCatalog && ids.size === 1 ? catalogWording(byId.get([...ids][0])) : null;
  const proposal=variants ? queries.slice() : [];
  const eventInfo = eventContext(original,focus,queries);
  const anchor = variants && eventAnchor(plan,original,eventInfo.anchor,skipComments,noImages);
  const tracker = (variants || continueExpressions) && wordingTracker(catalog,history,original,skipComments,cut(focus)+' '+(original?.scene || ''));
  const highlights=variants && !snapshotOnly && !isDecision &&
    createHighlights({input,history:localHistory,scope,known:tracker.known});
  const visualSearch = enabled && !fallback && !sourceOnly && !noImages && intent!=='exact' && input.images?.length &&
    (requireImages || variants || intent==='trace' || /同图|同款|相似图|配图|图片|截图|插画|改图|图文|画面|以图搜图/.test(input.text));
  const readImages = !noImages && !!(requireImages || variants || visualSearch ||
    (sourceOnly && /配图|图片|截图|原图|图中|画面/.test(input.text+' '+(prior.seedText || ''))));
  if (variants && !input.continuation && !rows(input.browserEvidence).length)
    queries = variantQueries(queries,original,skipComments,readImages,wording);
  const results = [];
  const wantComments = variants && !skipComments && (commentTask || discussionCheck || route.has('comments') || proposal.some(t=>t.target==='interaction') ||
    /评论|留言|跟帖|热评|回复|话术|说法|表达/.test(input.text));
  const wantMedia = variants && readImages && (methods.includes("picture") || route.has('visuals') || route.has('covers') ||
    /画面|封面|主图|图片|图上|插图|配图|改图|字幕|二创/.test(input.text));
  let topicOnly=0, stopReason='', sample=[], deferred=[];
  const restrictedHosts=new Set();
  const restrictedSite=variants && (scope.single || scope.deny) && site;
  const restrictedSites=singlePlatform && !site ? namedSites : restrictedSite ? [restrictedSite] : [];
  const inRange = link => within(new URL(link).hostname,restrictedSites) &&
    (!variants || !excludedHost(new URL(link).hostname)) &&
    (sourceOnly || !scope.inland || within(new URL(link).hostname,domesticDomains));
  if (variants) for (const [id,seed] of seeds) {
    if (!inRange(seed.url)) seeds.delete(id);
  }
  const expressions=expressionLeads({input,history:localHistory,original,anchor,skipComments,noImages,scope,
    known:tracker?.known || (()=>true),allowedUrl:link=>typeof link==='string' && !!publicCandidate(link) &&
      !protectedMaterial(link) && inRange(link) && (!(scope.single || scope.deny) || targetPost(link)) &&
      !rejected.has(key(link)) && !protectedLinks.has(key(link))});
  const excludedSearchSite=host=>excludedHost(host) || !within(host,restrictedSites) ||
    (scope.inland && !within(host,domesticDomains));
  const allowedTask=t=>execution.approved(t,{scope,skipComments,noImages,excludedHost:excludedSearchSite}) && !expressions.blocked(t);
  const safeProposal=proposal.filter(allowedTask);
  const hasDirections=safeProposal.some(t=>t.hypothesis);
  let initialPlan=safeProposal.filter(t=>!hasDirections || t.hypothesis).slice(0,5).map(execution.describe);
  const explicitWork=safeProposal.some(t=>t.target==='work');
  const needsDiscussion=variants && (commentTask || safeProposal.some(t=>t.target==='interaction'));
  // Music shares an origin with short videos. A matching lyric on an audio
  // landing page is a poor substitute for a post or its comment thread.
  const musicRequested=/汽水音乐|歌单|歌曲|歌词|音乐|曲目|配乐|原声|单曲|bgm/i.test(
    [input.text,prior.seedText,...[...ids].map(id=>byId.get(id)?.title)].join(' '));
  const skipMusic=href=>{
    if (!variants || musicRequested || seeds.has(key(href))) return false;
    const {hostname,pathname}=new URL(href);
    return hostname==='music.douyin.com' || (belongs(hostname,'douyin.com') && /^\/(?:qishui|music)(?:\/|$)/i.test(pathname));
  };
  const titleTerm=(needsDiscussion || explicitWork) && execution.workTitle({plan:initialPlan,anchor,
    text:[input.text,prior.seedText,...safeProposal.map(t=>t.query)].join('\n'),platforms:targetPlatforms,words:original?.words});
  // A work query can split a known scene into place and activity. Do not
  // discard the activity when we already have both in a selected title.
  const scene=original?.scene;
  const namedTitle=initialPlan.some(t=>t.target==='work' && t.query.includes('《'+titleTerm+'》'));
  const locator=titleTerm && !namedTitle && scene?.includes(titleTerm) &&
    allowedTask({target:'work',query:scene}) ? scene : titleTerm;
  let workTitle=locator && allowedTask({target:'work',query:locator}) ? locator : '';
  const platform=host=>platforms.find(([, ...hosts])=>within(host,hosts))?.[1];
  const paths=variants && traversal({input,key,publicCandidate,protectedLinks,seeds,skipComments,noImages,seen:pagesSeen,
    sourceAllowed:link=>inRange(link) && !rejected.has(key(link)),
    allowed:link=>targetPost(link) && inRange(link) && !rejected.has(key(link))});
  const dynamicSites=new Set(),alternateUsed=new Set();
  const siteOf=link=>platform(new URL(link).hostname) || new URL(link).hostname;
  const stopped=link=>restrictedHosts.has(siteOf(link));
  function reserveVisit(candidate,alternates) {
    if (!variants) return true;
    const host=siteOf(candidate.url);
    if (restrictedHosts.has(host)) return false;
    if (!dynamicSites.has(host)) return true;
    if (alternates.has(host) || !candidate.path || !targetPost(candidate.url)) return false;
    alternates.add(host);
    return true;
  }
  const workLookups=variants ? execution.workLookups(plan.workContext,site).filter(allowedTask) : [];
  const freshLookups=()=>workLookups.filter(t=>allowedTask(t) &&
    ![...priorQueries,...searched].some(q=>q===queryKey(t.query) || q===queryKey(t.query.replace(/^site:[\w.-]+\s+/i,''))));
  if (workLookups.length && !seeds.size && !paths.ready().length && !queries.some(t=>t.target==='work')) {
    const first=freshLookups()[0];
    if (first) queries.unshift(first);
  }
  if (variants) queries=execution.distinct(queries.filter(allowedTask),rows(prior.previousQueries).slice(-20),true);
  const canSchedule=variants && !snapshotOnly && !isDecision && !input.useBrowserReport &&
    !rows(input.browserEvidence).length && !protectedMaterial(input.text) && safeProposal.length;
  const stationHosts=domains(targetPlatforms.join(' '));
  const lookupSites=site ? [site] : namedSites.length ? namedSites : publicVideoSites.length ? publicVideoSites :
    stationHosts.length ? platforms.map(([,host])=>host).filter(host=>stationHosts.includes(host)) :
    !singlePlatform && !scope.deny && /短视频|视频配乐|视频原声/.test(input.text) ? ['bilibili.com','douyin.com'] : [];
  const grouped=canSchedule && workRoutes({publicWorks,text:input.text,proposal:safeProposal,plan,
    skipComments,allowed:allowedTask,sites:lookupSites.filter(host=>!excludedSearchSite(host)),scope,publicOnly,
    soundtrack:route.has("soundtrack")});
  const listening=grouped?.listening;
  // A sampled reply can substantiate a result but cannot seed another
  // search. Later assessments may also see it in previousFindings.
  const sampledWorks=new Set();
  const entrances=new Map();
  const coTitles=new Map();
  const indexedMusic=publicOnly && listening && grouped.names.length && !scope.single && !scope.deny &&
    scope.reports && !excludedSearchSite("mp.weixin.qq.com");
  const screen=indexedMusic && grouped.shortVideo && !excludedSearchSite("bilibili.com") &&
    lookupSites.includes("bilibili.com") && screenSearch({subject:listening.subject,known:grouped.names,
      reader:typeof tools.searchClips==="function" && (args=>call("searchClips",args)),
      choose:typeof tools.chooseScene==="function" && (args=>call("chooseScene",args)),allowed:allowedTask});
  let musicQueue=Promise.resolve(),definitionRoute="",historyRoute="",confirmedName="",events=[];
  const historicalContext=[input.text,plan.focus,plan.summary,...criteria,...strings(plan.queries),
    ...rows(plan.directions).map(d=>cut(d.hypothesis,160))].join(" ");
  let historicalTopic=/历史(?:上|事件|运动|人物|时期|背景|话题|主题|政治|相关|记忆|叙事|叙述|联想|语境|议题)|史实|史料|年代事件|历史.{0,3}指涉/u.test(historicalContext);
  const allowHistory=screen && typeof tools.findEvents==="function" && !restrictedSites.length &&
    !/(?:不要|不查|不用|禁止|跳过|排除|不看|别查).{0,8}(?:历史事件|历史资料|史料|历史背景|混剪)/u.test(input.text);
  const pictured=canSchedule && !grouped && !input.continuation && pictureRoutes({text:input.text,
    original,anchor,proposal:safeProposal,queries,allowed:allowedTask,wording,visualSearch});
  const schedule=grouped || pictured;
  const remaining=()=>pendingRoutes(schedule.ordered,checks,rows(prior.previousQueries).slice(-20)).filter(allowedTask);
  if (schedule) {
    const fresh=remaining();
    if (pictured) workTitle=pictured.scene;
    if (fresh.length) {
      queries=fresh;
      initialPlan=fresh.slice(0,5).map(execution.describe);
    }
  }
  const plannedTerms = wording ? queries.map(t => t.query) : [];
  const native = enabled && !fallback && (!sourceOnly || (sourceQueries.length && explicitX)) &&
    !(input.model==='grok' && excludedHost('x.com')) &&
    !protectedMaterial(input.text) && (scope.allowCross || (explicitX && !scope.deny && !scope.inland)) &&
    nativeLookup(input,tools,queries.filter(t=>!expressions.blocked(t)),{explicitX,targets:targetPlatforms,
    skipComments,visualSearch,noImages,exactQuery});
  if (continueExpressions) queries=[...expressions.resume(),...queries];
  let preciseText=false, preciseImage=false, extraRound=false, visits=0;
  const canReverse=!!(highlights && (anchor?.hasTerms || original?.scene));
  // For open discovery, borrow one slot from round two only when the native
  // lookup would push an independent route out of round one. A blocked seed
  // page can end the investigation before a second round is possible.
  const publicCandidates=new Set();
  let emptySearches=0;
  let moved,applied=false;
  const searchLimit = () => route.window(round)[0] + (!native || !variants ? 0 :
    round===0 ? 1 : round===1 && searched.size>route.window(0)[0] ? -1 : 0);
  while (investigateWeb && !preparedExact && (round < route.rounds || extraRound && round===3)) {
    // Split the last window only for an unresolved expression search. A
    // fourth pass, if earned, can use only the remaining single query.
    const reverseOnly=extraRound && round===3;
    const reserve=!!(canReverse && round===2 && ((!preciseText && wording) ||
      (!preciseImage && visualSearch && pictureBudget.verifyRemaining>0)));
    // The first grounded item can change the current schedule as well.
    const queryLimit=()=>reverseOnly ? 1 : Math.min(searchLimit(),route.budget.searches-searched.size-Number(reserve));
    const todo = !round && native ? [native] : [];
    if (variants) {
      queries=execution.distinct(queries.filter(allowedTask),
        checks.filter(c=>c.stage==='search' && !c.engine).map(c=>c.query),false);
      if (!round && advice && !schedule && !isDecision)
        moved=prioritize(queries,advice.action,execution.targetOf);
    }
    for (const item of queries) {
      if (todo.length >= queryLimit()) break;
      if (variants && !item.precision && trails.some(t=>t.precision && queryKey(item.query).includes(queryKey(t.evidence)))) continue;
      if (listening && item.evidence && trails.some(t=>t.evidence && queryKey(t.evidence)===queryKey(item.evidence))) continue;
      if (protectedMaterial(item.query) || (enabled && intent!=='exact' && expressions.blocked(item))) continue;
      if (skipComments && /评论|留言|跟帖|热评|楼中楼|回复/.test(item.query)) continue;
      const domain=restrictedSites.length ? restrictedSites[todo.length % restrictedSites.length] :
        (item.fromHistory && (scope.single || scope.deny) && site);
      if (domain && excludedSearchSite(domain)) continue;
      if (domain && !scopedQuery(item.query) &&
          !(restrictedSites.length>1 && item.query.split(/\s+/).some(t=>/^site:/i.test(t) && within(t.slice(5).split('/')[0].toLowerCase(),restrictedSites)))) {
        if (/\bsite:/i.test(item.query) || priorQueries.has(queryKey(item.query))) continue;
        const scoped='site:'+domain+(publicOnly && listening && ['bilibili.com','douyin.com'].includes(domain)?'/video':'')+' '+item.query;
        if (Array.from(scoped).length>128) continue;
        item.query=scoped;
      }
      const q = queryKey(item.query);
      if (!q || searched.has(q) || priorQueries.has(q) || todo.some(t => !t.engine && queryKey(t.query) === q)) continue;
      // Reserve the last slot for one more evidence-led hop only if the
      // first assessment actually supplied a grounded new direction.
      if (round === 1 && item.url && !todo.length) route.continueFromEvidence();
      todo.push(item);
    }
    const linked=paths && !reverseOnly ? paths.ready().filter(c=>!stopped(c.url)).slice(0,3) : [];
    if (!todo.length && round && !sample.length && !linked.length && !deferred.length) break;
    round++;
    if (!todo.length && !seeds.size && !sample.length && !linked.length && !deferred.length) {
      check('search','检索计划','failed','没有可执行的检索式或原页');
      break;
    }
    // Keep a broad query and spend one existing slot on the requested domain.
    // Never truncate a query to fit the shortest provider limit or stack site filters.
    if (site && !excludedSearchSite(site) && todo.some(t=>!t.engine) && searched.size + todo.filter(t=>!t.engine).length > 1 &&
        !todo.some(t => scopedQuery(t.query)) && !checks.some(c => c.stage === 'search' && scopedQuery(c.query))) {
      const last = (variants && todo.find(t=>t.target==='work' && !t.route)) || todo.findLast(t=>!t.engine && !t.route);
      if (last) {
        const scoped = 'site:' + site + (publicOnly && listening && ['bilibili.com','douyin.com'].includes(site)?'/video':'') + ' ' + last.query;
        if (!/\bsite:/i.test(last.query) && !priorQueries.has(queryKey(scoped)) && Array.from(scoped).length <= 128) last.query = scoped;
      }
    }
    const directions = todo.filter(t => t.kind).map(t => ({...t,...(variants?execution.describe(t):{}),round}));
    if (todo.length) await progress('search', round === 1 ? '正在搜索公开来源…' :
      directions.some(t=>t.route) ? '正在按首轮核查结果调整查找方向…' :
      directions.some(t=>t.url) ? '正在沿原页中新发现的线索追查…' : '正在换一组关键词继续查找…');
    if (native && round===1) route.record('search',round,native.engine==='image' ?
      '用已授权的参考图检索相似图片，搜索配图只作提示，需核对发布原页。' :
      '用公开关键词核查 X 帖子及转述，不能据此认定其他平台的原帖。',{query:native.query,engine:native.engine});
    const candidatesSeen=new Map();
    let emptyEditQuery="";
    const groups = await batch(todo, async ({query,engine,seedIndex,thread,media,route:via}) => {
      const log = (status,reason) => check('search',query,status,reason,engine,via);
      if (Date.now() >= deadlineMs) {
        log('failed','已达到调查时限，未执行检索');
        return [];
      }
      searched.add(engine ? 'native:'+engine : queryKey(query));
      const trail = !engine && directions.find(t => t.query === query);
      if (trail) trails.push(trail);
      // Stagger bounded music lookups. A service failure cannot be counted
      // as a checked page. No retries, extra searches or new model calls.
      const screenRoute=screen && screen.has(query);
      const define=!!definitionRoute && query===definitionRoute;
      const chronology=!!historyRoute && query===historyRoute;
      const runSearch=async()=>{
        if (define) {
          const r=await call("defineTopic",{query,subject:listening.subject});
          const entries=rows(r?.entries);
          if (r?.status==="ok" && Array.isArray(r.results) && entries.length===1 && listening.addDefinition(entries[0]))
            confirmedName=entries[0].title;
          return r;
        }
        if (chronology) return call("findEvents",{query,subject:listening.subject,fullName:confirmedName});
        if (screenRoute) return screen.search(query);
        if (grouped && grouped.usesSkill(query)) route.apply("soundtrack");
        return router.search(call,{query,round,focus,
          ...(indexedMusic && round===1 && !/\bsite:/i.test(query) ? {musicSeeds:grouped.names,
            ...(screen?{commentSubject:listening.subject}:{})} : {})});
      };
      const res = engine === 'image' ? await call('imageSearch',{image:input.images[seedIndex-1]}) :
        engine === 'x' ? await call('xSearch',{query,media,thread}) : publicOnly && listening ? await (musicQueue=musicQueue.then(runSearch)) : await runSearch();
      if (res?.status !== 'ok' || !Array.isArray(res.results)) {
        log(res?.status === 'restricted' ? 'restricted' : 'failed',res?.reason || '未完成检索');
        return [];
      }
      if (define) {
        log(confirmedName?"hit":"miss",confirmedName?"已核对主题的全称，仅在本轮比对公开材料和评论。":"没有唯一的对应释义，继续按提问原词核对。");
        return [];
      }
      if (chronology) {
        events=rows(res.events).slice(0,4);
        log(events.length?"hit":"miss",events.length?"从公开史料中找到相关事件名，仅供定位短片。":"未能确认同一历史主题下的具体事件。");
        return [];
      }
      const editLookup=!engine && grouped && grouped.edits(query);
      if (!res.results.length) emptySearches++;
      if (editLookup && !res.results.length) emptyEditQuery=query;
      let withheld=0, excludedByScope=0, aggregated=0, musicPages=0, unlabelled=0;
      const urls = res.results.slice(0,10).flatMap(r => {
        const href = engine || sourceOnly || variants ? publicCandidate(r?.url) : url(r?.url);
        if (!href || (engine === 'x' && (!key(href).startsWith('x:') || !postPage(href)))) return [];
        if (protectedLinks.has(key(href)) || protectedMaterial(r)) {
          protectedLinks.add(key(href));
          seeds.delete(key(href));
          withheld++;
          return [];
        }
        const imageUrl = engine === 'image' && publicCandidate(r.imageUrl);
        if ((sourceOnly && !targetPost(href)) || (enabled && !inRange(href)) ||
            ((via || variants && round>1) && stopped(href)) ||
            (['report','retelling'].includes(via) && site && belongs(new URL(href).hostname,site))) {
          excludedByScope++;
          return [];
        }
        if (skipMusic(href) || listening && !seeds.has(key(href)) && grouped.skip(href)) {
          musicPages++;
          return [];
        }
        if (editLookup && (seeds.has(key(href)) || rejected.has(key(href)) || !targetPost(href) ||
            stopped(href) || !publication(href)?.key.startsWith("youtube:"))) {
          excludedByScope++;
          return [];
        }
        const labelRank=!engine && grouped ? grouped.labelRank(query,href,cut(r.title,160),cut(r.snippet,500)) : undefined;
        if (labelRank===0) {
          unlabelled++;
          return [];
        }
        if (variants && !seeds.has(key(href)) && !rejected.has(key(href)) && !pagesSeen.has(key(href))) {
          if (execution.aggregate(href) || grouped && grouped.skip(href)) {
            candidatesSeen.set(key(href),'aggregate');
            aggregated++;
            return [];
          }
          candidatesSeen.set(key(href),targetPost(href)?'work':'other');
        }
        if (listening && !engine && !editLookup) listening.observe(href,cut(r.title,160),cut(r.snippet,240));
        if (screen && !engine && !rejected.has(key(href)) && !seeds.has(key(href)) && r.topicTitles) {
          screen.connect(href,r.topicTitles);
          if (r.historicalContext===true) historicalTopic=true;
        }
        if (indexedMusic && !engine && !rejected.has(key(href)) && !seeds.has(key(href)) &&
            publicArticle(href)) {
          if (screen) screen.add(href,r.screenTitles,r.relatedMusic);
          for (const name of rows(r.relatedMusic).slice(0,4)) {
            if (typeof name!=="string" || !/^[\u3400-\u9fff·]{2,16}$/u.test(name) ||
                grouped.names.includes(name) || coTitles.has(name) || protectedMaterial(name)) continue;
            coTitles.set(name,href);
          }
        }
        return [{url:href,title:cut(r.title,160),...(screenRoute || labelRank?{screenRank:labelRank || r.score}:{}),...(engine ? {engine} : {}),...(imageUrl ? {imageUrl} : {}),
          ...(variants && !engine && targetPost(href) && (via==='related' || trail?.target==='work' ||
            platform(new URL(href).hostname)) ? {path:{via:'search',relation:'reference',depth:0,query}} : {}),
          ...(via ? {route:via} : {}),...(variants && trail ? {target:execution.targetOf(trail)} : {}),
          ...(engine==='image' || variants ? {related:!!listening?.signal(href) || eventInfo.related(r)} : {})}];
      });
      if (editLookup && urls.length) {
        const scores=rankEdits(urls,listening.subject,grouped.names);
        const first=urls.filter(c=>scores.has(c.url) && !pagesSeen.has(key(c.url)) &&
          !protectedLinks.has(key(c.url)) && !byUrl.has(key(c.url)) && !pastUrls.has(key(c.url)))
          .sort((a,b)=>scores.get(b.url)-scores.get(a.url))[0];
        if (!first) {
          log("miss","未找到有对应题材线索的独立剪辑。");
          return [];
        }
        log("hit","找到一条相关剪辑，仍须核对原页配乐与同页评论。");
        return [{...first,screenRank:scores.get(first.url)}];
      }
      if (!urls.length && (withheld || excludedByScope || aggregated || musicPages || unlabelled)) {
        log(withheld ? 'restricted' : 'miss',withheld ? '已跳过受保护的候选页面' :
          unlabelled ? '摘要中没有同时符合所问主题和单曲标注的作品。' :
          musicPages ? '已跳过音乐页面，未取得可核对的作品链接。' :
          aggregated ? '仅有聚合或导航页，没有可核对的作品链接。' : '没有符合本轮范围的新候选');
        return [];
      }
      if (engine==='image') urls.sort((a,b)=>Number(b.related)-Number(a.related));
      if (site && urls.some(c => targetPost(c.url))) hasTargetResult = true;
      const candidates = urls.filter(c => !rejected.has(key(c.url)) || userSeeds.has(key(c.url)));
      if (urls.length && !candidates.length) {
        log('miss','返回的候选链接已按反馈排除');
        return [];
      }
      if (!engine && scopedQuery(query) && candidates.length && !candidates.some(c => targetPost(c.url))) {
        log('miss','公开搜索返回的链接均非目标站作品页，只作补充核查');
        return candidates;
      }
      log(candidates.length ? 'hit' : res.results.length ? 'failed' : 'miss',
        candidates.length ? '返回 ' + candidates.length + ' 个候选链接，须另核原页' : res.results.length ? '没有有效链接' : '已检索，未找到候选');
      return candidates;
    });
    for (const group of groups) for (const candidate of group)
      if (key(candidate.url)) publicCandidates.add(key(candidate.url));
    if (moved && todo.includes(moved) && searched.has(queryKey(moved.query))) applied=true;
    const change = todo.find(t=>t.route && searched.has(queryKey(t.query)));
    const pivot = todo.find(t=>t.url && searched.has(queryKey(t.query)));
    const firstSearch=todo.find(t=>!t.engine && searched.has(queryKey(t.query)));
    const stepQuery=t=>variants ? {query:t.query,target:execution.targetOf(t)} : {};
    if (pivot) {
      route.record('pivot',round,pivot.precision?pivot.hypothesis:
        pivot.fromHistory?'沿此前核查过的同一事件新表达追查未查过的来源。':
        pivot.imageHash?'沿核读一致的图中文字追查同一事件，仍需核查发布来源。':
        '已读原页出现新的可核对表述，沿这段原话追查。',{
        url:pivot.url,evidence:pivot.evidence,query:pivot.query,...stepQuery(pivot)});
    }
    if (change) {
      route.record('pivot',round,change.hypothesis,stepQuery(change));
      if (todo.some(t=>['report','retelling'].includes(t.route))) route.apply('cross');
    } else if (!pivot && firstSearch) {
      if (intent==='exact') route.apply('exact');
      route.record('search',round,schedule && schedule.ordered.includes(firstSearch)?firstSearch.hypothesis:
        round>1?'上一轮没有可追查的新引文，改用另一组公开线索。':
        variants?'分别查事件和不同表达，寻找可读的作品或转述。':
        sourceOnly?'只核对影响收录判断的公开来源。':
        intent==='exact'?'按给定原话查找，不自行添加相似说法。':'从公开检索定位候选原页。',stepQuery(firstSearch));
    }
    if (variants) for (const t of todo) {
      if (t.engine || t===change || t===pivot || (!change && !pivot && t===firstSearch) ||
          !searched.has(queryKey(t.query))) continue;
      route.record(t.route || t.url ? 'pivot':'search',round,execution.describe(t).hypothesis,
        {...stepQuery(t),...(t.url?{url:t.url,evidence:t.evidence}:{})});
    }
    // Round-robin across searches so one broad search cannot consume the entire page budget.
    const queue = [];
    for (let i=0; i<10; i++) for (const g of groups) if (g[i]) queue.push(g[i]);
    if (site) queue.sort((a,b) => Number(targetPost(b.url)) - Number(targetPost(a.url)));
    if (variants && site && queue.length) {
      // Check the leading target work and a fresh candidate from each
      // direction before consuming a full page of results from one domain.
      const leading = groups.map(g=>g.find(c=>!pagesSeen.has(key(c.url)) && !seeds.has(key(c.url))));
      queue.splice(1,0,...leading.filter(Boolean));
    }
    if (original && round===1) {
      // Reserve a single spot for an article whose title contains the actual
      // quote. An unrelated pile of platform links cannot crowd it out.
      const quote=phraseKey(original.words[0]);
      const pos=queue.findIndex(c=>!targetPost(c.url) && phraseKey(c.title).includes(quote));
      if (pos>1) queue.splice(1,0,queue.splice(pos,1)[0]);
      // When looking for alternative wording, reserve an existing slot for
      // a response to the event, not just titles repeating the seed text.
      if (wording && !skipComments && scope.allowCross && scope.reposts) {
        const reply=queue.find(c=>!c.engine && !seeds.has(key(c.url)) &&
          !phraseKey(c.title).includes(quote) && responseTitle(c,original));
        if (reply) queue.splice(1,0,reply);
      }
    }
    const sampling = sample.length && !pivot;
    if (sampling) queue.unshift(...sample);
    if (variants && scope.allowCross && scope.reposts && route.has('cross') && (!site || /跨平台|境外|外网|转帖|转载/.test(input.text))) {
      const pos=queue.findIndex(c=>foreignHost.test(new URL(c.url).hostname) && !pagesSeen.has(key(c.url)));
      if (pos>=0) {
        queue.splice(1,0,queue.splice(pos,1)[0]);
        route.apply('cross');
      }
    }
    if (change) {
      // Separate routes can return the same ranked set of popular links.
      // Inspect a fresh representative of each before returning to one host.
      const hosts=new Set(), leading=[];
      for (const group of groups) {
        const fresh=group.filter(c=>c.route && !pagesSeen.has(key(c.url)));
        const first=fresh.find(c=>!hosts.has(new URL(c.url).hostname)) || fresh[0];
        if (first) {leading.push(first);hosts.add(new URL(first.url).hostname);}
      }
      queue.unshift(...leading);
    }
    if (variants && site) queue.splice(0,queue.length,...execution.prioritize(queue,targetPost,commentTask));
    if (grouped) queue.sort((a,b)=>(b.screenRank || 0)-(a.screenRank || 0) || grouped.rank(b)-grouped.rank(a));
    const checkingEvent=screen && todo.some(t=>screen.byEvent(t.query));
    if (checkingEvent) {
      // Keep a representative from each live search ahead of lower-ranked
      // variations. One event must not displace the soundtrack search.
      const first=new Set(),heads=[];
      for (const c of queue) {
        const q=c.path?.query;
        if (c.screenRank && screen.has(q) && !first.has(q) && !pagesSeen.has(key(c.url)) && !protectedLinks.has(key(c.url))) {
          heads.push(c);first.add(q);
        }
      }
      queue.unshift(...heads);
    }
    if (highlights && readImages && !reverseOnly && pictureBudget.verifyRemaining>0)
      preferPicture(queue,original,c=>!pagesSeen.has(key(c.url)) && !seeds.has(key(c.url)));
    if (linked.length) queue.unshift(...linked);
    if (deferred.length) queue.unshift(...deferred);
    if (pivot?.precision) {
      const candidates=groups[todo.indexOf(pivot)] || [];
      const fresh=c=>!pagesSeen.has(key(c.url)) && !seeds.has(key(c.url)) && !stopped(c.url);
      const best=candidates.find(c=>fresh(c) && targetPost(c.url)) || candidates.find(fresh);
      if (best) queue.unshift(best);
    }
    if (round === 1) {
      if (native) {
        // A full page of visually similar results cannot displace the best
        // independent text result. Keep both paths ahead of overflow seeds.
        const lead = groups[0]?.find(c=>!seeds.has(key(c.url)));
        const ordinary = queue.find(c=>!c.engine && !seeds.has(key(c.url)) && key(c.url)!==key(lead?.url));
        queue.splice(0,0,...[lead,ordinary].filter(Boolean));
        const supplied = [...seeds.values()];
        queue.splice(2,0,...supplied.slice(3));
        queue.unshift(...supplied.slice(0,3));
      } else {
        queue.unshift(...seeds.values());
      }
      if (revisit && seeds.has(key(revisit))) queue.unshift(seeds.get(key(revisit)));
    }
    const windowPages=reverseOnly ? 2 : route.window(round-1)[1];
    // Transfer at most two visits from weak film matches to the evidence-
    // led round. The overall visit cap and time limit stay unchanged.
    const deferFilm=screen && events.length && round<route.rounds && !linked.length &&
      todo.some(t=>screen.paired(t.query)) && !todo.some(t=>t.url);
    const available=deferFilm ? Math.min(windowPages,2) : checkingEvent ? windowPages+2 : windowPages;
    const pageLimit=Math.min(available,route.budget.pages-visits-Number(reserve));
    const queued = [], plannedAlternates=new Set(alternateUsed);
    for (const c of queue) {
      if (queued.length >= pageLimit) break;
      if (pagesSeen.has(key(c.url)) || protectedLinks.has(key(c.url))) continue;
      if (!reserveVisit(c,plannedAlternates)) continue;
      pagesSeen.add(key(c.url));
      queued.push(c);
    }
    if (queued.length) await progress('inspect','正在核对 ' + queued.length + ' 个公开页面…');
    const relatedByPage=new Map(), selected=[];
    const inspected = await batch(queued, async candidate => {
      // Earlier batches may have encountered a gate or a loading-only page.
      // Claim the one alternate only at dispatch, before recording a hop.
      if (!reserveVisit(candidate,alternateUsed)) {
        pagesSeen.delete(key(candidate.url));
        return null;
      }
      selected.push(candidate);
      visits++;
      if (Date.now()>=deadlineMs) {
        check('inspect',candidate.url,'failed','已达到调查时限，未读取原页。');
        return null;
      }
      const hop=paths && paths.start(candidate,round);
      const safeDestination=link=>!!publicCandidate(link) && inRange(link) && !protectedMaterial(link) &&
        !protectedLinks.has(key(link)) && !rejected.has(key(link)) && !stopped(link) &&
        (!hop || !!paths.work(link,hop.fromUrl || candidate.url));
      const redirects=new Set([candidate.url]);
      const allowRedirect=link=>{
        if (redirects.has(link) || !safeDestination(link) || (!seeds.has(key(candidate.url)) && (skipMusic(link) || listening && grouped.skip(link))) ||
            (hop && key(link)!==key(candidate.url) && (pagesSeen.has(key(link)) || seeds.has(key(link))))) return false;
        redirects.add(link);
        return true;
      };
      const page = prefetched.get(key(candidate.url)) ||
        await router.inspect(call,{url:candidate.url, candidate, focus, requireImages:readImages,
          ...(variants ? {allowRedirect} : {}),
          ...(variants && readImages ? {multiImage:true} : {})});
      if (withhold(candidate,page)) return null;
      const final = url(page?.url || candidate.url);
      if (final && (excludedHost(new URL(final).hostname) || (variants && !inRange(final)) ||
          (variants && final!==candidate.url && !safeDestination(final)) ||
          (sourceOnly && !targetPost(final) && (restrictedSource || !seeds.has(key(candidate.url)))))) {
        check('inspect',candidate.url,'restricted','跳转后的页面不在指定范围内，未采用原页材料。');
        return null;
      }
      if (variants && final && page?.status==='ok' && execution.aggregate(final) && !seeds.has(key(candidate.url))) {
        check('inspect',candidate.url,'miss','跳转后是聚合或导航页，不能核实为具体作品。');
        return null;
      }
      if (page?.status !== 'ok' || !final || (!cut(page.text) && !(readImages && page.image && page.imageHash && url(page.imageUrl)))) {
        const reason = cut(page?.reason) || '无法读取可核实的正文';
        const dynamic=variants && (page?.dynamicOnly===true || page?.status==='ok' && !cut(page.text)) &&
          !/登录|验证|403|429|拒绝|访问受限|限制访问|captcha|log.?in/i.test(reason);
        if (dynamic) dynamicSites.add(siteOf(candidate.url));
        else if (page?.status==='restricted') restrictedHosts.add(siteOf(candidate.url));
        check('inspect',candidate.url,page?.status === 'restricted' ? 'restricted' : 'failed',reason,candidate.engine);
        const s = seeds.get(key(candidate.url));
        const entry=listening?.signal(candidate.url)?.entry;
        if (s) s.reason = reason;
        else if (entry && page?.status==='restricted' && key(final)===key(candidate.url) &&
            targetPost(final) && !rejected.has(key(final)) && !pastUrls.has(key(final)) && !byUrl.has(key(final)))
          entrances.set(key(final),entry);
        // Keep a related native image preview. A link with no readable
        // content belongs in checks, never in the evidence queue.
        else if (!sourceOnly && candidate.engine && candidate.imageUrl &&
            (candidate.engine!=='image' || candidate.related) &&
            !/^(?:读屏标签已(?:关闭|开启)|加载中[.…]*|请稍候[.…]*|安全验证|登录后查看)$/.test(cut(candidate.title)) &&
            !rejected.has(key(final))) {
          const outside = externalLead(candidate,final || candidate.url);
          sources.push({kind:'pending', verified:false, url:candidate.url, title:cut(candidate.title) || '候选页面',
            ...nativeSource(candidate),...(outside ? {relation:'站外参考'}:{}),
            reason:(outside ? '站外线索，未核实目标平台原帖。' : '')+reason});
        }
        return null;
      }
      if (hop && final!==candidate.url && key(final)!==key(candidate.url) &&
          (pagesSeen.has(key(final)) || seeds.has(key(final)))) {
        check('inspect',candidate.url,'miss','跳转到已核查或已提供的作品，未重复计入。');
        paths.accept(hop,final);
        return null;
      }
      if (hop) paths.accept(hop,final);
      pagesSeen.add(key(final));
      const {related,...body}=page;
      if (skipComments) for (const k of ['commentQuotes','commentStatus','commentReason']) delete body[k];
      else if ((wantComments || requireComments) && body.commentStatus==='restricted' && !cut(body.comments))
        check('comments',final,'restricted','原页可读，评论受限，未核实评论内容。');
      if (variants && Array.isArray(related)) relatedByPage.set(final,related);
      const inspectedPage = {...body,url:final,requestedUrl:candidate.url,...(skipComments ? {comments:''} : {}),
        ...(hop?.fromUrl ? {fromRelation:hop.relation} : {}),
        ...nativeSource(candidate),route:candidate.route,externalLead:externalLead(candidate,final)};
      if (noImages) for (const k of ['image','screenshot','imageHash','imageUrl','imageReason','additionalImages']) delete inspectedPage[k];
      return inspectedPage;
    });
    const pages = inspected.filter(p=>p && !protectedLinks.has(key(p.url)));
    // An inline comment feed belongs to the same evidence boundary as
    // a separate public reply sample. Never search its text or credits.
    if (publicOnly && listening && route.has("soundtrack")) {
      for (const page of pages) if (cut(page.comments) || page.musicCard) sampledWorks.add(key(page.url));
    }
    const settledMusic=new Set();
    // Bind each comment sample to a verified public work before ranking it.
    // Do not look up blocked works, approach another endpoint after denial,
    // or send unrelated replies or author details to the model.
    if (publicOnly && listening?.subject && !skipComments && typeof tools.readComments==="function") {
      for (const page of pages) {
        const track=primaryTrack(page);
        // A film-title search also returns performances and related scenes.
        // Without a usable label, a discussion or a further lead, there is
        // nothing for the model to verify on that particular clip.
        if (!track && listening.otherSongs && grouped.shortVideo && !isDecision &&
            !requireImages && !page.image && !page.screenshot && !page.externalLead &&
            !page.comments?.trim() && !page.commentStatus && !relatedByPage.get(page.url)?.length &&
            page.url===page.requestedUrl && selected.some(c=>c.url===page.url && Number.isFinite(c.screenRank)) &&
            !listening.pending(page) && !listening.citation(page)) {
          settledMusic.add(page);
          check("inspect",page.url,"miss","未能从原页确认适用的单曲标注，未抽查评论。",page.engine);
          continue;
        }
        if (page.comments?.trim() || page.commentStatus==="restricted" || !track ||
            page.externalLead || !targetPost(page.url) || !inRange(page.url) || stopped(page.url) ||
            [page.url,page.requestedUrl].some(u=>u && (seeds.has(key(u)) || rejected.has(key(u)) ||
              protectedLinks.has(key(u)) || byUrl.has(key(u)) || pastUrls.has(key(u))))) continue;
        const sample=await call("readComments",{page,known:grouped.names,accept:listening.relevantComment,
          shortVideo:grouped.shortVideo});
        if (!sample) continue;
        const sampled=Number.isSafeInteger(sample.sampleSize) && sample.sampleSize>0;
        const quotes=sample.status==="hit" && (sampled || sample.sampleSize===undefined) ?
          rows(sample.quotes).filter(v=>typeof v==="string" && listening.relevantComment(v) && !protectedMaterial(v)).slice(0,3) : [];
        if (quotes.length) {
          sampledWorks.add(key(page.url));
          page.comments=quotes.join("\n");
          page.commentQuotes=quotes;
          if (quotes.length===1) page.publicQuote=quotes[0];
          page.commentStatus="visible";
          page.duration=sample.duration;
        } else if (sample.status==="restricted") page.commentStatus="restricted";
        else if (sample.status==="empty") page.commentStatus="empty";
        // A duration/count check or an empty feed is not a comment sample.
        const state=["failed","restricted"].includes(sample.status) ? sample.status : quotes.length ? "hit" :
          sampled && ["hit","miss"].includes(sample.status) ? "miss" : "";
        const proof=(page.musicCard.source==="credit"?"作者注明":"平台标注")+"《"+track.name+"》"+
          (sample.duration ? "，作品长 "+sample.duration+" 秒。" : "。");
        if (state) {
          const detail=state==="miss" ? "首屏抽查 "+sample.sampleSize+" 条不同的公开留言，未见可引用的主题原话。" :
            cut(sample.reason) || (state==="hit" ? "已核对同一作品下的公开评论。" : "本次未能核对公开评论。");
          check("comments",page.url,state,proof+detail);
        }
        // Once a public sample has no usable reply a model cannot supply
        // missing evidence. Keep the specific outcome in the audit record.
        if (!quotes.length && listening.otherSongs && !requireImages && !page.image && !page.screenshot && !isDecision) {
          settledMusic.add(page);
          const reason=sample.status==="skip" ? "作品超过三分钟，未抽查评论。" :
            state ? "尚缺切合主题的同页留言证据。" :
            sample.replyCount===0 ? "平台显示 0 条评论，未抽样。" :
            (sample.duration ? "公开首屏未取得留言原文" : "未取得可核对的公开留言")+"，未抽样。";
          check("inspect",page.url,"miss",proof+reason,page.engine);
        }
      }
    }
    const observation=variants ? execution.observe({candidates:candidatesSeen,pages,checks,round}) : null;
    const traversed=selected.filter(c=>c.path?.fromUrl);
    if (traversed.length) {
      observation.linked=traversed.length;
      observation.series=traversed.filter(c=>c.path.relation==='series').length;
    }
    if (selected.length) {
      if (selected.some(c=>seeds.has(key(c.url)) || targetPost(c.url))) route.apply('source');
      const readings = [];
      if (wantComments) {
        route.apply('comments');
        readings.push(pages.filter(p=>cut(p.comments)).length+' 页有可读评论');
      }
      if (wantMedia) {
        if (readImages) route.apply('visuals');
        readings.push(pages.filter(p=>p.image).length+' 页取得正文配图');
      }
      const reused=selected.filter(c=>deferred.includes(c)).length;
      route.record(sampling || reused?'sample':'inspect',round,
        (reused?'补查首轮标题提到相关回应或配图的 '+reused+' 页。本轮共核查 ':sampling?'从已有候选中另抽查 ':'核查 ')+selected.length+' 页，读取到 '+pages.length+' 页'+
        (readings.length?'，'+readings.join('，'):'')+'。',observation?{observation}:{});
    } else if (observation && todo.length) {
      route.record('inspect',round,observation.aggregates ?
        '聚合或导航页未提供可核对的作品，本轮未读新原页。':'本轮没有可核查的新原页。',{observation});
    }
    const attempted = checks.filter(c=>c.round===round && c.stage==='search');
    if (selected.length && !pages.length && selected.every(c=>protectedLinks.has(key(c.url)))) {
      stopReason='候选涉及受保护内容，已停止读取和追查。';
      break;
    }
    if (enabled && !pages.length && !selected.length && attempted.length &&
        attempted.every(c=>['failed','restricted'].includes(c.status))) {
      stopReason='检索受限或执行失败，没有可继续核查的新页面。';
      break;
    }
    if (!pages.length && (fallback || round >= route.rounds || Date.now() >= deadlineMs)) break;
    const blocked=variants && !pages.length && selected.length>0 && checks.filter(c=>c.round===round && c.stage==='inspect')
      .every(c=>c.status==='restricted');
    if (!blocked) await progress('assess',pages.length ? '正在比对原文和来源…' : '正在检查还有哪些查找方向…');
    const toAssess=pages.filter(p=>!settledMusic.has(p));
    const clues = [hint,focus,...criteria,...toAssess.map(p => p.title + ' ' + cut(p.text,160))].join(' ');
    const decision = blocked || settledMusic.size && !toAssess.length ? {findings:[],queries:[]} : await call('assess',{...context,focus,criteria,exclusions,targetPlatforms,requireImages,readImages,requireComments,commentTask,directions,
      round,pages:toAssess,checks,...(observation?{observation}:{}),catalog:relevant(catalog,ids,clues),previousFindings:[...previous,...results.map(r => r.f)]});
    if (!Array.isArray(decision?.findings)) check('assess','评估候选','failed',decision?.reason || '评估结果不完整');
    for (const item of rows(decision?.findings)) expressions.blockImageText(item);
    if (variants && readImages && !blocked && Array.isArray(decision?.findings))
      await reviewPictures({pages,decision,input,call,tools,deadlineMs,budget:pictureBudget,
        original:wording || visualSearch ? original : undefined,reserve:round<route.rounds});
    const leadPages = [], grounded = [], visualLeads=[], precise=[], observations=[], citations=[];
    for (const rawPage of toAssess) {
      const finding=rows(decision?.findings).find(item => item.url === rawPage.url);
      const f = {...finding};
      const p=selectPageImage(rawPage,f);
      if (f.commentEvidence && !quotedComment(p,f.commentEvidence)) f.commentEvidence='';
      if (f.evidence && !excerpt(p,f.evidence)) f.evidence='';
      const surface=publicationSurface(p,f);
      const nonWork=surface!==undefined && !['work','comment','topic'].includes(surface);
      const unusable=['tool','profile','chat'].includes(surface);
      const extra=variants && readImages && !unusable ? additionalPictures(rawPage,p,f.extraPictures) : [];
      expressions.blockImageText(f);
      rows(f.extraPictures).forEach(expressions.blockImageText);
      if (['conflict','unverified'].includes(f.reviewStatus)) f.imageText='';
      delete f.extraPictures;
      if (nonWork) f.isOriginal=false;
      const comparison = readImages && url(p.imageUrl) && compareImage(input,p,f);
      if (f.imageComparison && comparison?.relation !== 'same') f.imageMatch = false;
      const excludedByUser = !userSeeds.has(key(p.requestedUrl)) &&
        (rejected.has(key(p.requestedUrl)) || rejected.has(key(p.url)));
      if (variants && round===1 && !excludedByUser) {
        const offTopic=unusable || f.matchKind==='topic_only' || f.relation==='unrelated';
        const event=!offTopic && !!(cut(f.eventKey) && cut(f.reason) && quoted(p.text,f.evidence));
        const report=event && (['article','repost'].includes(surface) || f.relation==='repost' || !targetPost(p.url));
        const variant=!offTopic && comparison?.relation==='variant';
        const weakImage=['different','uncertain'].includes(comparison?.relation);
        const useful=(event && f.isOriginal===true && !report && !weakImage) || variant;
        observations.push({event,report,variant,useful,offTopic:offTopic || weakImage});
      }
      const report=!targetPost(p.url) || nonWork || f.relation === 'repost';
      const relevant=!unusable && !excludedByUser && f.relation && f.relation!=='unrelated' && f.matchKind!=='topic_only';
      const direct=listening && relevant && targetPost(p.url) && !p.externalLead &&
        !['article','repost'].includes(surface) && f.relation!=='repost' && !seeds.has(key(p.requestedUrl)) &&
        !seeds.has(key(p.url)) && listening.pending(p);
      const cited=!direct && listening && relevant && report && listening.citation(p);
      if (cited) {
        // The report itself is readable. The embedded quote still needs a
        // separate original with an independently readable comment thread.
        Object.assign(f,{relation:'unknown',matchKind:'unknown',isOriginal:false,commentEvidence:'',
          evidence:cited.quote,reason:'公开报道转述了该作品的留言，尚未核对到同页原话。'});
        if (!/(?:不要|不用|禁止|别|不准|不许|无需|不).{0,8}(?:反查|原句|原话|原文|逐字|精确检索)/u.test([input.text,prior.seedText].join('，'))) {
          const lookup={url:p.url,kind:'scene',target:'interaction',query:'"'+cited.name+'" "'+cited.quote+'"',
            evidence:cited.quote,hypothesis:'按报道中的作品名和逐字引文定位发布页，另行核对同页评论。'};
          if (allowedTask(lookup) && !citations.some(c=>c.query===lookup.query)) citations.push(lookup);
        }
      }
      if (direct) {
        Object.assign(f,{relation:'unknown',matchKind:'unknown',isOriginal:false,commentEvidence:'',
          evidence:direct.evidence,reason:'作品正文明确提到曲名和主题，尚未读到同页评论。'});
        if (!grouped.names.includes(direct.name)) {
          const lookup={url:p.url,kind:'scene',target:'interaction',query:'"'+direct.name+'" '+listening.subject+' 评论区',
            evidence:direct.name,hypothesis:'沿原页明确标出的配乐查同一主题下的互动。'};
          if (allowedTask(lookup) && !citations.some(c=>c.query===lookup.query)) citations.push(lookup);
        }
      }
      // A reading model can quote the caption in place of a separate music label.
      // It cannot supply either an unseen comment or another video's audio.
      const card=listening && relevant && !cited && !direct && !report && !unusable &&
        !nonWork && !p.externalLead && targetPost(p.url) && primaryTrack(p);
      if (card && listening.relevantComment(f.commentEvidence) && quotedComment(p,f.commentEvidence))
        f.evidence=card.evidence;
      const song=listening && relevant && !cited && !direct && quoted(p.text,f.evidence) &&
        listening.evidence(f.evidence,p,f.commentEvidence);
      if (listening && relevant && !cited && !direct && !seeds.has(key(p.requestedUrl)) && !seeds.has(key(p.url))) {
        const unconfirmedLength=grouped.shortVideo && p.musicCard &&
          !(Number.isSafeInteger(p.duration) && p.duration>0 && p.duration<=180);
        if (report || !song || unconfirmedLength || grouped.musicOnly(p.title,p.text) || !listening.relevantComment(f.commentEvidence)) {
          check('inspect',p.url,'miss','未核实具体配乐及同页切合主题的评论原话。',p.engine);
          continue;
        }
      }
      const attributed=[];
      if (variants && !sampledWorks.has(key(p.url)) && !cited && !direct && !unusable && !f.captionCandidate &&
          !excludedByUser && f.matchKind !== 'topic_only' && f.relation !== 'unrelated') {
        const alreadyKnown = [key(p.url),key(p.requestedUrl)].some(k=>seeds.has(k) || byUrl.has(k) || pastUrls.has(k));
        const found=tracker.collect(p,f,report,decision?.leads,alreadyKnown);
        grounded.push(...found);
        for (const item of found) if (item.attributed) attributed.push(item.evidence);
        if (f.relation && cut(f.reason)) precise.push(...expressions.observe(p,found,report));
      }
      const skip = excludedByUser ? '按已确认的反馈排除该链接' :
        f.matchKind === 'topic_only' ? '仅题材相似，缺少对应手法或互动证据' :
        f.relation === 'unrelated' ? cut(f.reason) || '原页与关注点不符' : '';
      if (paths && !skip && !unusable && !f.captionCandidate && cut(p.text) && relatedByPage.get(p.url)?.length) {
        const start=seeds.has(key(p.requestedUrl)) || rows(input.browserEvidence).some(s=>key(s.url)===key(p.url));
        const supported=quoted(p.text,f.evidence) && cut(f.reason) && cut(f.eventKey) &&
          ['original','same_method','variant','topic','repost'].includes(f.relation) && consistent(f,commentTask);
        const secondary=['article','repost'].includes(surface) || f.relation==='repost' || !targetPost(p.url);
        if (start || supported || cited) paths.expand(p,relatedByPage.get(p.url),norm(f.eventKey),secondary);
      }
      if (skip && !userSeeds.has(key(p.requestedUrl))) {
        if (!excludedByUser && f.matchKind === 'topic_only') topicOnly++;
        check('inspect',p.url,'miss',skip);
        continue;
      }
      if (!skip && !seeds.has(key(p.requestedUrl)) && !seeds.has(key(p.url))) {
        const quote=quoted(p.text,f.evidence) || quoted(p.comments,f.commentEvidence);
        const picture=readImages && p.image && p.imageHash && url(p.imageUrl) &&
          (['same','variant'].includes(comparison?.relation) || extra.some(pic=>pic.imageText) ||
           (imageQuote(f.imageText) && phraseKey(f.imageText).length>=3 && cut(f.reason)));
        const article=['article','repost'].includes(surface) ||
          (variants && f.relation==='unknown' && ['other','unknown'].includes(surface));
        if (!f.relation || (article && !picture && !direct && !cited && (!quote || !cut(f.reason) ||
            (f.relation==='unknown' && !expressions.sameEvent(p))))) {
          // A complete, independently grounded lead can still be checked
          // even if the provider omitted this page from its verdicts.
          if (!f.relation && !unusable && eventInfo.anchor && norm(p.text).includes(norm(eventInfo.anchor)))
            leadPages.push(p);
          check('inspect',p.url,f.relation?'miss':'failed',f.relation?
            '文章未提供可核对的相关原文或图像依据。':'未能完成这条原页的评估。',p.engine);
          continue;
        }
      }
      const images=[];
      if (variants && !snapshotOnly && readImages && !skip && !unusable && f.relation && cut(f.reason) &&
          publicCandidate(p.imageUrl)) {
        const primary={image:p.image,imageHash:p.imageHash,imageUrl:p.imageUrl,imageText:f.imageText,reviewStatus:f.reviewStatus};
        for (const pic of [primary,...extra]) {
          const reading=pic===primary ? f : rows(finding?.extraPictures)
            .find(entry=>entry.imageHash===pic.imageHash && entry.image===pic.image);
          if (!reading || !confirmedReading(reading,pic) || reading.imageText!==pic.imageText ||
              rows(input.images).includes(pic.image) || (pic===primary && comparison?.relation==="same")) continue;
          if (report && (wording || f.captionCandidate) && !freshCaption(pic,highlights.knownText)) continue;
          images.push({...pic,consistentLines:true});
        }
        for (const task of expressions.pictureTasks(p,images,report))
          if (!highlights || !highlights.knownText(phraseKey(task.evidence))) (task.precision?precise:visualLeads).push(task);
      }
      if (!skip && !unusable && !f.captionCandidate && !cited && !direct) leadPages.push(p);
      results.push({p,f,round,skip,comparison,surface,nonWork,extra:skip?[]:extra,report,attributed,images,cited,direct,song});
    }
    // Retain scheduled work and independently grounded links, but do not
    // forward free-form suggestions from a model that has seen a sample.
    const next = sampledWorks.size ? [] : tasks(decision?.queries, discovery && decision?.leads, leadPages);
    if (sourceOnly) {
      stopReason='已核对可定位的来源，按现有证据判断是否收录。';
      break;
    }
    if (intent==='exact') {
      stopReason='已按原话完成一轮查找，未自动改搜其他说法。';
      break;
    }
    if (intent==='trace' && results.some(({p,f,skip,surface})=>!skip && !p.externalLead && f.relation==='original' && f.isOriginal===true &&
        consistent(f,commentTask) && targetPost(p.url) && quoted(p.text,f.evidence) && cut(f.reason) && cut(f.eventKey) &&
        ((!requireComments && surface!=='comment') || quoted(p.comments,f.commentEvidence) && norm(f.commentEvidence)!==norm(f.evidence)) &&
        (!requireImages || f.imageMatch===true && rows(input.images).length && p.image && p.imageHash && url(p.imageUrl)) &&
        (!url(f.originalUrl) || key(f.originalUrl)===key(p.url)))) {
      stopReason='已找到满足本次溯源条件的原页，停止扩展其他说法。';
      break;
    }
    // An earlier independent lead can use the spare slot if a branch ends.
    if (variants) {
      if (reverseOnly) break;
      // Preserve independent unused branches and exact new expressions even
      // when the model responds with no further queries. Never repeat the
      // unscoped form of a query we just scoped to a specific site.
      const unused = queries.filter(t => !todo.includes(t));
      queries = [...citations,...visualLeads,...next.filter(t => t.url).map(eventInfo.follow), ...grounded.map(eventInfo.follow), ...unused.filter(t => t.url),
        ...next.filter(t => !t.url), ...unused.filter(t => !t.url)];
      const readComments=leadPages.some(p=>targetPost(p.url) && cut(p.comments));
      const onward=paths.ready().some(c=>!stopped(c.url) && !alternateUsed.has(siteOf(c.url)));
      if (onward) {
        route.continueFromEvidence();
        // A real link outranks another speculative keyword search.
        queries=queries.filter(t=>t.url);
      }
      const needsSample = wantComments && !readComments ||
        wantMedia && !leadPages.some(p=>p.image);
      deferred=round===1 && highlights && readImages && original && (visualSearch || wording || wantMedia) &&
          !scope.single && !scope.deny && scope.reports && scope.reposts && pictureBudget.verifyRemaining>0 ?
        followupPictures(groups,original,skipComments,c=> (!site || !targetPost(c.url)) &&
          inRange(c.url) && !pagesSeen.has(key(c.url)) && !protectedLinks.has(key(c.url)) &&
          !rejected.has(key(c.url)) && !seeds.has(key(c.url)) && !stopped(c.url) &&
          !dynamicSites.has(siteOf(c.url)),key) : [];
      sample = needsSample && !sampling && round===1 && pages.length
        ? queue.filter(c=>!pagesSeen.has(key(c.url)) && !protectedLinks.has(key(c.url)) &&
          !stopped(c.url) && !alternateUsed.has(siteOf(c.url)) && targetPost(c.url)).slice(0,4) : [];
      let alternative=onward || deferred.length>0;
      const lookups=!onward && (!pages.length || !observation.works || needsDiscussion && !readComments)
        ? freshLookups().slice(0,2) : [];
      if (round===1 && !grouped && !onward && (lookups.length || workTitle || anchor) && !sample.length &&
          (!blocked || lookups.length || workTitle || anchor.hasTerms ||
          ((original?.scene || site) && selected.some(c=>!seeds.has(key(c.url)))))) {
        // Only a known public platform's base domain can become a site filter.
        // Never forward the source path, its query string or a suggested host.
        const external = [...seeds.values(),...leadPages,...queue].map(item=>{
          if (protectedLinks.has(key(item.url))) return "";
          const host=new URL(item.url).hostname;
          if (stopped(item.url)) return "";
          return platforms.find(([,root,...aliases])=>root!==site && within(host,[root,...aliases]))?.[1];
        }).find(Boolean);
        const contextSearch=execution.relatedWork({title:workTitle,site,observation,needsDiscussion,scope,blocked,
          explicitWork,readComments});
        const pivotAnchor=(pictured || needsDiscussion) && workTitle ? {...anchor,main:workTitle} : anchor;
        const directions=[...lookups,contextSearch,...redirect({anchor:pivotAnchor,observations,blocked,missed:attempted.length>0 &&
          attempted.every(c=>c.status==='miss'),grounded:queries.some(t=>t.url),scope,readImages,
          preferCross:route.has('cross'),site,external})].filter(t=>t && allowedTask(t) &&
          !searched.has(queryKey(t.query)) && !priorQueries.has(queryKey(t.query)));
        if (directions.length) {
          alternative=true;
          const first=queries.find(t=>t.url);
          queries=[...(first?[first]:[]),...directions,...queries.filter(t=>t!==first && t.url)];
        }
      }
      // Sampling a few more candidates from the same search should not
      // crowd out another approved group or a missing visual branch.
      // Genuine links and an observed new quotation still get priority.
      if (schedule) {
        const supported=queries.filter(t=>t.url);
        const restricted=blocked && !scope.allowCross || site && restrictedHosts.has(site) && (scope.single || scope.deny);
        const noCandidate=pictured?.single && attempted.length && attempted.every(c=>c.status==='miss');
        if (emptyEditQuery && !restricted && !groups.some(group=>group.some(c=>key(c.url).startsWith("youtube:"))))
          grouped.emptyEdit(emptyEditQuery);
        const scheduled=restricted || noCandidate || pictured && observations.some(o=>o.variant) ? [] : remaining();
        const other=pictured && !noCandidate && !restricted ? queries.filter(t=>!t.url && t.query.includes(pictured.scene) &&
          !schedule.ordered.includes(t) && (!t.route || t.route!=='related')) : [];
        const candidateNames=restricted || !listening?.subject ? [] : [...coTitles].filter(([name,href])=>
          !protectedLinks.has(key(href)) && !trails.some(t=>t.query.includes(name))).slice(0,2);
        let musicQuery;
        if (candidateNames.length) {
          const titles=candidateNames.map(([name])=>'"'+name+'"');
          const lookup={kind:"scene",target:"work",query:(titles.length>1?"("+titles.join(" OR ")+")":titles[0])+
            " "+listening.subject+" 剪辑",hypothesis:"核查公开文章中与已知歌曲一起出现的曲名，仅按同一作品的配乐与评论认定。"};
          if (allowedTask(lookup) && !priorQueries.has(queryKey(lookup.query))) {
            scheduled.unshift(lookup);
            musicQuery=lookup.query;
          }
        }
        if (screen && !restricted && !onward && !stopped("https://www.bilibili.com/") &&
            !dynamicSites.has("bilibili.com") && deadlineMs-Date.now()>26000 && round<route.rounds) {
          const pick=await screen.next(round,u=>protectedLinks.has(key(u)) || rejected.has(key(u)));
          if (pick && !priorQueries.has(queryKey(pick.query))) {
            // Use one existing search slot for a short discussion term when
            // the title pair is grounded. Never send a reply or guessed name.
            if (screen.paired(pick.query) && typeof tools.defineTopic==="function" &&
                !/(?:不要|不查|不用|禁止|跳过|排除|不看|别查).{0,8}(?:全称|简称|词典|辞海|释义)/u.test(input.text)) {
              const query=definitionQuery(listening.subject);
              const lookup={kind:"scene",target:"expression",query,hypothesis:"核对简称的确切含义，避免遗漏写全称的评论。"};
              if (query && allowedTask(lookup) && !priorQueries.has(queryKey(query)) &&
                  !searched.has(queryKey(query)) && !stopped("https://chlb.cishu.com.cn/")) {
                definitionRoute=query;
                if (musicQuery && scheduled[0]?.query===musicQuery) scheduled.shift();
                scheduled.unshift(lookup);
                if (allowHistory && historicalTopic) {
                  const query=historyQuery(listening.subject);
                  const history={kind:"scene",target:"report",query,hypothesis:"从公开史料核对具体事件名，以便定位主题相关的短片。"};
                  if (query && allowedTask(history) && !priorQueries.has(queryKey(query)) && !searched.has(queryKey(query))) {
                    historyRoute=query;
                    scheduled.splice(1,0,history);
                  }
                }
              }
            }
            scheduled.unshift(pick);
          }
          if (events.length) {
            const fromEvent=screen.fromEvent(events,confirmedName);
            if (fromEvent && !priorQueries.has(queryKey(fromEvent.query))) scheduled.unshift(fromEvent);
          }
        }
        // Keep one grounded direction first. Do not let a chain of optional
        // context lookups crowd out the alternate for a genuinely empty site.
        const alternate=scheduled.indexOf(grouped?.simplerEdit);
        if (alternate>=0) {
          const [task]=scheduled.splice(alternate,1);
          if (!onward && !stopped("https://www.youtube.com/") && !dynamicSites.has("youtube.com")) {
            const historyEnd=scheduled.findIndex(t=>t.query===historyRoute)+1;
            scheduled.splice(Math.max(historyEnd,supported.length ? 0 : 1),0,task);
          }
        }
        queries=[...supported.slice(0,1),...scheduled,...supported.slice(1),...other];
        if (scheduled.length) {
          alternative=true;
          if (round===1 && (scheduled.length+Number(!!supported.length)>searchLimit() || onward))
            route.continueFromEvidence();
          sample=sample.slice(0,1);
        }
      }
      // One textual pivot must not spend the opportunity to check a more
      // distinctive caption discovered later. Both share the original cap.
      if (canReverse && !preciseImage && searched.size<route.budget.searches &&
          visits<route.budget.pages && deadlineMs-Date.now()>=15000) {
        const ranked=precise.filter(t=>t.precision && (!preciseText || t.imageHash) && allowedTask(t) &&
          !highlights.knownText(phraseKey(t.evidence)) && !protectedLinks.has(key(t.url)) &&
          ![...searched,...priorQueries].some(q=>q.includes(queryKey(t.evidence))))
          .sort((a,b)=>(b.score+(b.imageHash?20:0))-(a.score+(a.imageHash?20:0)));
        const pick=ranked[0];
        if (pick && !(site && restrictedHosts.has(site) && !scope.allowCross)) {
          const scoped=site && !excludedSearchSite(site) && !restrictedHosts.has(site) && !scope.across;
          const {score,...lookup}=pick;
          const preciseLookup={...lookup,query:(scoped?'site:'+site+' ':'')+lookup.query,
            hypothesis:lookup.partial?lookup.hypothesis:'按已读原话精准查找其他发布来源，另行核对原页。'};
          if (pick.imageHash) preciseImage=true;
          else preciseText=true;
          route.continueFromEvidence();
          if (round===3) {
            extraRound=true;
            route.budget.rounds=4;
            sample=[];
            queries=[];
          }
          const phrase=queryKey(pick.evidence);
          queries=[preciseLookup,...queries.filter(t=>!queryKey(t.query).includes(phrase))];
        }
      }
      if (sample.length && !queries.some(t=>t.url || schedule && schedule.ordered.includes(t))) queries=[];
      if (round===2 && queries.some(t=>t.url && !searched.has(queryKey(t.query)))) route.continueFromEvidence();
      if (blocked && !alternative) {
        stopReason='候选原页访问受限，未尝试绕过登录或验证。';
        break;
      }
    } else queries = route.rounds === 3 && round === 2 ? [...next.filter(t => t.url), ...queries.filter(t => t.url), ...next.filter(t => !t.url)] : next;
    if (fallback || Date.now() >= deadlineMs) break;
  }
  // Treat the catalog, submitted material and verified history as exclusions before
  // looking at newly discovered pages. A later catalog match can describe an earlier hit.
  const excluded = new Set(pastEvents);
  for (const item of results) {
    const {p,f} = item;
    item.seed = seeds.has(key(p.requestedUrl)) || seeds.has(key(p.url));
    const exact = byUrl.get(key(p.requestedUrl)) || byUrl.get(key(p.url));
    item.ids = [...new Set([exact, ...rows(f.catalogIds)].filter(id => byId.has(id)))];
    // A catalog entry for an overseas screenshot can be the lead for a new original.
    // Never let an inferred association mask that distinction or override an exact URL.
    const previouslyPublished = item.ids.some(id => {
      const c = byId.get(id);
      return !(f.relation === 'original' && f.isOriginal === true && target(p.url,f.relation) &&
        url(c.postUrl) && foreignHost.test(new URL(c.postUrl).hostname) &&
        !foreignHost.test(new URL(p.url).hostname) && within(new URL(p.url).hostname,domains(c.lookupPlatform || '', domestic)));
    });
    item.known = item.seed || exact || previouslyPublished || pastUrls.has(key(p.url)) || pastUrls.has(key(p.requestedUrl));
    if (item.known && !p.externalLead && f.isOriginal === true && f.relation !== 'repost' && target(p.url,f.relation) &&
        norm(f.eventKey)) excluded.add(norm(f.eventKey));
    for (const id of item.ids) match(id,'已收录',f.reason || '与目录链接相同');
  }
  const duplicate = new Set(), seenEvents = new Set(), emitted = new Set();
  const priorSongs=new Set(),seenSongs=new Set();
  if (listening?.otherSongs) {
    // A new post using a familiar song is not another song. Only compare
    // the work name in the original excerpt, never a search title.
    for (const name of grouped.names) priorSongs.add(name);
    for (const source of known) {
      if (!source.verified || !url(source.url)) continue;
      const body=cut(source.evidence,400).split('\n评论原文：')[0];
      const name=body && (listening.priorName(body) || (source.songName && body.replace(/[\s·]/gu,"").includes(source.songName) && source.songName));
      if (name) priorSongs.add(name);
    }
    for (const item of results) if (item.known && item.song) priorSongs.add(item.song);
  }
  const labels = {original:'溯源原帖', same_method:'同款手法', variant:'变体', repost:'转载', topic:'独立选题'};
  const supplied = [];
  const pictures = [];
  const commentPages=new Set();
  const seekingCaption=variants && (wording || /(?:新|其他|其它|别的|不同|换|改|重).{0,6}(?:配字|字幕|配文|文案|图文|说法|表达|话术)/u.test(input.text));
  for (const {p,f,seed,known,round:step,skip,comparison,surface,nonWork,extra,images,report,attributed,cited,direct,song} of results) {
    const eventKey = cut(f.eventKey,150), event = norm(eventKey), identity = key(p.url);
    if (emitted.has(identity)) continue;
    emitted.add(identity);
    const stated = quoted(p.text,f.evidence) ? cut(f.evidence,180) : '';
    // A report may quote the seed in its headline and a distinct response
    // in the article. Present the actual source-bound response, never let
    // it establish original authorship or a first-party comment.
    const response=cited?.quote || report && !seed && !known && seekingCaption && scope.reports && scope.reposts &&
      attributed.find(phrase=>p.text?.includes(phrase));
    const evidence=response || stated;
    const imageText = readImages && !skip && p.image && p.imageHash && url(p.imageUrl) &&
      imageQuote(f.imageText) && phraseKey(f.imageText).length >= 3 && cut(f.reason) ? cut(f.imageText,100) : '';
    if (site && !seed && !p.engine && !p.route && !targetPost(p.url) && !imageText && !extra.length &&
        !['same','variant'].includes(comparison?.relation) && !response && !(f.relation === 'repost' && evidence)) {
      // Keep supporting material in the check log, not in the queue of potential originals.
      checks.push({stage:'inspect', round:step, query:p.url, status:f.relation ? 'miss' : 'failed',
        reason:'非目标站作品页，仅作参考。' + (evidence || cut(p.title)), checkedAt:cut(p.checkedAt), publishedAt:cut(p.publishedAt)});
      continue;
    }
    const comment = quoted(p.comments,f.commentEvidence) && norm(cut(f.commentEvidence,180)) !== norm(evidence) ? cut(f.commentEvidence,180) : '';
    const visual = !!(rows(input.images).length && f.imageMatch === true && p.image && p.imageHash && url(p.imageUrl));
    const origin = url(f.originalUrl);
    const originUrl = origin && !protectedLinks.has(key(origin)) && key(origin) !== identity && (pagesSeen.has(key(origin)) || p.text?.includes(origin)) ? origin : '';
    const metadataOnly=/^(?:\d{4}[-年/.]\d{1,2}|发布时间|来源[：:]|转载自)/u.test(evidence) && evidence.length<64;
    if (variants && !cited && !direct && !seed && !known && !skip && !comment && !attributed.length &&
        comparison?.relation!=="variant" && !visual && (!originUrl || metadataOnly)) {
      const uncertain=f.relation==="unknown" || f.matchKind==="unknown";
      const onlyTitle=!evidence || phraseKey(p.title || f.title).includes(phraseKey(evidence));
      const listeningOnly=grouped && grouped.musicOnly(p.title || f.title,evidence);
      const weakDiscussion=(commentTask || discussionCheck) && (uncertain || report || grouped) && (onlyTitle || listeningOnly) &&
        !imageText && !extra.length && (!event || report || grouped) && !/评论|回复|留言|跟帖|弹幕/.test(evidence);
      const repeat=rows(original?.words).some(w=>phraseKey(w).length>=4 &&
        [p.title,evidence,p.text].some(line=>phraseKey(line).includes(phraseKey(w))));
      const old=highlights ? highlights.knownText : tracker.known;
      const markOnly=seekingCaption && !evidence && !extra.length && imageText &&
        phraseKey(imageText).length<=5 && !f.reviewStatus && comparison?.relation==="different";
      const weakCaption=report && (markOnly || (f.captionCandidate || (seekingCaption && (repeat || metadataOnly))) &&
        ![...extra,{imageText,reviewStatus:f.reviewStatus}].some(pic=>freshCaption(pic,old)));
      if (weakDiscussion || weakCaption) {
        check("inspect",p.url,weakDiscussion && p.commentStatus==="restricted"?"restricted":"miss",weakDiscussion ?
          "只有标题或作品信息，未见可对应到这条作品的评论原话。" :
          "报道涉及同一事件，未取得可区分的新配字或对应改图证据。",p.engine);
        continue;
      }
    }
    const s = {url:p.url, title:cut(p.title) || cut(f.title) || '查看原页', platform:cut(p.source) || new URL(p.url).hostname,
      publishedAt:cut(p.publishedAt), checkedAt:cut(p.checkedAt) || new Date().toISOString(), eventKey,
      relation:labels[f.relation] || '待判定', reason:cut(f.reason), evidence:[evidence,comment && '评论原文：'+comment].filter(Boolean).join('\n'),
      verified:false,kind:'pending'};
    if (f.matchKind) s.matchKind = cut(f.matchKind,20);
    if (comment && evidence) commentPages.add(p.url);
    if (comment && evidence && song && listening?.otherSongs) {
      s.songName=song;
      if (Number.isSafeInteger(p.duration) && p.duration>0) s.duration=p.duration;
      if (p.musicCard) s.musicSource=p.musicCard.source==="credit"?"credit":"platform";
      if (!s.title.replace(/[\s·]/gu,"").includes(song)) s.title=song+" · "+s.title;
    }
    if (surface) s.surface=cut(surface,20);
    if (p.engine) s.engine = p.engine;
    if (p.previewUrl && !p.image) s.previewUrl = p.previewUrl;
    if (f.matchKind === 'scene' && f.relation === 'same_method') s.relation = '评论互动同款';
    if (f.matchKind === 'scene' && f.relation === 'topic') s.relation = '传播场景选题';
    if (f.matchKind === 'variant' && f.relation === 'variant') s.relation = '风险新表现';
    if (originUrl) s.originUrl = originUrl;
    if (p.contentHash) s.contentHash = cut(p.contentHash,80);
    if (p.image && p.imageHash && url(p.imageUrl)) {
      s.imageUrl = url(p.imageUrl);
      s.imageHash = cut(p.imageHash,80);
      if (reviewStatus(f.reviewStatus)) s.reviewStatus=f.reviewStatus;
      if (imageText) {
        s.imageText = imageText;
        s.evidence = [s.evidence,'原页配图文字（待人工复查）'+imageText].filter(Boolean).join('\n');
      }
      if (comparison) s.imageComparison = comparison;
      if (!variants || imageText || visual || comparison || p.engine || extra.length) {
        const score = (visual ? 4 : 0) + (imageText ? 3 : 0) + (comparison?.relation==='variant' ? 2 : 0);
        pictures.push({source:s,bytes:p.image,score,extra});
      }
    }
    const needsComment = !!listening || requireComments || surface==='comment' ||
      (f.matchKind === 'scene' && f.relation === 'same_method' && commentTask);
    const sameImage = samePicture(s,[...knownPictures,...sources]);
    let missing = '';
    if (skip) missing = skip;
    else if (!f.relation) missing = '未能完成这条原页的评估';
    else if (f.captionCandidate) missing = f.reason;
    else if (nonWork) missing = '未确认这是独立发布的作品或互动原页，保留供复核。';
    else if (p.externalLead) missing = '站外线索，不能据此认定目标平台的原帖或新增样本。';
    else if (intent==='exact' && ![evidence,comment].some(q=>q && norm(q).includes(norm(exactQuery))))
      missing = '未在核对过的原文或评论中看到完整指定短语。';
    else if (!consistent(f,commentTask)) missing = '关联类型不一致，尚不能证明是同款、变体或独立选题';
    else if (imageText && (!evidence || f.relation === 'unknown')) missing =
      (site && !targetPost(p.url) ? '站外配图。' : '')+'图中文字尚未核对原帖，不能单独证明作品来源。';
    else if (!evidence || !s.reason || !event) missing = '缺少原页逐字引文、关联依据或事件标识';
    else if (needsComment && !comment) missing = '未在可见评论中核实互动原话';
    else if (requireImages && !visual) missing = p.imageReason || '未取得并核对与种子图匹配的正文配图';
    else if (!target(p.url,f.relation,userSeeds.has(key(p.requestedUrl)))) missing = '该页面不属于目标平台的独立作品页，不能认定为原帖';
    else if (!Object.hasOwn(labels,f.relation)) missing = '该页与调查目标的关联未核实';
    else if (f.isOriginal !== true || (origin && key(origin) !== identity)) missing = '原发身份尚未核实';
    if (seed) {
      s.kind = 'seed';
      // The broader admission test for variants cannot authenticate an
      // off-platform repost as the catalog seed's missing original.
      s.originalSeed = !snapshotOnly && !missing && f.relation !== 'repost' &&
        target(p.url,'original',userSeeds.has(key(p.requestedUrl)));
      const revisited = revisit && key(revisit) === key(p.requestedUrl);
      if (revisited || userSeeds.has(key(p.requestedUrl)) || userSeeds.has(identity)) {
        // A supplied page can answer a factual question even when it is a repost.
        // Never use a fallback excerpt to prove original authorship or a new find.
        if (!evidence) s.evidence = ['原页开头：' + cut(p.text,180),s.evidence].filter(Boolean).join('\n');
        supplied.push({title:s.title, evidence:s.evidence,revisited,
          reason:!skip && evidence && (!needsComment || comment) && (!requireImages || visual) && s.reason || missing});
      }
      seeds.delete(key(p.requestedUrl));
      seeds.delete(identity);
      s.reason = [missing || s.reason,revisited ? '此前核查过的页面，不计新增' : '已提供，不计新增'].join('。');
    } else if (sourceOnly) {
      s.kind='seed';
      s.relation='来源核对';
      s.reason='仅用于核对本次收录判断，不计新增。';
    } else if (f.relation === 'repost' && evidence && consistent(f,commentTask)) {
      const mirror=articleMirror(s,sources);
      if (mirror) {
        s.kind='duplicate';
        s.relation='同一文章的不同页面';
        s.reason='同站点移动版和桌面版文章路径与标题一致，仅计一次转载。';
        s.originUrl=mirror.url;
      } else s.kind = 'repost';
    } else if (song && !missing && (priorSongs.has(song) || seenSongs.has(song))) {
      s.kind='duplicate';
      s.relation=priorSongs.has(song)?'已知曲目':'同一曲目';
      s.reason='《'+song+'》'+(priorSongs.has(song)?'已在已有线索里出现':'本轮已核对过')+'，不同视频或版本不另计为新增歌曲。';
    } else if (sameImage) {
      s.kind='duplicate';
      s.relation='同图重复传播';
      s.originUrl=sameImage.url;
      s.reason='原页主体配图文件与已有样本相同，且引文或图中文字一致，不重复计数。';
    } else if (known || excluded.has(event) || seenEvents.has(event) || (p.contentHash && duplicate.has(p.contentHash))) {
      s.kind = 'duplicate';
      s.reason = '已提供、已收录或同一事件重复出现，不计新增。' + s.reason;
    } else if (missing) {
      s.reason = missing;
    } else {
      // Deduplicate within this run, even when the current catalog cannot be confirmed.
      seenEvents.add(event);
      if (p.contentHash) duplicate.add(p.contentHash);
      if (snapshotOnly) {
        s.reason = '待对照最新目录复核。' + s.reason;
      } else if (f.relation === 'topic') {
        s.kind = 'topic';
        topics.push({url:s.url,title:s.title,reason:s.reason,evidence:s.evidence,eventKey});
      } else if (['original','same_method','variant'].includes(f.relation)) {
        s.kind = f.relation === 'original' ? 'trace' : 'original';
        s.verified = true;
      }
      if (listening?.otherSongs && song && (s.verified || s.kind==='topic')) seenSongs.add(song);
    }
    if ((snapshotOnly && ['original','topic'].includes(f.relation)) ||
        (s.kind === 'pending' && (nonWork || f.matchKind) && missing)) s.relation = '待复核';
    let status = 'hit';
    if (!f.relation) status = 'failed';
    else if (s.kind === 'pending' || (seed && missing && f.relation !== 'repost')) {
      status = (needsComment && !cut(p.comments)) || (requireImages && !p.image) ? 'restricted' : 'miss';
    }
    if (p.externalLead && s.kind==='pending') s.relation='站外参考';
    if (response && ['pending','repost'].includes(s.kind))
      s.reason='报道转述了同一事件中的不同表达，尚未核实原帖。';
    if (cited && s.kind==='pending') {
      s.relation='报道旁证';
      s.title='《'+cited.name+'》的评论转述';
      s.reason=f.reason;
      status='miss';
    }
    if (direct && s.kind==='pending') {
      s.relation='作品可读，评论待核';
      s.title='《'+direct.name+'》相关作品';
      s.reason=f.reason;
      status=p.commentStatus==='restricted' ? 'restricted' : 'miss';
    }
    checks.push({stage:'inspect', round:step, query:p.url, status, reason:s.reason,...(p.engine ? {engine:p.engine}:{})});
    sources.push(s);
    if (highlights && !cited && !direct && !skip && f.relation && cut(f.reason) && !['tool','chat','profile'].includes(surface) &&
        !protectedLinks.has(identity) && !rejected.has(identity) && publicCandidate(s.url)) {
      const context=expressions.sameEvent(p) || f.captionCandidate ||
        (comparison?.relation==='variant' && !!event && !!evidence);
      highlights.add(s,{p,f,evidence,comment,context,images,report,attributed});
    }
  }
  for (const [identity,entry] of [...entrances].slice(0,2)) {
    if (protectedLinks.has(identity) || emitted.has(identity) || sources.some(s=>key(s.url)===identity)) continue;
    sources.push({kind:'pending',verified:false,url:entry.url,title:'《'+entry.name+'》相关作品入口',
      relation:'公开索引待核',reason:'公开索引显示相关作品和评论线索，原页受限，未核实配乐或同页评论。',evidence:''});
  }
  allocatePictures(pictures,highlights?.imageScores);
  const featured=highlights ? highlights.finish(sources) : [];
  if (!auto || investigateWeb) sources.push(...seeds.values());
  if (investigateWeb && reference?.related && !matches.has(reference.related.id)) {
    match(reference.related.id,'目录话术对照','标题同含“' + reference.related.shared + '”，仅作表达对照');
  }
  const count = kind => sources.filter(s => s.kind === kind).length;
  const stats = {rounds:round, searches:searched.size, traced:count('trace'), verified:count('original'), reposts:count('repost'), duplicates:count('duplicate'),
    pending:count('pending'), topics:topics.length, matches:matches.size};
  const inspected = checks.filter(c => c.stage === 'inspect');
  const searches = checks.filter(c => c.stage === 'search');
  const attempted = inspected.length ? inspected : searches;
  const searchFailed = searches.length > 0 && searches.every(c => c.status === 'failed');
  const failed = investigateWeb && ((searchFailed && !stats.verified && !stats.traced && !stats.topics) ||
    (attempted.length > 0 && attempted.every(c => c.status === 'failed')));
  const lines = [];
  for (const s of supplied) {
    lines.push((s.revisited ? '**重新核对原页 · ' : '**你提供的页面 · ') +
      plain(s.title) + '**\n\n' + plain(s.reason) + '\n\n> ' + plain(s.evidence));
  }
  if (!investigateWeb) {
    const answer = cut(plan.summary,12000);
    if (auto && !needsSearch && openVariants(input) && directLookup.test(norm(input.text).replace(/[。？?！!，,:：]/g,'')))
      lines.push('**本轮没有执行检索，尚未核查其他样本。**');
    if (answer) lines.push(answer);
    if (!auto || needsSearch) lines.push('本次未联网，无法核对公开原页。');
    if (!lines.length) lines.push('未取得完整答复，请稍后重试。');
  } else if (failed) {
    lines.push((searchFailed ? '本轮公开检索全部执行失败' : '本轮调查执行失败') + '，暂时无法判断是否有新增样本。');
  } else {
    const verified = sources.filter(s => s.verified || s.kind === 'topic');
    const counts = [[stats.traced,'条溯源原帖'],[stats.verified,'条新增独立样本'],[stats.topics,'个可单独跟进的选题']]
      .filter(([n]) => n).map(([n,name]) => n + ' ' + name);
    const limited = checks.some(c => c.status === 'restricted');
    const incomplete = checks.some(c => c.status === 'failed' && c.stage !== 'plan');
    if (counts.length) lines.push('这次找到 **' + counts.join('、') + '**。');
    else if (site && !hasTargetResult && !inspected.some(c => url(c.query) && targetPost(c.query)) &&
        searches.some(c => c.status === 'hit' || c.status === 'miss')) {
      lines.push('公开网页搜索未找到 ' + site + ' 的作品链接，无法据此判断平台内是否存在原帖。');
    }
    else if (!supplied.length || searches.length) {
      if (sources.some(s => s.originalSeed)) lines.push('已核对你提供的原页，暂未核实新的独立样本。');
      else if (attempted.length && attempted.every(c => c.status === 'restricted')) lines.push('这次可查的来源都受限，暂时无法确认是否有新样本。');
      else lines.push('暂未核实新的原帖或独立样本。');
    }
    for (const s of verified) {
      const excerpt = plain(s.evidence);
      lines.push('**' + s.relation + ' · ' + plain(s.title) + '**\n\n' + plain(s.reason) +
        (excerpt ? '\n\n> ' + excerpt : ''));
    }
    if (discovery && topicOnly) lines.push('有 ' + topicOnly + ' 个原页仅题材相似，缺少相应手法或互动证据，未计入新增。');
    if (discovery && !verified.length && !snapshotOnly && !featured.length) {
      const pending = sources.find(s => s.kind === 'pending' && s.imageText) ||
        sources.find(s => s.kind === 'pending' && s.evidence);
      if (pending) lines.push('**待复核 · ' + plain(pending.title) + '**\n\n' + plain(pending.reason) +
        '\n\n> ' + plain(pending.evidence));
    }
    const details = [[stats.reposts,'条转载'],[stats.duplicates,'条已收录或重复'],[stats.pending,'条待复核']]
      .filter(([n]) => n).map(([n,name]) => n + ' ' + name);
    if (details.length) lines.push('本轮共记录 ' + details.join('、') + '，均未计入新增。');
    if (limited && !attempted.every(c => c.status === 'restricted')) lines.push('部分来源访问受限，未能核完。');
    if (incomplete) lines.push('部分检索或核查执行失败，详情见检索记录。');
  }
  if (investigateWeb && modelWarning) lines.unshift(modelWarning);
  if (investigateWeb && wording) {
    if (fallback) lines.push('模型未能给出完整检索计划，本轮使用目录中的场景和引文作为检索依据。');
    const terms = stats.verified ? [] : [...plannedTerms,...searches.filter(c => !c.engine && c.status !== 'restricted').map(c => c.query)];
    const groundedTerms = new Set(trails.filter(t=>t.url && t.evidence).map(t=>phraseKey(t.evidence)));
    const notes = wordingNotes(reference,terms.filter(t=>!groundedTerms.has(phraseKey(t.replace(/\bsite:[\w.-]+/ig,'')))));
    if (reference?.related && !stats.verified) lines.unshift(notes.shift());
    lines.push(...notes);
  }
  if (snapshotOnly) lines.unshift('本次无法确认目录当前版本，仅参考发布时的目录快照，结果不计新增。');
  const discussionTitle=workTitle && needsDiscussion && site==='douyin.com' && !excludedHost(site);
  const station=variants && {
    works:grouped ? grouped.names.filter(n=>searches.some(c=>!c.engine && ['hit','miss'].includes(c.status) &&
      c.query.includes('"'+n+'"'))) : [],
    scenes:pictured && searches.some(c=>!c.engine && ['hit','miss'].includes(c.status) && c.query.includes(pictured.scene))
      ? [pictured.scene] : [],
    allowDouyin:!site && !singlePlatform && !scope.deny && !excludedHost('douyin.com') && !stats.verified && !stats.traced &&
      !namedSites.length && (!stationHosts.length || stationHosts.includes('douyin.com')) && commentTask &&
      /短视频|短片|视频配乐|视频原声/.test(input.text) && /评论|留言|回复|跟帖/.test(input.text)
  };
  const precisionQuery=site==='douyin.com' && trails.findLast(t=>t.precision &&
    !protectedLinks.has(key(t.url)) && !rejected.has(key(t.url)) &&
    searches.some(c=>c.query===t.query && (c.status==='hit' || c.status==='miss')))?.evidence;
  const task = !publicOnly && (exactTask || investigateWeb && !sourceOnly && !excludedHost(site) && intent!=='exact' && browserTask({input,site,checks:checks.filter(c=>
    c.stage!=='search' || !c.engine && !['report','retelling'].includes(c.route) && (!grouped || ['hit','miss'].includes(c.status)) &&
      (!discussionTitle || trails.some(t=>t.query===c.query && t.url && t.evidence))),skipComments,
    ...(variants?{mode:'explore',precisionQuery,station}:{}),
    seed:grouped ? null : discussionTitle ? {platform:'抖音',scene:workTitle} : ids.size === 1 ? catalogWording(byId.get([...ids][0])) : null,
    rejected:link=>rejected.has(key(link)) || protectedLinks.has(key(link))}));
  if (task && !preparedExact) {
    if (variants && !noImages) route.apply('covers');
    if (variants && !skipComments) route.apply('comments');
    route.record('browser',round,'已准备站内核查，需由你启动。',{query:task.query});
  }
  if (Date.now()>=deadlineMs) stopReason='达到调查时限，保留已经读到的证据。';
  else if (!stopReason && failed) stopReason='检索或核查执行失败，暂不能判断有无新样本。';
  else if (!stopReason && (searched.size>=route.budget.searches || round>=route.budget.rounds)) stopReason='已达到本次调查预算。';
  else if (!stopReason) stopReason=task?'未发现更多可追查的公开线索，已准备站内核查。':'没有新的原页证据或可执行的检索方向。';
  const wordingLeads = variants && !snapshotOnly ? tracker.articles : [];
  const commentLeads = variants && !snapshotOnly ? tracker.comments : [];
  const reusable = variants && !snapshotOnly ? expressions.retained(sources) : [];
  if (featured.length) lines.unshift(highlightSummary(featured,sources,plain));
  else if (commentLeads.length) lines.unshift('在已读原页的评论里看到「'+plain(commentLeads[0].phrases[0])+'」。这条表达仍待复核，不单独计为新事件。');
  let final;
  const canWrite=typeof tools.finalize==='function';
  if (isDecision) {
    await progress('conclude','正在核对材料和收录依据…');
    const pages=results.filter(({p,f,skip})=>!skip && !protectedLinks.has(key(p.url)) &&
      (userSeeds.has(key(p.requestedUrl)) || (sourceOnly && f.relation==='original' &&
        f.isOriginal && targetPost(p.url) && quoted(p.text,f.evidence))))
      .map(({p})=>({...p,domestic:within(new URL(p.url).hostname,domesticDomains) && postPage(p.url)}));
    const duplicate=allowCatalog && !snapshotOnly && !input.catalogUnavailable &&
      submitted.length===1 && !rows(input.images).length && byUrl.has(key(submitted[0]));
    final=await adjudicate({input,objective,pages,duplicate,call,check,available:canWrite,
      restricted:attempted.some(c=>c.status==='restricted'),failed,searched:searched.size>0});
    if (!sourceOnly && investigateWeb && !preparedExact) final.text+='\n\n'+lines.join('\n\n');
    if (preparedExact) final.text+='\n\n'+(task ? '已另外准备原句检索，尚未执行。' : '未能准备安全的原句检索。');
  } else if (enabled && !featured.length && canWrite && !failed && !snapshotOnly &&
      (sources.length || !task) && Date.now()+2500<deadlineMs) {
    // An unstarted local task with no source excerpts has nothing to rank.
    // Keep the factual access summary and the hand-off instead of asking
    // the model to pick quotes from an empty list.
    await progress('conclude','正在根据核实的材料整理答复…');
    final=await summarize({input,call,sources,stats,checks,check});
  }
  const hops=paths && paths.finish(checks,sources);
  const review=methods.length && (investigateWeb || isDecision || methods.includes("wording"))
    ? assessGuidance(methods,{decision:final?.decision,sources,checks,comments:commentPages}) : undefined;
  const toolUse=router.report();
  const reply={role:'reply', kind:!final && (failed || (!investigateWeb && auto && !needsSearch && !cut(plan.summary))) ? 'error' : 'reply',
    ...(toolUse ? {toolUse} : {}),
    ...(review?{guidance:review}:{}),
    ...(wordingLeads.length ? {wordingLeads} : {}),
    ...(commentLeads.length ? {commentLeads} : {}),
    ...(variants ? {highlights:featured} : {}),
    ...(reusable.length ? {expressionLeads:reusable} : {}),
    ...(enabled ? {investigation:{...route.finish(round,stopReason),...(initialPlan.length?{plan:initialPlan}:{}),
      ...(hops?.length?{hops}:{})}} : {}),
    ...(task ? {browserTask:task} : {}),
    text:lines.join('\n\n'), ...final, needsSearch, searchUsed:searched.size > 0, focus:cut(focus), criteria, exclusions,
    discovery, targetPlatforms, trails, sources, checks, topics, matches:[...matches.values()], stats};
  const debrief=reviewRun(reply,input,{candidates:publicCandidates.size,emptySearches,commentTask,requireImages,
    correction:advice?.action,applied});
  if (debrief) reply.debrief=debrief;
  return reply;
}
module.exports = {investigate, links};
