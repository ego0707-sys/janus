"use strict";
const {createHmac,timingSafeEqual}=require("node:crypto");

// Private SCF event function. No public trigger, URL, user account, DB,
// conversation storage, caller-defined endpoint, model, key or arbitrary tool.
const denied=()=>({ok:false,status:403,code:"permission_denied"});
const keys=(o,list)=>o && typeof o==="object" && !Array.isArray(o) &&
  Object.keys(o).every(k=>list.includes(k));
const allowed=["model","instructions","store","input","reasoning","text","tools","tool_choice","include","max_tool_calls","max_output_tokens","stream"];
// The application checks dimensions before dispatch. Recheck the wire
// representation and MIME signature here without loading an image decoder.
function validImage(value) {
  if(typeof value!=="string")return false;
  const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if(!match || match[2].length%4)return false;
  const bytes=Buffer.from(match[2],"base64");
  if(bytes.length<12 || bytes.toString("base64")!==match[2])return false;
  if(match[1]==="png")return bytes.toString("hex",0,8)==="89504e470d0a1a0a";
  if(match[1]==="jpeg")return bytes.toString("hex",0,3)==="ffd8ff";
  return bytes.toString("latin1",0,4)==="RIFF" && bytes.toString("latin1",8,12)==="WEBP";
}
function validBody(b) {
  if(!keys(b,allowed) || b.model!=="gpt-6.3-astra" || b.store!==false || b.stream!==false ||
     !Number.isSafeInteger(b.max_output_tokens) || b.max_output_tokens<16 || b.max_output_tokens>4096 ||
     typeof b.instructions!=="string" || b.reasoning?.effort!=="low" || !keys(b.reasoning,["effort"]) ||
     !Array.isArray(b.input) || b.input.length!==1 || b.input[0]?.role!=="user" ||
     !keys(b.input[0],["role","content"]))return false;
  const parts=b.input[0].content;
  if(!Array.isArray(parts) || parts.length<1 || parts.length>12 ||
    !keys(parts[0],["type","text"]) || parts[0].type!=="input_text" || typeof parts[0].text!=="string" ||
    !parts.slice(1).every(p=>keys(p,["type","image_url","detail"]) && p.type==="input_image" &&
       p.detail==="high" && validImage(p.image_url)))return false;
  if(b.tools!==undefined) return parts.length===1 && b.text===undefined && b.max_tool_calls===1 && b.tool_choice==="required" &&
    Array.isArray(b.tools) && b.tools.length===1 && keys(b.tools[0],["type"]) && b.tools[0].type==="web_search" &&
    Array.isArray(b.include) && b.include.length===1 && b.include[0]==="web_search_call.action.sources";
  const format=b.text?.format;
  return b.tool_choice===undefined && b.include===undefined && b.max_tool_calls===undefined &&
    keys(b.text,["format"]) && keys(format,["type","name","schema","strict"]) && format.type==="json_schema" &&
    format.strict===true && typeof format.name==="string" && format.schema?.type==="object";
}
// Only error categories used by the application may cross this boundary.
const errors=new Set([
  "unsupported_country_region_territory","unsupported_region","country_not_supported",
  "credit_balance_exhausted","insufficient_quota","billing_hard_limit_reached","organization_spend_limit_exceeded",
  "project_spend_limit_exceeded","api_key_spend_limit_exceeded","organization_usage_limit_exceeded",
  "model_not_found","model_not_available","model_access_denied","unsupported_model","permission_denied",
  "insufficient_permissions","ip_not_authorized","invalid_api_key","authentication_error","rate_limit_exceeded",
  "rate_limit_error","slow_down","request_timeout","max_output_tokens","content_filter","content_policy_violation",
  "refusal","invalid_request_error"
]);
const failed=(status,code)=>({ok:false,status:Number.isInteger(status) && status>=400 && status<=599?status:502,
  code:errors.has(code)?code:"provider_error"});
function transportFailure(error,status=502) {
  // The only local abort source is our request deadline. A timeout while
  // reading a response body may surface as AbortError instead of TimeoutError.
  const timeout=error?.name==="TimeoutError" || error?.name==="AbortError" ||
    ["ETIMEDOUT","UND_ERR_CONNECT_TIMEOUT","UND_ERR_HEADERS_TIMEOUT","UND_ERR_BODY_TIMEOUT"].includes(error?.cause?.code || error?.code);
  return timeout?failed(504,"request_timeout"):failed(status);
}
const rows=v=>Array.isArray(v)?v:[];
function sources(items,annotation=false) {
  return rows(items).flatMap(item=>{
    if(annotation && item?.type!=="url_citation")return [];
    const url=typeof item==="string"?item:item?.url;
    if(typeof url!=="string" || url.length>2048)return [];
    try {
      const parsed=new URL(url);
      if(!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password)return [];
    } catch {return [];}
    return [{type:annotation?"url_citation":"url",url,...(typeof item.title==="string"?{title:item.title}:{})}];
  });
}
function cleanOutput(items,search) {
  return items.flatMap(item=>{
    if(search && item?.type==="web_search_call")
      return [{type:item.type,status:item.status==="completed"?"completed":"failed",
        action:{sources:sources(item.action?.sources)}}];
    if(item?.type!=="message" || (item.role && item.role!=="assistant"))return [];
    const content=rows(item.content).flatMap(part=>{
      if(part?.type==="refusal")return [{type:"refusal"}];
      if(part?.type!=="output_text" || typeof part.text!=="string")return [];
      // Search uses actual tool sources and annotations, never generated prose.
      return search?[{type:"output_text",text:"",annotations:sources(part.annotations,true)}]:
        [{type:"output_text",text:part.text}];
    });
    return [{type:"message",role:"assistant",content}];
  });
}
function cleanUsage(usage) {
  if(!usage)return;
  const result={},details={};
  for(const key of ["input_tokens","output_tokens","total_tokens","num_server_side_tools_used"]) {
    if(usage[key]==null)continue;
    if(!Number.isSafeInteger(usage[key]) || usage[key]<0)return;
    result[key]=usage[key];
  }
  for(const key of ["cached_tokens","cache_write_tokens"]) {
    const value=usage.input_tokens_details?.[key];
    if(value==null)continue;
    if(!Number.isSafeInteger(value) || value<0)return;
    details[key]=value;
  }
  if(Object.keys(details).length)result.input_tokens_details=details;
  return result;
}
function handler(env,send,now=Date.now) {
  return async event=>{
    try {
      const key=env.OPENAI_API_KEY?.trim(),secret=env.OPENAI_SCF_HMAC;
      if((env.TENCENTCLOUD_REGION||env.SCF_REGION)!=="ap-singapore" || !key ||
         !/^[a-f0-9]{64}$/.test(secret||"") || !keys(event,["payload","signature"]) ||
         typeof event.payload!=="string" || Buffer.byteLength(event.payload)>5700000 ||
         typeof event.signature!=="string" || !/^[a-f0-9]{64}$/.test(event.signature))return denied();
      const mac=createHmac("sha256",secret).update(event.payload).digest();
      if(!timingSafeEqual(Buffer.from(event.signature,"hex"),mac))return denied();
      const envelope=JSON.parse(event.payload);
      if(!keys(envelope,["at","request","body"]))return denied();
      const {at,request,body}=envelope;
      if(!Number.isSafeInteger(at) || Math.abs(now()-at)>60000 || typeof request!=="string" ||
          !/^[a-f0-9-]{36}$/.test(request) || !validBody(body))return denied();
      const r=await send("https://api.openai.com/v1/responses",{method:"POST",redirect:"error",
        signal:AbortSignal.timeout(86000),headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},
        body:JSON.stringify(body)});
      let data;
      try {data=await r.json();} catch (error) {return transportFailure(error,r.ok?502:r.status);}
      if(!r.ok || data?.error) {
        const {code,type}=data?.error || {};
        return failed(r.status,errors.has(code)?code:type);
      }
      if(!Array.isArray(data?.output) || !["completed","incomplete"].includes(data.status))return failed(502);
      // Keep the answer, search provenance and usage only. Don't return
      // provider metadata, instructions, internal reasoning, or request IDs.
      if(data.model!=null && data.model!=="" &&
        (typeof data.model!=="string" || !/^gpt-6\.3-astra(?:-\d{4}-\d\d-\d\d)?$/.test(data.model)))return failed(502);
      const result={ok:true,data:{status:data.status,model:data.model || body.model,output:cleanOutput(data.output,!!body.tools),
        usage:cleanUsage(data.usage)}};
      if(data.incomplete_details) {
        const reason=data.incomplete_details.reason;
        result.data.incomplete_details={reason:["max_output_tokens","content_filter"].includes(reason)?reason:"incomplete"};
      }
      const json=JSON.stringify(result);
      if(json.includes(key) || json.includes(secret) || Buffer.byteLength(json)>3000000)return failed(502);
      return result;
    } catch (error) {return transportFailure(error);}
  };
}
exports.main=handler(process.env,globalThis.fetch);
exports.handler=handler;
