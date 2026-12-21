"use strict";

const rows = value => Array.isArray(value) ? value : [];
const parts = data => rows(data?.output).filter(item => item?.type === "message").flatMap(item => rows(item.content));

// Only fixed categories cross the provider boundary. In particular, never
// echo error.message, param, request IDs or fragments of a rejected key.
const openAIMessages = new Map([
  ["MODEL_REGION","OpenAI 不支持当前服务请求所在的地区。"],
  ["MODEL_AUTH","OpenAI 身份验证失败，请检查 API 密钥和所属项目。"],
  ["MODEL_PERMISSION","OpenAI 拒绝访问，请检查项目权限和访问限制。"],
  ["MODEL_BALANCE","本次请求使用的 OpenAI 余额已耗尽。"],
  ["MODEL_USAGE_LIMIT","本次请求已达到 OpenAI 的用量或支出上限。"],
  ["MODEL_QUOTA","OpenAI 返回额度不足，未说明具体原因。"],
  ["MODEL_UNAVAILABLE","所选 OpenAI 模型不可用或当前项目无权使用，请检查型号和权限。"],
  ["MODEL_BUSY","OpenAI 请求频率受限，请稍后重试。"],
  ["MODEL_REQUEST_LIMIT","OpenAI 限制了本次请求，未说明具体原因。"],
  ["MODEL_PARAMETERS","OpenAI 未接受本次请求参数，请检查所选模型支持的功能。"],
  ["MODEL_OUTPUT_LIMIT","OpenAI 输出达到上限，未返回完整结果。"],
  ["MODEL_TIMEOUT","OpenAI 响应超时或已取消。"],
  ["MODEL_TRANSPORT","无法读取 OpenAI 的完整响应，请稍后重试。"],
  ["MODEL_GATEWAY","GPT 网关调用失败，请稍后重试。"],
  ["MODEL_REFUSAL","OpenAI 未完成本次请求。"],
  ["MODEL_HTTP","OpenAI 服务暂时不可用，请稍后重试。"]
]);

function openAIErrorMessage(error) {
  return error?.provider==="gpt" ? openAIMessages.get(error.code) || "" : "";
}

function openAIError(status, error) {
  const {code,type}=error || {};
  const is=(...keys)=>keys.includes(code) || keys.includes(type);
  let category="MODEL_HTTP";
  // Infrastructure failures do not establish a provider or billing failure.
  if (code==="gateway_failure") category="MODEL_GATEWAY";
  else if (is("request_timeout") || status===408 || status===504) category="MODEL_TIMEOUT";
  else if (is("unsupported_country_region_territory","unsupported_region","country_not_supported") ||
      (status===403 && !code && /^country, region, or territory not supported\.?$/i.test(error?.message)))
    category="MODEL_REGION";
  // https://developers.openai.com/api/docs/guides/error-codes
  // error.type may be insufficient_quota even with a more precise error.code.
  else if (is("credit_balance_exhausted")) category="MODEL_BALANCE";
  else if (is("billing_hard_limit_reached","organization_spend_limit_exceeded",
    "project_spend_limit_exceeded","api_key_spend_limit_exceeded","organization_usage_limit_exceeded"))
    category="MODEL_USAGE_LIMIT";
  else if (is("rate_limit_exceeded","rate_limit_error","slow_down")) category="MODEL_BUSY";
  else if (is("insufficient_quota")) category="MODEL_QUOTA";
  else if (is("model_not_found","model_not_available","model_access_denied","unsupported_model"))
    category="MODEL_UNAVAILABLE";
  else if (is("permission_denied","insufficient_permissions","ip_not_authorized") || status===403)
    category="MODEL_PERMISSION";
  else if (is("invalid_api_key","authentication_error") || status===401) category="MODEL_AUTH";
  else if (status===429) category="MODEL_REQUEST_LIMIT";
  else if (is("max_output_tokens")) category="MODEL_OUTPUT_LIMIT";
  else if (is("content_filter","content_policy_violation","refusal")) category="MODEL_REFUSAL";
  else if (status===400 || (status<500 && is("invalid_request_error"))) category="MODEL_PARAMETERS";
  return Object.assign(new Error(openAIMessages.get(category)),{provider:"gpt",code:category,status,noFallback:true});
}

function json(text) {
  try { return JSON.parse(text); }
  catch { throw new Error("模型返回格式无效"); }
}

// Responses providers can vary in their hosted search options. A generated
// sentence containing a link is never a substitute for tool/citation metadata.
function responses(webOptions) {
  async function send({ post, model, instructions, data, images = [], tokens, useLowEffort }, options) {
    const response = await post("/responses", {
      model, store:false, max_output_tokens:tokens, instructions,
      ...(useLowEffort ? { reasoning:{ effort:"low" } } : {}),
      input:[{ role:"user", content:[
        { type:"input_text", text:JSON.stringify(data) },
        ...images.map(image_url => ({ type:"input_image", image_url, detail:"high" }))
      ] }],
      ...options
    });
    if (response?.status !== "completed" || response.error || parts(response).some(p => !p || p.type === "refusal")) {
      throw new Error("模型未完成本次请求");
    }
    return response;
  }
  return {
    async structured(args) {
      const result = await send(args, {
        text:{ format:{ type:"json_schema", name:args.task, strict:true, schema:args.schema } }
      });
      return json(parts(result).filter(p => p.type === "output_text").map(p => p.text).join(""));
    },
    async search(args) {
      const data = await send({ ...args, data:{ query:args.query } }, { tools:[{ type:"web_search" }], ...webOptions });
      const calls = rows(data.output).filter(item => item?.type === "web_search_call");
      const completed = calls.filter(item => item.status === "completed");
      const annotations = parts(data).flatMap(p => rows(p?.annotations)).filter(a => a?.type === "url_citation");
      const results = [...annotations, ...completed.flatMap(item => rows(item.action?.sources)), ...rows(data.citations)];
      if ((calls.length && !completed.length) || (!results.length && !completed.length && !(data.usage?.num_server_side_tools_used > 0)))
        throw new Error("未获得有效的联网检索记录");
      return { status:"ok", results };
    }
  };
}

async function chat({ post, model, instructions, data, images = [], tokens }, options) {
  const text = JSON.stringify(data);
  const content = images.length ? [{ type:"text", text },
    ...images.map(url => ({ type:"image_url", image_url:{ url } }))] : text;
  const response = await post("/chat/completions", {
    model, max_tokens:tokens, ...options,
    messages:[{ role:"system", content:instructions }, { role:"user", content }]
  });
  const answer = response?.choices?.[0];
  if (answer?.finish_reason==="length" && !response.error)
    throw Object.assign(new Error("模型回答超出长度限制"),{code:"MODEL_OUTPUT_LIMIT"});
  if (response?.error || !Array.isArray(response?.choices) || response.choices.length!==1 ||
      answer?.finish_reason !== "stop" || answer.message?.refusal ||
      (answer.message?.role && answer.message.role!=="assistant") || answer.message?.function_call ||
      answer.message?.tool_calls?.length || typeof answer.message?.content !== "string" || !answer.message.content.trim())
    throw new Error("模型未完成本次请求");
  return answer.message.content;
}

// Basic compatibility mode: JSON object generation, optional vision, no
// hosted search. Output must still pass the same strict local schema checks.
const chatCompletions = {
  async structured(args) {
    const instructions=args.instructions + "\n只返回满足下列 JSON Schema 的 JSON 对象。\n" + JSON.stringify(args.schema);
    return json(await chat({...args,instructions},{response_format:{type:"json_object"}}));
  }
};

module.exports = { responses, chatCompletions, chat, openAIError, openAIErrorMessage };
