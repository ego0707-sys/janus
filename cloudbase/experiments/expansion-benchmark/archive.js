"use strict";

// Compare an authorized archive with no archive and a topic holdout.
// Capture the independent work once, then rerun the real queue and presentation
// paths on exactly the same evidence. Replays never construct network tools.
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const {database}=require("../../tests/memory-db");
const {service}=require("../../functions/expandAgent");
const {investigate}=require("../../functions/expandAgent/investigate");
const {createModelTools}=require("../../functions/expandAgent/models");
const sha=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const noNetwork=()=>{throw Error("replay attempted network")};
function summarize(reply) {
  const sources=reply.sources||[], refs=reply.historical?.items||[], checks=reply.checks||[];
  const by=key=>checks.filter(c=>c.status===key).length;
  return {status:reply.kind,model:reply.model,direct:!!reply.historyOnly,
    disposition:reply.decision?.status||null,
    references:refs.map(({kind,source})=>({kind,title:source.title,pages:source.pages})),
    confirmed:reply.stats?.verified||0,pending:reply.stats?.pending||0,
    checkedSources:sources.filter(s=>s.verified && s.evidence).length,
    checks:{hit:by("hit"),miss:by("miss"),restricted:by("restricted"),failed:by("failed")}};
}

async function run({event,catalog,revision,env,knowledge,replay,uid="isolated-test",live=false}){
  assert(live!==!!replay,"choose live or replay");
  assert(typeof event.text==="string" && !event.images?.length && !event.clueIds?.length && !event.threadId);
  assert(Array.isArray(catalog) && revision);
  const startedAt=new Date().toISOString(), calls=[];
  let record;
  const db=database();
  const opts={env,db,knowledge,skills:async()=>[],
    load:async()=>({revision,catalog:structuredClone(catalog),warnings:[],images:[],imageRefs:[]}),
    modelTools:params=>{
      if(!live)return {modelId:replay.model};
      const model=createModelTools(params);
      return new Proxy(model,{get(t,k){
        if(typeof t[k]!=="function")return t[k];
        return async (...args)=>{
          const call={method:k,hash:sha(args),state:"error"};calls.push(call);
          const result=await t[k](...args);
          call.state=result?.status||"returned";return result;
        };
      }});
    },
    investigate:async args=>{
      const {input,skills,catalog,history}=args;
      const hash=sha({input,skills,catalog,history});
      if(!live){
        assert.equal(hash,replay.hash,"external input changed");
        record=replay;return structuredClone(replay.answer);
      }
      const answer=await investigate(args);
      record={hash,model:args.tools.modelId,answer:structuredClone(answer)};
      return answer;
    }};
  if(!live)opts.inspector=()=>noNetwork;
  const sent=await service(opts).dispatch(uid,{...event,action:"submit",requestId:"archive-comparison-1"});
  assert(sent.ok,"submit failed");
  const threadId=sent.thread.id;
  const result=await service(opts).dispatch(uid,{action:"execute",threadId});
  assert(result.ok && result.messages?.length===2);
  const loaded=await service(opts).dispatch(uid,{action:"get",threadId});
  assert.deepEqual(loaded.messages,result.messages,"history mismatch");
  assert.equal((await service(opts).dispatch(uid+"-different",{action:"get",threadId})).ok,false);
  const reply=loaded.messages.at(-1);
  assert(record && !reply.historyOnly,"mixed task did not run independent investigation");
  return {startedAt,finishedAt:new Date().toISOString(),calls,record,reply,metrics:summarize(reply)};
}
function independent(reply){
  const {historical,historyOnly,id,runId,at,createdAt,updatedAt,createdAtMs,modelLabel,...other}=reply;
  return {text:other.text,decision:other.decision,stats:other.stats,checks:other.checks,
    sources:other.sources,matches:other.matches,topics:other.topics,searchUsed:other.searchUsed};
}
async function compare({corpus,excludeGroups=[],excludeTopics=[],...base}){
  assert(corpus && (excludeGroups.length||excludeTopics.length),"declare the holdout");
  assert(base.replay && !base.live,"use a fixed record");
  const results={};
  for(const [name,knowledge] of Object.entries({off:{disabled:true},on:{corpus},holdout:{corpus,excludeGroups,excludeTopics}})){
    const {reply,metrics}=await run({...base,knowledge});
    assert.deepEqual(independent(reply),independent(results.off?.reply||reply),"independent evidence changed");
    results[name]={reply,metrics};
  }
  assert(!results.off.reply.historical);
  return {inputDigest:base.replay.hash,evidenceDigest:sha(independent(results.off.reply)),version:corpus.version,results};
}
module.exports={sha,run,compare,summarize,independent};
