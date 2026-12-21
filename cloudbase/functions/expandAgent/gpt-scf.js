"use strict";
const {createHmac,randomUUID}=require("node:crypto");
const {invoke}=require("./scf-invoke");
const {openAIError}=require("./protocols");

// An IAM invocation is always bound to the project's private function. Only
// trusted service configuration may select this route. No HTTP relay.
function activeWorker(env) {
  return /^janusGptService[a-f0-9]{12}$/.test(env.OPENAI_SCF_NAME||"") &&
    /^[a-f0-9]{64}$/.test(env.OPENAI_SCF_HMAC||"") &&
    env.EXPAND_GPT_REGION_GATE==="1" && env.OPENAI_ENABLED==="1" &&
    /^[1-9]\d{0,8}$/.test(env.OPENAI_TRIAL_MICRO_USD||"");
}
function dispatchEnvelope(body,env) {
  const payload=JSON.stringify({at:Date.now(),request:randomUUID(),body});
  const signature=createHmac("sha256",env.OPENAI_SCF_HMAC).update(payload).digest("hex");
  return {payload,signature};
}
async function requestGPT({env,db,body,signal,credentials,call=invoke}) {
  if(!activeWorker(env) || !db || body.model!=="gpt-6.3-astra" || body.store!==false)
    throw openAIError(403,{code:"permission_denied"});
  const request={...body,stream:false,max_output_tokens:Math.min(4096,body.max_output_tokens)};
  if(request.tools) request.max_tool_calls=1;
  const event=dispatchEnvelope(request,env);
  if(Buffer.byteLength(JSON.stringify(event))>5700000)throw openAIError(400,{});
  const {reserveGPT}=require("./gpt-budget");
  signal?.throwIfAborted();
  const settle=await reserveGPT(db,request,env);
  signal?.throwIfAborted();
  const response=await call(env.OPENAI_SCF_NAME,event,credentials,signal);
  if(!response?.ok || !response.data) {
    const status=Number.isInteger(response?.status)?response.status:502;
    throw openAIError(status,{code:response?.code});
  }
  // If a database transaction fails, keep the upper estimate reserved. An
  // otherwise complete answer should not be retried and charged twice.
  await settle(response.data).catch(()=>{});
  return response.data;
}
module.exports={requestGPT,activeWorker,dispatchEnvelope};
