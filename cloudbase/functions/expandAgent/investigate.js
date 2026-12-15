"use strict";

const rows = v => Array.isArray(v) ? v.filter(Boolean) : [];
const cut = (v, n = 300) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const norm = v => cut(v, 12000).normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
const strings = v => rows(v).slice(0, 10).map(x => cut(x, 200)).filter(Boolean);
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
  if (/^(x|twitter)\.com$/.test(host) && /\/status\/\d+/.test(path)) return 'x:' + path.match(/\/status\/(\d+)/)[1];
  if (host === 'xiaohongshu.com' && /^\/(explore|discovery\/item)\//.test(path)) return 'xhs:' + path.split('/').pop();
  if (/^(m\.)?weibo\.com$/.test(host) && /^\/(\d+|status)\/[a-zA-Z0-9]+$/.test(path)) return 'weibo:' + path.split('/').pop();
  for (const k of [...u.searchParams.keys()]) if (/^(utm_.+|spm|from|share_source|fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return host + path + u.search;
}
function links(text) {
  return (cut(text, 4000).match(/https?:\/\/[^\s<>"「」【】、，。！？；（）]+/gi) || []).map(x => url(x.replace(/[),.]+$/, ''))).filter(Boolean);
}
const platforms = [
  [/小红书|xiaohongshu/i, 'xiaohongshu.com'],
  [/微博|weibo/i, 'weibo.com', 'weibo.cn'],
  [/抖音|douyin/i, 'douyin.com', 'iesdouyin.com'],
  [/快手|kuaishou/i, 'kuaishou.com'], [/哔哩哔哩|B站|bilibili/i, 'bilibili.com'],
  [/微信|wechat/i, 'weixin.qq.com'], [/贴吧/, 'tieba.baidu.com'], [/知乎|zhihu/i, 'zhihu.com'],
  [/虎扑/, 'hupu.com'], [/微店/, 'weidian.com'], [/v2ex/i, 'v2ex.com']
];
const foreignHost = /(^|\.)(?:(?:x|twitter|facebook|instagram|reddit|youtube|threads)\.com|threads\.net|t\.me|telegram\.org)$/;
function targetCheck(targets) {
  const wanted = targets.join(" ");
  const domains = platforms.filter(([pattern]) => pattern.test(wanted)).flatMap(([, ...hosts]) => hosts);
  return link => {
    const host = new URL(link).hostname;
    if (domains.length) return domains.some(domain => host === domain || host.endsWith("." + domain));
    return !/境内/.test(wanted) || !foreignHost.test(host);
  };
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

async function investigate({ input, history = [], catalog = [], skills = [], tools, onProgress = () => {}, deadlineMs = Date.now()+205000 }) {
  const checks = [], sources = [], topics = [], matches = new Map(), pagesSeen = new Set(), searched = new Set();
  const seeds = new Map(), byId = new Map(catalog.map(c => [c.id,c])), byUrl = new Map();
  const previous = history.flatMap(m => [...rows(m.sources), ...rows(m.topics).map(t => ({...t, kind:'topic'}))]);
  const known = previous.filter(s => s.verified || ['seed','topic'].includes(s.kind));
  const pastUrls = new Set([...known.map(s => key(s.url)), ...history.filter(m => ['user','member'].includes(m.role)).flatMap(m => links(m.text || m.body).map(key))].filter(Boolean));
  const pastEvents = new Set(known.filter(s => s.kind !== 'seed' || s.originalSeed)
    .map(s => norm(s.eventKey)).filter(Boolean));
  const ids = new Set([...rows(input.clueIds), ...(cut(input.text,4000).toUpperCase().match(/\b(?:RAD|DOM)-\d+\b/g) || [])]);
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
  for (const link of [...links(input.text), ...[...ids].map(id => byId.get(id)?.postUrl)]) {
    if (url(link)) seeds.set(key(link), {url:url(link), kind:'seed', title:'已提供的链接', verified:false});
  }
  let round = 0;
  const check = (stage, query, status, reason) => checks.push({stage, round, query:cut(query,2000), status, reason:cut(reason)});
  const progress = (stage,message) => onProgress({stage,round,message});
  async function call(name, args) {
    let timer;
    try {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) throw Error();
      return await Promise.race([tools[name](args),new Promise((_,reject) => {timer = setTimeout(reject,remaining);})]);
    } catch { return {status:'failed', reason:Date.now() >= deadlineMs ? '已达到调查时限' : '工具执行失败'}; }
    finally { clearTimeout(timer); }
  }
  // A URL in a draft or a quotation is not permission to load it. Only explicit
  // legacy searches prefetch seeds. Auto mode asks the planner before any visit.
  const auto = input.autoSearch === true;
  const prefetched = new Map(), seedPages = [];
  if (!auto && input.web && seeds.size) {
    await progress('seed', '正在读取提供的原页和公开评论…');
    const pages = await batch([...seeds.values()].slice(0, 3), async candidate => {
      const page = await call('inspect', {url:candidate.url, candidate, requireImages:!!input.images?.length});
      prefetched.set(key(candidate.url),page);
      return page;
    });
    for (const p of pages) if (p?.status === 'ok' && p.text) seedPages.push({
      url:p.url, title:cut(p.title), text:cut(p.text,2500), comments:cut(p.comments,1200)
    });
  }
  await progress('plan', auto ? '正在阅读你的问题…' : '正在理解线索、核对目录和制定检索计划…');
  const context = {input, history, skills, seedPages};
  const hint = [input.text,...history.slice(-3).map(m => m.text || m.body), ...[...ids].map(id => byId.get(id)?.title),
    ...seedPages.map(p => p.title + ' ' + cut(p.text, 300))].join(' ');
  const plan = await call('plan',{...context, catalog:relevant(catalog,ids,hint)});
  if (!Array.isArray(plan?.queries) || (auto ? typeof plan.needsSearch !== 'boolean' : !plan.focus)) {
    return {role:'reply', kind:'error', text:'这次没能取得完整的模型回复，请稍后重试。',
      checks:[{status:'failed',stage:'plan',query:'理解请求',reason:'未取得完整的模型回复'}],
      sources:[], topics, matches:[...matches.values()]};
  }
  const needsSearch = auto ? plan.needsSearch : input.web === true;
  const investigateWeb = input.web === true && needsSearch;
  const {focus,requireImages} = plan;
  const requireComments = plan.requireComments || /(?:必须|只查|核实|核对|查一下|看一下|看)评论区/.test(input.text);
  const criteria = strings(plan.criteria), exclusions = strings(plan.exclusions), targetPlatforms = strings(plan.targetPlatforms);
  for (const m of rows(plan.matches)) match(m.id,m.relation,m.reason);
  let queries = strings(plan.queries);
  const results = [];
  while (investigateWeb && round < 2) {
    const todo = [];
    for (const q of queries) {
      if (searched.has(norm(q))) continue;
      searched.add(norm(q));
      todo.push(q);
      if (todo.length === (round ? 2 : 3)) break;
    }
    if (!todo.length && round) break;
    round++;
    if (!todo.length && !seeds.size) {
      check('search','检索计划','failed','没有可执行的检索式或原页');
      break;
    }
    if (todo.length) await progress('search', round === 1 ? '正在搜索公开来源…' : '正在换一组关键词继续查找…');
    const groups = await batch(todo, async query => {
      const res = await call('search',{query, round, focus});
      if (res?.status !== 'ok' || !Array.isArray(res.results)) {
        check('search',query,res?.status === 'restricted' ? 'restricted' : 'failed',res?.reason || '未完成检索');
        return [];
      }
      const candidates = res.results.filter(r => url(r?.url));
      check('search',query,candidates.length ? 'hit' : res.results.length ? 'failed' : 'miss',
        candidates.length ? '返回 ' + candidates.length + ' 个候选链接，须另核原页' : res.results.length ? '没有有效链接' : '已检索，未找到候选');
      return candidates;
    });
    // Round-robin across searches so one broad search cannot consume the entire page budget.
    const queue = round === 1 ? [...seeds.values()] : [];
    for (let i=0; i<10; i++) for (const g of groups) if (g[i]) queue.push(g[i]);
    const selected = [];
    for (const c of queue) {
      if (pagesSeen.has(key(c.url))) continue;
      pagesSeen.add(key(c.url));
      selected.push(c);
      if (selected.length >= (round === 1 ? 5 : 3)) break;
    }
    if (selected.length) await progress('inspect','正在核对 ' + selected.length + ' 个公开页面…');
    const inspected = await batch(selected, async candidate => {
      const page = prefetched.get(key(candidate.url)) ||
        await call('inspect',{url:candidate.url, candidate, focus, requireImages});
      const final = url(page?.url || candidate.url);
      if (page?.status !== 'ok' || !final || !cut(page.text)) {
        const reason = cut(page?.reason) || '无法读取可核实的正文';
        check('inspect',candidate.url,page?.status === 'restricted' ? 'restricted' : 'failed',reason);
        const s = seeds.get(key(candidate.url));
        if (s) s.reason = reason;
        else sources.push({kind:'pending', verified:false, url:candidate.url, title:cut(candidate.title) || '候选页面', reason});
        return null;
      }
      pagesSeen.add(key(final));
      return {...page,url:final,requestedUrl:candidate.url};
    });
    const pages = inspected.filter(Boolean);
    if (!pages.length && (round === 2 || Date.now() >= deadlineMs)) break;
    await progress('assess',pages.length ? '正在比对原文和来源…' : '正在检查还有哪些查找方向…');
    const clues = [hint,focus,...criteria,...pages.map(p => p.title + ' ' + cut(p.text,160))].join(' ');
    const decision = await call('assess',{...context,focus,criteria,exclusions,targetPlatforms,requireImages,requireComments,
      round,pages,checks,catalog:relevant(catalog,ids,clues),previousFindings:[...previous,...results.map(r => r.f)]});
    if (!Array.isArray(decision?.findings)) check('assess','评估候选','failed',decision?.reason || '评估结果不完整');
    for (const p of pages) {
      const f = rows(decision?.findings).find(item => item.url === p.url) || {};
      if (f.relation === 'unrelated') {
        check('inspect',p.url,'miss',f.reason || '原页与关注点不符');
        continue;
      }
      results.push({p,f,round});
    }
    queries = strings(decision?.queries);
    if (Date.now() >= deadlineMs) break;
  }
  // Treat the catalog, submitted material and verified history as exclusions before
  // looking at newly discovered pages. A later catalog match can describe an earlier hit.
  const excluded = new Set(pastEvents);
  const target = targetCheck(targetPlatforms.length ? targetPlatforms : [...ids].map(id => byId.get(id)?.lookupPlatform));
  for (const item of results) {
    const {p,f} = item;
    item.seed = seeds.has(key(p.requestedUrl)) || seeds.has(key(p.url));
    const exact = byUrl.get(key(p.requestedUrl)) || byUrl.get(key(p.url));
    item.ids = [...new Set([exact, ...rows(f.catalogIds)].filter(id => byId.has(id)))];
    // A catalog entry for an overseas screenshot can be the lead for a new original.
    // Never let an inferred association mask that distinction or override an exact URL.
    const previouslyPublished = item.ids.some(id => {
      const c = byId.get(id);
      return !(f.relation === 'original' && f.isOriginal === true && target(p.url) &&
        url(c.postUrl) && foreignHost.test(new URL(c.postUrl).hostname) &&
        !foreignHost.test(new URL(p.url).hostname) && targetCheck([c.lookupPlatform])(p.url));
    });
    item.known = item.seed || exact || previouslyPublished || pastUrls.has(key(p.url)) || pastUrls.has(key(p.requestedUrl));
    if (item.known && f.isOriginal === true && f.relation !== 'repost' && target(p.url) &&
        norm(f.eventKey)) excluded.add(norm(f.eventKey));
    for (const id of item.ids) match(id,'已收录',f.reason || '与目录链接相同');
  }
  const duplicate = new Set(), seenEvents = new Set(), emitted = new Set();
  const labels = {original:'溯源原帖', same_method:'同款手法', variant:'变体', repost:'转载', topic:'独立选题'};
  const quoted = (text, quote) => cut(quote, 180).length >= 2 &&
    cut(text, 12000).replace(/\s+/g,' ').includes(cut(quote, 180).replace(/\s+/g,' '));
  let savedImages = 0;
  for (const {p,f,seed,known,round:step} of results) {
    const eventKey = cut(f.eventKey,150), event = norm(eventKey), identity = key(p.url);
    if (emitted.has(identity)) continue;
    emitted.add(identity);
    const evidence = quoted(p.text,f.evidence) ? cut(f.evidence,180) : '';
    const comment = quoted(p.comments,f.commentEvidence) ? cut(f.commentEvidence,180) : '';
    const visual = !!(rows(input.images).length && f.imageMatch === true && p.image && p.imageHash && url(p.imageUrl));
    const origin = url(f.originalUrl);
    const originUrl = origin && key(origin) !== identity && (pagesSeen.has(key(origin)) || p.text.includes(origin)) ? origin : '';
    const s = {url:p.url, title:cut(p.title) || cut(f.title) || '查看原页', platform:cut(p.source) || new URL(p.url).hostname,
      publishedAt:cut(p.publishedAt), checkedAt:cut(p.checkedAt) || new Date().toISOString(), eventKey,
      relation:labels[f.relation] || '待判定', reason:cut(f.reason), evidence:[evidence,comment && '评论原文：'+comment].filter(Boolean).join('\n'),
      verified:false,kind:'pending'};
    if (originUrl) s.originUrl = originUrl;
    if (p.contentHash) s.contentHash = cut(p.contentHash,80);
    if (p.image && p.imageHash && url(p.imageUrl)) {
      s.imageUrl = url(p.imageUrl);
      s.imageHash = cut(p.imageHash,80);
      if (savedImages++ < 3) s.evidenceImage = p.image;
    }
    let missing = '';
    if (!f.relation) missing = '未能完成这条原页的评估';
    else if (!evidence || !s.reason || !event) missing = '缺少原页逐字引文、关联依据或事件标识';
    else if (requireComments && !comment) missing = '未在可见评论中核实互动原话';
    else if (requireImages && !visual) missing = p.imageReason || '未取得并核对与种子图匹配的正文配图';
    else if (!target(p.url)) missing = '来源不属于本次待核实的目标平台，不能作为其原帖';
    else if (f.isOriginal !== true || (origin && key(origin) !== identity)) missing = '原发身份尚未核实';
    if (seed) {
      s.kind = 'seed';
      s.originalSeed = !missing && f.relation !== 'repost';
      seeds.delete(key(p.requestedUrl));
      seeds.delete(identity);
      s.reason = [missing || s.reason,'已提供，不计新增'].join('。');
    } else if (f.relation === 'repost' && evidence) {
      s.kind = 'repost';
    } else if (known || excluded.has(event) || seenEvents.has(event) || (p.contentHash && duplicate.has(p.contentHash))) {
      s.kind = 'duplicate';
      s.reason = '已提供、已收录或同一事件重复出现，不计新增。' + s.reason;
    } else if (missing) {
      s.reason = missing;
    } else if (f.relation === 'topic') {
      s.kind = 'topic';
      topics.push({url:s.url,title:s.title,reason:s.reason,evidence:s.evidence,eventKey});
    } else if (['original','same_method','variant'].includes(f.relation)) {
      s.kind = f.relation === 'original' ? 'trace' : 'original';
      s.verified = true;
    }
    if (s.verified || s.kind === 'topic') {
      seenEvents.add(event);
      if (p.contentHash) duplicate.add(p.contentHash);
    }
    let status = 'hit';
    if (!f.relation) status = 'failed';
    else if (s.kind === 'pending' || (seed && missing && f.relation !== 'repost')) {
      status = (requireComments && !cut(p.comments)) || (requireImages && !p.image) ? 'restricted' : 'miss';
    }
    checks.push({stage:'inspect', round:step, query:p.url, status, reason:s.reason});
    sources.push(s);
  }
  if (!auto || investigateWeb) sources.push(...seeds.values());
  const count = kind => sources.filter(s => s.kind === kind).length;
  const stats = {rounds:round, searches:searched.size, traced:count('trace'), verified:count('original'), reposts:count('repost'), duplicates:count('duplicate'),
    pending:count('pending'), topics:topics.length, matches:matches.size};
  const inspected = checks.filter(c => c.stage === 'inspect');
  const attempted = inspected.length ? inspected : checks.filter(c => c.stage === 'search');
  const failed = investigateWeb && attempted.length > 0 && attempted.every(c => c.status === 'failed');
  const lines = [];
  if (!investigateWeb) {
    const answer = cut(plan.summary,12000);
    if (answer) lines.push(answer);
    if (!auto || needsSearch) lines.push('本次未联网，无法核对公开原页。');
    if (!lines.length) lines.push('未取得完整答复，请稍后重试。');
  } else if (failed) {
    lines.push('本轮调查执行失败，暂时无法判断是否有新增样本。');
  } else {
    const verified = sources.filter(s => s.verified || s.kind === 'topic');
    const counts = [[stats.traced,'条溯源原帖'],[stats.verified,'条新增独立样本'],[stats.topics,'个可单独跟进的选题']]
      .filter(([n]) => n).map(([n,name]) => n + ' ' + name);
    const limited = checks.some(c => c.status === 'restricted');
    const incomplete = checks.some(c => c.status === 'failed');
    if (counts.length) lines.push('这次找到 **' + counts.join('、') + '**。');
    else if (sources.some(s => s.originalSeed)) lines.push('已核对你提供的原页，暂未核实新的独立样本。');
    else if (attempted.length && attempted.every(c => c.status === 'restricted')) lines.push('这次可查的来源都受限，暂时无法确认是否有新样本。');
    else lines.push('暂未核实新的原帖或独立样本。');
    const plain = value => cut(value).replace(/\s+/gu,' ').replace(/([\\`*_\[\]<>|])/g,'\\$1');
    for (const s of verified) {
      const excerpt = plain(s.evidence);
      lines.push('**' + s.relation + ' · ' + plain(s.title) + '**\n\n' + plain(s.reason) +
        (excerpt ? '\n\n> ' + excerpt : ''));
    }
    const details = [[stats.reposts,'条转载'],[stats.duplicates,'条已收录或重复'],[stats.pending,'条待复核']]
      .filter(([n]) => n).map(([n,name]) => n + ' ' + name);
    if (details.length) lines.push('另有 ' + details.join('、') + '，均未计入新增。');
    if (limited && !attempted.every(c => c.status === 'restricted')) lines.push('部分来源访问受限，未能核完。');
    if (incomplete) lines.push('部分检索或核查执行失败，详情见检索记录。');
  }
  return {role:'reply', kind:failed || (!investigateWeb && auto && !needsSearch && !cut(plan.summary)) ? 'error' : 'reply',
    text:lines.join('\n\n'), needsSearch, searchUsed:searched.size > 0, focus:cut(focus), criteria, exclusions, sources, checks, topics, matches:[...matches.values()], stats};
}
module.exports = {investigate};
