"use strict";

const {imageSearch} = require("./native-search");
const {deepResearch,readPublicUrl} = require("./deepseek-web");

// https://api-docs.deepseek.com/zh-cn/api/create-response/
// Planning and assessment are stateless. Only the separate search request can go online.
async function completed({ post, model, task, instructions, data, images = [], schema, tokens }) {
  if (images.length && model !== "deepseek-flash") throw new Error("当前 DeepSeek 模型不支持图片核查");
  if (images.some(src => typeof src !== "string" || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src))) {
    throw new Error("DeepSeek 仅接收已读取的图片");
  }
  const response = await post("/responses", {
    // Reasoning shares the output cap. Multi-page assessments can otherwise
    // spend all 4800 tokens before emitting the first structured finding.
    model, instructions, max_output_tokens: tokens,
    reasoning: { effort: images.length || task === "assess" || task === "screen_pair" || task === "answer_question" || task === "route_conversation" ? "none" : "low" },
    ...(schema ? { text: { format: { type: "json_schema", name: task, schema } } } : {}),
    input: [{ role: "user", content: [
      { type: "input_text", text: JSON.stringify(data) },
      ...images.map(image_url => ({ type: "input_image", image_url, detail: "high" }))
    ] }]
  });
  if (response?.incomplete_details?.reason === "max_output_tokens")
    throw Object.assign(new Error("DeepSeek 未完成本次请求"), {code:"MODEL_OUTPUT_LIMIT"});
  const messages = Array.isArray(response?.output) ? response.output.filter(item => item?.type === "message") : [];
  const message = messages[0];
  if (response?.status !== "completed" || response.error || response.incomplete_details ||
      messages.length !== 1 || (message.status && message.status !== "completed") ||
      (message.role && message.role !== "assistant") || !Array.isArray(message.content) ||
      !message.content.length || message.content.some(p => p?.type !== "output_text" || typeof p.text !== "string")) {
    throw new Error("DeepSeek 未完成本次请求");
  }
  const raw=message.content.map(p=>p.text).join("").trim();
  if (!raw && task==="compose_reply") throw new Error("DeepSeek 未完成本次请求");
  return raw;
}

// Free-form prose need not be escaped inside a model-generated JSON string.
// Reuse the same completion, message-type and refusal checks as structured calls.
async function compose({post,model,instructions,data,tokens,images}) {
  return completed({post,model,instructions,data,tokens,images,task:"compose_reply"});
}

async function structured(args) {
  const {task}=args;
  const raw=await completed(args);
  const conversation=["route_conversation","answer_question"].includes(task);
  let result;
  // Accept one complete JSON envelope, never arbitrary prose or a partial object.
  const wrapped=conversation && /^```(?:json)?\s*([{][\s\S]*[}])\s*```$/i.exec(raw);
  try { result = JSON.parse(wrapped ? wrapped[1] : raw); } catch { /* No raw provider text in errors. */ }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    // Never use a refusal, an incomplete tool call or an untrusted message as
    // retry permission. A completed assessment with broken JSON can be split.
    const error=new Error("DeepSeek 返回格式无效");
    if (task==="assess" || conversation) error.code="MODEL_FORMAT";
    throw error;
  }
  return result;
}

const failed = reason => ({ status: "failed", results: [], reason });

// https://api-docs.deepseek.com/zh-cn/api/search/
// Never send the seed, ori_question, images, user location or model prompt to the search endpoint.
async function search({ post, query, discoverMusic=false }) {
  const term = typeof query === "string" ? query.trim() : "";
  if (!term || Array.from(term).length > 128) return failed("DeepSeek 检索词须为 1 至 128 个字符，未发送");
  let response;
  try { response = await post("/v1/tools/search", { query: term, count: discoverMusic ? 5 : 8, need_content: discoverMusic===true }); }
  catch (err) {
    if (err.status===429) return failed("检索服务暂时繁忙，未重复请求");
    if ([401,403].includes(err.status)) return {status:"restricted",results:[],reason:"检索服务拒绝本次请求"};
    return failed("DeepSeek 网页检索请求未完成");
  }
  if (response?.error || !Array.isArray(response?.results)) return failed("未获得有效的 DeepSeek 检索记录");
  // The shared adapter layer normalizes candidates before inspect.js verifies original pages.
  return { status: "ok", results: response.results };
}

const deepseek = { compose, structured, search, imageSearch, deepResearch, readPublicUrl };
module.exports = { deepseek };
