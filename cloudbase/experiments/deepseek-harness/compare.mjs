import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHarness, budgetFor } from './harness.mjs';
import { replay } from './replay.mjs';
import { investigate } from '../../functions/expandAgent/investigate.js';
import { createModelTools } from '../../functions/expandAgent/models.js';
import { createInspector } from '../../functions/expandAgent/inspect.js';
import { loadCatalog, readInput } from '../../functions/expandAgent/materials.js';
import { resolveProvider } from '../../functions/expandAgent/providers.js';

const require = createRequire(import.meta.url);
const version = require('@deepseek-ai/dsh-tools/package.json').version;
const cases = {
  'RAD-519':{clueIds:['RAD-519'],text:'找找还有没有其他话术'},
  'RAD-075':{clueIds:['RAD-075'],text:'查小红书原帖，核对打分量表和评论区贴图求评价'},
  'DOM-7+DOM-4':{clueIds:['DOM-7','DOM-4'],text:'不要联网，只比较这两个事件的评论互动和差别。'}
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fromRepository = file => readFile(new URL('../../../' + file,import.meta.url));
const fraction = (n,total) => total ? n/total : null;

// Freeze one repository catalog and its pictures for both paths. This does
// not assert freshness against production; no result can update the ledger.
async function fixture(id,provider) {
  const input = readInput({...cases[id],model:'deepseek',searchWeb:'auto'});
  const data = await loadCatalog({...input,vision:provider.vision},AbortSignal.timeout(10000),
    async () => new Response(await fromRepository('update.json')),
    path => fromRepository(path === 'clues.json' ? 'src/clues.json' : path));
  // The multi-event fixture has more than three pictures. Require one from
  // each event and all available slots, but allow the explicit capacity notice.
  const capacityOnly = data.images.length===3 && data.warnings.every(w=>
    w.status==='restricted' && w.query.startsWith('目录配图 '));
  if ((data.warnings.length && !capacityOnly) || !input.clueIds.every(c=>data.imageRefs.includes(c)))
    throw Error('Incomplete comparison material');
  return {
    revision:data.revision,catalog:data.catalog,
    input:{...input,web:input.web && provider.web,discovery:true,images:data.images,imageRefs:data.imageRefs}
  };
}

// Aggregate only bounded, verified excerpts. Do not copy prompts, HTTP errors,
// request headers, query strings, account handles or image bytes into the report.
function redactor(secret) {
  const sensitive = /(?:\b(?:sk-|xai-)[\w-]{8,}|bearer\s|api[_-]?key|authorization|cookie|secret|password|token|data:image|@|\b1[3-9]\d{9}\b|\d{17}[\dX]|身份证|手机号|住址|联系方式)/i;
  const text = value => {
    if (!value || typeof value !== 'string' || value.includes(secret) || sensitive.test(value) || /https?:\/\//i.test(value)) return '';
    return value.replace(/\s+/g,' ').slice(0,240);
  };
  const link = value => {
    try {
      const u = new URL(value);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return '';
      u.search = u.hash = '';
      if (['x.com','twitter.com'].includes(u.hostname)) u.pathname = u.pathname.replace(/^\/[^/]+\/status\//,'/i/web/status/');
      if (u.href.includes(secret) || /(?:token|secret|cookie|auth|api[_-]?key|@|bearer|password|sk-[\w-]{8,})/i.test(decodeURIComponent(u.href))) return '';
      return u.href;
    } catch { return ''; }
  };
  return {text,link};
}

async function run(path, task, mode, env, injected) {
  const started = performance.now(), controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),205000);
  const {signal} = controller;
  const transport = mode === 'replay' ? replay() : null;
  const clean = redactor(env.DEEPSEEK_API_KEY.trim());
  const inspections = [];
  const budget = budgetFor(task.input);
  const tally = {plan:0,search:0,inspect:0,assess:0};
  const pages = {readable:0,comments:0,restricted:0,failed:0};
  const tokens = {input:0,output:0,reported:0};
  let runtime;
  try {
    const fetch = async (url,options) => {
      if (transport) return transport.fetch(url,options);
      const response = await (injected.fetch || globalThis.fetch)(url,options);
      if (response.ok && url.endsWith('/responses') && typeof response.clone === 'function') {
        const usage = await response.clone().json().then(r=>r.usage,()=>null);
        if (Number.isSafeInteger(usage?.input_tokens) && Number.isSafeInteger(usage.output_tokens)) {
          tokens.input += usage.input_tokens;
          tokens.output += usage.output_tokens;
          tokens.reported++;
        }
      }
      return response;
    };
    const model = mode === 'probe' ? null : createModelTools({model:'deepseek',env,signal,fetch});
    const inspect = mode === 'live' && injected.inspect || createInspector({signal,...transport?.inspector});
    const handlers = {};
    for (const name of Object.keys(budget)) handlers[name] = async args => {
      signal.throwIfAborted();
      if (++tally[name] > budget[name]) throw Error('Budget exceeded');
      if (name !== 'inspect') return model[name](args);
      const page = await inspect(args,signal);
      inspections.push({url:clean.link(page.url || args.url),title:clean.text(page.title),
        status:['ok','failed','restricted'].includes(page.status) ? page.status : 'failed',
        comments:!!page.comments?.trim()});
      if (page.status === 'ok') {
        pages.readable++;
        if (page.comments?.trim()) pages.comments++;
      } else if (page.status === 'restricted') pages.restricted++;
      else pages.failed++;
      return page;
    };
    if (path === 'harness') runtime = await createHarness(handlers,{signal,web:task.input.web,input:task.input});
    const tools = runtime?.tools || handlers;
    let reply;
    if (mode === 'probe') {
      const seed = task.catalog.find(c=>c.id === task.input.clueIds[0]);
      const page = await tools.inspect({url:seed.postUrl,requireImages:false});
      reply = {kind:page.status,checks:[{stage:'inspect',status:page.status}]};
    } else {
      reply = await investigate({input:structuredClone(task.input),catalog:task.catalog,
        tools,deadlineMs:Date.now()+Math.max(1,205000-(performance.now()-started))});
    }
    const elapsedMs = Math.round(performance.now()-started);
    const raw = reply.sources || [];
    const confirmed = raw.filter(s=>s.verified);
    const comments = confirmed.filter(s=>s.evidence?.includes('\n评论原文：')).length;
    const review = raw.map(({kind,verified,url,title,evidence}) =>
      ({kind,verified:!!verified,url:clean.link(url),title:clean.text(title),evidence:clean.text(evidence)}));
    const wordingLeads = (reply.wordingLeads || []).map(p=>({url:clean.link(p.url),
      phrases:p.phrases.map(clean.text).filter(Boolean)})).filter(p=>p.url && p.phrases.length);
    return {path,model:clean.text(model?.modelId) || null,elapsedMs,calls:tally,inspections,review,wordingLeads,
      nativeDispatch:runtime?.stats || null,kind:reply.kind,pages,
      readableRate:fraction(pages.readable,tally.inspect),visibleCommentRate:fraction(pages.comments,tally.inspect),
      verifiedWithComment:comments,verifiedCommentRate:fraction(comments,tally.inspect),
      stats:reply.stats || null,reportedTokens:tokens.reported ? tokens : null,
      cost:null,acceptedByReview:null,falsePositives:null,
      failures:reply.checks.filter(c=>c.status==='failed').map(c=>c.stage),
      resultFingerprint:digest([reply.kind,reply.text,reply.stats,raw.map(s=>[s.kind,s.url,s.evidence,s.verified])])};
  } finally {
    clearTimeout(timer);
    controller.abort();
    await runtime?.dispose();
  }
}

export async function compare({mode='replay',id='RAD-519',env={},harnessFirst=false,fetch,inspect}={}) {
  if (!['replay','live','probe'].includes(mode) || !Object.hasOwn(cases,id) ||
      (mode !== 'live' && id !== 'RAD-519')) throw Error('Unknown comparison');
  const config = mode === 'live' ? {
    DEEPSEEK_API_KEY:env.DEEPSEEK_API_KEY,DEEPSEEK_MODEL:env.DEEPSEEK_MODEL,
    DEEPSEEK_ENABLED:env.DEEPSEEK_ENABLED,DEEPSEEK_WEB:env.DEEPSEEK_WEB,
    DEEPSEEK_VISION:env.DEEPSEEK_VISION,EXPAND_WEB:env.EXPAND_WEB,EXPAND_MODEL_TIMEOUT_MS:env.EXPAND_MODEL_TIMEOUT_MS
  } : {DEEPSEEK_API_KEY:'offline-fixture-only'};
  const provider = resolveProvider('deepseek',config);
  if (!provider?.vision || (!provider.web && id !== 'DOM-7+DOM-4')) throw Error('Required model capability unavailable');
  const task = await fixture(id,provider);
  const runs = [];
  for (const path of harnessFirst ? ['harness','baseline'] : ['baseline','harness']) {
    runs.push(await run(path,task,mode,config,{fetch,inspect}));
  }
  return {mode,id,version,revision:task.revision,inputFingerprint:digest(task.input),images:task.input.images.length,
    budget:budgetFor(task.input),runs,sameOutput:runs[0].resultFingerprint === runs[1].resultFingerprint};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag='--replay',id,order,...extra] = process.argv.slice(2);
  if (!['--live','--replay','--probe'].includes(flag) || (flag === '--live' && !id) ||
      (order && order !== '--harness-first') || extra.length) {
    console.error('Usage: node compare.mjs [--replay | --probe | --live RAD-519 [--harness-first]]');
    process.exitCode = 2;
  } else {
    try {
      const result = await compare({mode:flag.slice(2),id,harnessFirst:!!order,env:flag === '--live' ? process.env : {}});
      console.log(JSON.stringify(result,null,2));
      if (result.runs.some(run => run.kind === 'error') || (flag === '--replay' && !result.sameOutput)) process.exitCode = 1;
    } catch {
      console.error('Comparison stopped. Check the case, model authorization and local dependencies.');
      process.exitCode = 1;
    }
  }
}
