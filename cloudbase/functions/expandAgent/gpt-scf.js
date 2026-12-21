"use strict";
const {createHmac,randomUUID}=require("node:crypto");
const {invoke}=require("./scf-invoke");
const {openAIError,openAIErrorMessage}=require("./protocols");
const {gptUsage}=require("./gpt-budget");

// An IAM invocation is always bound to the project's private function. Only
// trusted service configuration may select this route. No HTTP relay.
function activeWorker(env) {
  return /^janusGptService[a-f0-9]{12}$/.test(env.OPENAI_SCF_NAME||"") &&
    /^[a-f0-9]{64}$/.test(env.OPENAI_SCF_HMAC||"") &&
    env.OPENAI_ENABLED==="1";
}
function dispatchEnvelope(body,env) {
  const payload=JSON.stringify({at:Date.now(),request:randomUUID(),body});
  const signature=createHmac("sha256",env.OPENAI_SCF_HMAC).update(payload).digest("hex");
  return {payload,signature};
}
async function requestGPT({env,body,signal,credentials,call=invoke,onGPTUsage}) {
  if(!activeWorker(env) || body.model!=="gpt-6.3-astra" || body.store!==false)
    throw openAIError(403,{code:"permission_denied"});
  const request={...body,stream:false,max_output_tokens:Math.min(4096,body.max_output_tokens)};
  if(request.tools) request.max_tool_calls=1;
  const event=dispatchEnvelope(request,env);
  if(Buffer.byteLength(JSON.stringify(event))>5700000)throw openAIError(400,{});
  signal?.throwIfAborted();
  let data;
  try {
    const result=await call(env.OPENAI_SCF_NAME,event,credentials,signal);
    if(!result?.failure && result?.ok===false && Number.isInteger(result.status) &&
      result.status>=400 && result.status<=599 && typeof result.code==="string" && result.code)
      throw openAIError(result.status,{code:result.code});
    if(result?.failure || result?.ok!==true || !Array.isArray(result.data?.output) ||
       !["completed","incomplete"].includes(result.data.status))
      throw openAIError(502,{code:"gateway_failure"});
    data=result.data;
    return data;
  } catch(error) {
    if(openAIErrorMessage(error))throw error;
    if(signal?.aborted || error?.name==="AbortError" || error?.name==="TimeoutError" || error?.code==="ETIMEDOUT")
      throw openAIError(504,{code:"request_timeout"});
    throw openAIError(502,{code:"gateway_failure"});
  } finally {
    // One observation per dispatch. Telemetry must never block the answer,
    // change a provider error, or cause a second invocation.
    try {
      if(typeof onGPTUsage==="function")Promise.resolve(onGPTUsage(gptUsage(data))).catch(()=>{});
    } catch {}
  }
}
module.exports={requestGPT,activeWorker,dispatchEnvelope};
