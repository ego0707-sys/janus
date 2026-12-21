"use strict";

const {randomUUID}=require("node:crypto");
const {read,hash}=require("./store");
const {openAIError}=require("./protocols");

// One cumulative trial ledger for all members, independent of daily quotas.
// The caller supplies the final, bounded GPT-6.3 Astra Standard payload.
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/prompt-caching
const ledgerId=hash("gpt-trial","v1");
const quota=()=>openAIError(429,{code:"insufficient_quota"});
const count=n=>Number.isSafeInteger(n) && n>=0;

function charge(input,output,reads,writes,web) {
  const long=input>272000;
  // Integer micro-USD. Cache reads cost $0.40/M, writes replace ordinary
  // input charges. Output includes reasoning; images are already in input.
  const amount=((input-reads-writes)*8+writes*10)*(long?2:1)+
    Math.ceil(reads*(long?4:2)/5)+output*(long?60:40)+web*10000;
  if(!count(amount))throw quota();
  return amount;
}

function estimate(body) {
  const web=body.tools?.length ? 1 : 0;
  if(!count(body.max_output_tokens) || !body.max_output_tokens || body.max_output_tokens>4096 ||
     body.stream || (body.model && body.model!=="gpt-6.3-astra") ||
     (web && (body.tools.length!==1 || body.tools[0]?.type!=="web_search" || body.max_tool_calls!==1)))throw quota();
  // Text, instructions and strict schema: use UTF-8 bytes as a conservative
  // token estimate. High-detail images use up to 2500 patches at 1.2x.
  // Web context is variable; 8192 tokens is a reserve, not a provider cap.
  let tokens=128+web*8192;
  const payload=JSON.stringify(body,(_,value)=>{
    if(value?.type!=="input_image")return value;
    if(value.detail!=="high")throw quota();
    tokens+=3000;
    return null;
  });
  tokens+=Buffer.byteLength(payload);
  return charge(tokens,body.max_output_tokens,0,tokens,web);
}

function actual(result) {
  if (!result || result.error || result.incomplete_details ||
      (result.status && result.status!=="completed") || !Array.isArray(result.output))return;
  const u=result.usage;
  const input=u?.input_tokens,output=u?.output_tokens,details=u?.input_tokens_details;
  const reads=details?.cached_tokens ?? 0;
  // A cacheable prompt may have generated writes even when a provider did
  // not expose that counter. Keep the higher default rate for those tokens.
  const writes=details?.cache_write_tokens ?? (input>=1024 ? input-reads : 0);
  const reported=u?.num_server_side_tools_used ?? 0;
  if(![input,output,reads,writes,reported].every(count) || !input || !output ||
     reads+writes>input || (u.total_tokens!=null && u.total_tokens!==input+output))return;
  const web=result.output.filter(item=>item?.type==="web_search_call").length;
  return charge(input,output,reads,writes,Math.max(web,reported));
}

async function reserveGPT(db,body,env) {
  const limit=env?.OPENAI_TRIAL_MICRO_USD;
  if((typeof limit!=="string" && typeof limit!=="number") ||
     !/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit)))throw quota();
  const receipt=randomUUID();
  async function update(reserved,settled) {
    const ok=await db.runTransaction(async tx=>{
      const ref=tx.collection("expand_quota").doc(ledgerId);
      // read() handles both SDK shapes and explicit missing-document errors.
      // A database error returned as a value must never reset the balance.
      const state=await read({get:async()=>{
        const result=await ref.get();
        if(!result || (result.code!=="DOCUMENT_NOT_FOUND" && (result.code || result.data===undefined)))throw quota();
        return result;
      }});
      if(state && (!count(state.usedMicroUsd) || !Array.isArray(state.pending)))throw quota();
      const {usedMicroUsd=0,pending=[]}=state || {};
      const existing=pending.find(p=>p.id===receipt);
      let total,next;
      if(settled===undefined) {
        if(existing)return existing.amount===reserved;
        total=usedMicroUsd+reserved;
        if(!count(total) || total>Number(limit))return false;
        next=[...pending,{id:receipt,amount:reserved}];
      } else {
        if(!existing || existing.amount!==reserved || usedMicroUsd<reserved)return false;
        // Never truncate a charge if actual use exceeded its estimate.
        total=usedMicroUsd-reserved+settled;
        if(!count(total))return false;
        next=pending.filter(p=>p.id!==receipt);
      }
      const written=await ref.set({usedMicroUsd:total,pending:next});
      if(written?.code)throw quota();
      return true;
    });
    if(ok!==true)throw quota();
  }
  let reserved;
  try {
    reserved=estimate(body);
    await update(reserved);
  } catch { throw quota(); }
  let finished=false;
  return async result=>{
    if(finished)return;
    finished=true;
    try {
      const amount=actual(result);
      if(amount!==undefined)await update(reserved,amount);
    } catch {
      // No retry or extra model call. Missing/uncertain usage stays prepaid.
    }
  };
}

module.exports={reserveGPT};
