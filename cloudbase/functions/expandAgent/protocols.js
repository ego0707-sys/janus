"use strict";

const rows = value => Array.isArray(value) ? value : [];
const parts = data => rows(data?.output).filter(item => item?.type === "message").flatMap(item => rows(item.content));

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

module.exports = { responses, chatCompletions, chat };
