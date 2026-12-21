"use strict";

// Private Tencent SCF Event function. Only a fixed acceptance question, no
// user-provided prompt, URL, auth, storage, trigger or public HTTP endpoint.
// The actual app retains its own authentication and per-provider access rules.
const {service}=require("../../functions/expandAgent");
const {createModelTools,openAIErrorMessage}=require("../../functions/expandAgent/models");
const {database}=require("../../tests/memory-db");
const {isDeepStrictEqual}=require("node:util");

const prompt="请用不超过80个字向编辑解释：仅凭电影首映礼取消的公告，能否认定电影已撤档？还要核实什么？不要联网。";
const sample="模拟回包，仅验证程序流程。";
const noAccess=()=>{throw Error("unexpected access")};

async function run(event,source,request) {
  if (!event || typeof event!=="object" || Array.isArray(event) ||
      Object.keys(event).some(k=>k!=="action")) return {ok:false,status:"invalid_event"};
  const action=event.action??"status";
  if (!["status","selftest","acceptance"].includes(action)) return {ok:false,status:"invalid_event"};
  const secret=source.OPENAI_API_KEY?.trim();
  const local=action==="selftest";
  if(action==="status" || (!local && !secret))
    return {ok:action==="status",status:secret?"configured_unverified":"key_not_configured",live:false};
  const uid="trial",env={OPENAI_API_KEY:local?"fixture":secret,EXPAND_WEB:"0",
    EXPAND_ALLOWED_UIDS:uid,OPENAI_ALLOWED_UIDS:uid,EXPAND_DAILY_LIMIT:"1"};
  let attempts=0,answer,reason;
  const transport=async(url,opts)=>{
    const body=JSON.parse(opts.body);
    if(attempts || url!=="https://api.openai.com/v1/responses" || opts.redirect!=="error" ||
       !body.model || body.store!==false || body.tools || body.text?.format?.name!=="compose_reply" ||
       !Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens<1 ||
       opts.method!=="POST" || opts.headers.Authorization!=="Bearer "+env.OPENAI_API_KEY)
      return noAccess();
    const content=body.input?.[0]?.content;
    if(body.input.length!==1 || content?.length!==1 || content[0].type!=="input_text" ||
       JSON.parse(content[0].text).text!==prompt) return noAccess();
    attempts++;
    // A single short text-only response. No retries or tool charges.
    body.max_output_tokens=Math.min(1024,body.max_output_tokens);
    if(local) {
      const text=JSON.stringify({text:sample});
      const response={status:"completed",model:body.model,
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text}]}]};
      if(!body.stream) return Response.json(response);
      const events=[{type:"response.output_text.delta",delta:text},{type:"response.completed",response}];
      return new Response(events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join(""),
        {headers:{"content-type":"text/event-stream"}});
    }
    return request(url,{...opts,body:JSON.stringify(body)});
  };
  const app=service({db:database(),env,load:noAccess,skills:noAccess,knowledge:{disabled:true},
    inspector:()=>noAccess,modelTools:args=>{
      const tools=createModelTools({...args,fetch:transport});
      const compose=tools.plan;
      // The application can substitute a friendly fallback for an empty
      // answer. Only accept the actual response saved and reopened verbatim.
      tools.plan=async input=>{
        try {
          const result=await compose(input);
          answer=result.summary;
          return result;
        } catch(error) {
          reason=openAIErrorMessage(error);
          throw error;
        }
      };
      return tools;
    }});
  const ask=event=>app.dispatch(uid,event);
  const cap=await ask({action:"capabilities"});
  const option=cap.modelOptions.find(m=>m.id==="gpt" && m.enabled);
  if(!option || cap.models.length!==1) return {ok:false,status:"provider_not_ready"};
  const submitted=await ask({action:"submit",requestId:"openai-acceptance",searchWeb:"auto",
    text:prompt,model:"gpt",modelRevision:option.revision});
  if(!submitted.ok) return {ok:false,status:"submit_failed"};
  const threadId=submitted.thread.id;
  const completed=await ask({action:"execute",threadId});
  const restored=await ask({action:"get",threadId});
  if(!restored.ok || !isDeepStrictEqual(completed.messages,restored.messages) ||
     (await app.dispatch("other",{action:"get",threadId})).ok) return {ok:false,status:"history_failed"};
  const last=restored.messages.at(-1);
  if(last?.kind!=="reply" || !answer || last.text!==answer || answer.length>600 || last.searchUsed || attempts!==1 ||
     (local && last.text!==sample)) return {ok:false,status:"answer_failed",
       ...(reason ? {reason} : {})};
  return local ? {ok:true,status:"simulation_passed",live:false,adapter:"gpt",history:true}
    : {ok:true,status:"completed",live:true,model:last.model,answer,history:true};
}

function handler(source,request) {
  return async (event={})=>{
    try {
      if((source.TENCENTCLOUD_REGION || source.SCF_REGION)!=="ap-singapore")return {ok:false,status:"wrong_runtime"};
      const result=await run(event,source,request);
      const secret=source.OPENAI_API_KEY?.trim();
      if(secret && JSON.stringify(result).includes(secret))return {ok:false,status:"discarded"};
      return result;
    } catch {return {ok:false,status:"check_failed"};}
  };
}
exports.main=handler(process.env,globalThis.fetch);
exports.handler=handler;
