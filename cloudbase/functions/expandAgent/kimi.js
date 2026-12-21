"use strict";

const {chat}=require("./protocols");
const {readChatStream}=require("./stream");
const {sensitiveQuery}=require("./native-search");

const names=new Map([
  ["kimi-k3.1-pro","Kimi K3.1 Pro"],
  ["kimi-k3.1-pro-highspeed","Kimi K3.1 Pro 高速版"],
  ["kimi-k3","Kimi K3"],
  ["kimi-k2.7-code","Kimi K2.7 Code"],
  ["kimi-k2.7-code-highspeed","Kimi K2.7 Code 高速版"],
  ["kimi-k2.6","Kimi K2.6"],
  ["kimi-k2.5","Kimi K2.5"]
]);
function kimiName(id) {
  return names.get(id?.toLowerCase().replace(/-(?:20\d\d-?)?\d\d-?\d\d$/,""));
}

async function complete(args,structured) {
  const {model,task,schema,tokens}=args;
  if (args.images?.some(src=>typeof src!=="string" || !/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(src)))
    throw new Error("Kimi 仅接收已读取的图片");
  const k3=!!kimiName(model) && model.startsWith("kimi-k3");
  // Each call contains one user turn with bounded, sanitized context. No
  // assistant reasoning or prior tool messages are stored or replayed.
  const options={
    max_tokens:Math.max(2048,tokens+2048),
    ...(k3 ? {reasoning_effort:"low"} : {})
  };
  if (structured) {
    options.response_format=k3 ? {type:"json_schema",json_schema:{name:task,schema,strict:true}} : {type:"json_object"};
    if (!k3) args={...args,instructions:args.instructions+"\n只返回满足下列 JSON Schema 的 JSON 对象。\n"+JSON.stringify(schema)};
  }
  const output=await chat(args,options);
  if (!structured) return output;
  try {
    const value=JSON.parse(output);
    if (value && typeof value==="object" && !Array.isArray(value)) return value;
  } catch { /* No raw transport data in errors. */ }
  throw Object.assign(new Error("模型返回格式无效"),{code:"MODEL_FORMAT",noFallback:true});
}

// Basic search is a separate, explicitly requested tool. Only public search
// terms are sent. It cannot see prompts, images, history or the model's reply.
async function search({post,query}) {
  if (!query?.trim() || sensitiveQuery.test(query))
    return {status:"restricted",results:[],reason:"未发送无效或敏感检索词"};
  try {
    const data=await post("/tools/search",{text_query:query,limit:8,include_content:false,timeout_seconds:20});
    if (data?.error || !Array.isArray(data?.search_results)) throw new Error();
    const results=data.search_results.flatMap(item=>typeof item?.url==="string" && item.url.trim()
      ? [{url:item.url,title:item.title,snippet:item.snippet}] : []);
    if (!results.length && data.search_results.length) throw new Error();
    return {status:"ok",results};
  } catch (error) {
    if ([401,403,429,451].includes(error?.status))
      return {status:"restricted",results:[],reason:"Kimi 联网检索访问受限"};
    return {status:"failed",results:[],reason:"Kimi 联网检索未完成"};
  }
}

const kimi={
  structured:args=>complete(args,true),
  compose:args=>complete(args,false),
  readStream:readChatStream,
  search
};

module.exports={kimi,kimiName};
