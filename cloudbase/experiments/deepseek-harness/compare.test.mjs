import test from 'node:test';
import assert from 'node:assert/strict';
import { compare } from './compare.mjs';
import { createHarness } from './harness.mjs';
import { replay } from './replay.mjs';
import { createInspector } from '../../functions/expandAgent/inspect.js';

test('RAD-519 uses the repository material, official dispatch and identical evidence checks on replay',async () => {
  const forbid = () => { throw Error('replay must not use a remote adapter'); };
  const report = await compare({fetch:forbid,inspect:forbid});
  assert.equal(report.version,'0.3.0-rc.2');
  assert.equal(report.images,1);
  assert.equal(report.sameOutput,true);
  const [direct,native] = report.runs;
  assert.equal(direct.nativeDispatch,null);
  assert.deepEqual(report.budget,{plan:1,search:8,inspect:12,assess:3});
  assert.deepEqual(native.nativeDispatch,{plan:1,search:4,inspect:2,assess:2});
  assert.deepEqual(direct.calls,native.nativeDispatch);
  assert.deepEqual(direct.review,native.review);
  assert.deepEqual(native.pages,{readable:1,comments:1,restricted:1,failed:0});
  assert.equal(native.stats.verified,0);
  assert.equal(native.stats.duplicates,1);
  assert.equal(native.review[0].evidence,'遍身罗绮者，不是养蚕人');
});

test('both paths accept in-memory HTTP and inspector adapters and do not emit secrets or image bytes',async () => {
  const mock = replay(), seen = [];
  const secret = 'canary-only';
  const inspect = createInspector(mock.inspector);
  const report = await compare({mode:'live',harnessFirst:true,env:{DEEPSEEK_API_KEY:secret},
    fetch:async (url,options) => {
      seen.push(options.headers.Authorization === 'Bearer ' + secret);
      const response = await mock.fetch(url,options);
      const body = await response.json();
      return Response.json({...body,usage:{input_tokens:10,output_tokens:5}});
    },
    inspect:async (args,signal) => {
      assert.equal(signal.aborted,false);
      const page = await inspect(args);
      return {...page,title:secret, url:page.url+'?token=redact-this'};
    }
  });
  assert.equal(report.runs[0].path,'harness');
  assert.equal(report.sameOutput,true);
  assert.equal(seen.length,14);
  assert.ok(seen.every(Boolean));
  assert.deepEqual(report.runs[0].reportedTokens,{input:30,output:15,reported:3});
  assert.equal(report.runs[0].review[0].evidence,'遍身罗绮者，不是养蚕人');
  assert.doesNotMatch(JSON.stringify(report),/canary-only|redact-this|data:image|Bearer /);
});

test('native guard blocks offline inspection, over-budget calls and cross-run reuse',async () => {
  let visits = 0;
  const controller = new AbortController();
  const handlers = {inspect:async () => { visits++; return {status:'restricted'}; }};
  const offline = await createHarness(handlers,{signal:controller.signal,web:false});
  const online = await createHarness(handlers,{signal:controller.signal,web:true});
  const input = {url:'https://public.example/test',requireImages:false};
  try {
    await assert.rejects(offline.tools.inspect(input),/denied/);
    const results = await Promise.allSettled(Array.from({length:9},() => online.tools.inspect(input)));
    assert.equal(results.filter(r => r.status === 'fulfilled').length,8);
    assert.equal(visits,8);
    assert.equal(offline.stats.inspect,0);
    assert.equal(online.stats.inspect,8);
    controller.abort();
    await assert.rejects(online.tools.inspect(input),{name:'AbortError'});
  } finally { await Promise.all([online.dispose(),offline.dispose()]); }
});

test('official dispatch preserves a planner refusal instead of overriding its noFallback flag',async () => {
  const runtime = await createHarness({plan: async () => {
    throw Object.assign(Error('format'),{code:'MODEL_FORMAT',noFallback:true});
  }},{signal:AbortSignal.timeout(1000),web:true});
  try { await assert.rejects(runtime.tools.plan({}),{code:'MODEL_FORMAT',noFallback:true}); }
  finally { await runtime.dispose(); }
});

test('the real comparison fails closed when provider capability or case authorization is absent',async () => {
  for (const options of [{env:{}},{env:{DEEPSEEK_API_KEY:'fake',DEEPSEEK_WEB:'0'}},{id:'free-form'}]) {
    await assert.rejects(compare({mode:'live',...options}),/unavailable|Unknown/);
  }
});

test('the offline DOM comparison uses two distinct catalog IDs and cannot inspect a page',async () => {
  const calls = [];
  let visits = 0;
  const report = await compare({mode:'live',id:'DOM-7+DOM-4',env:{DEEPSEEK_API_KEY:'fake'},
    fetch:async (url,options) => {
      const body = JSON.parse(options.body);
      const data = JSON.parse(body.input[0].content[0].text);
      calls.push([body.text.format.name,data.web,data.clueIds]);
      const answer = {needsSearch:false,focus:'',criteria:[],exclusions:[],queries:[],summary:'不同事件',
        requireComments:false,requireImages:false,targetPlatforms:[],matches:[]};
      return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
    },inspect:async () => { visits++; }
  });
  assert.equal(visits,0);
  assert.equal(report.images,3);
  assert.deepEqual(calls,Array(2).fill(['plan',false,['DOM-7','DOM-4']]));
  assert.ok(report.runs.every(r => r.kind==='reply' && r.stats.searches===0));
  assert.equal(report.sameOutput,true);
});
