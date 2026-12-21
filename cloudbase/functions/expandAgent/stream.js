"use strict";

const {openAIError,openAIErrorMessage}=require("./protocols");

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_PREVIEW = 12000;

// Incremental JSON-string reader, restricted to the exact direct-answer prefix.
// Once a key, value or order differs, this response can never produce a preview.
function directAnswer(onPreview) {
  const prefix = ["{", '"needsSearch"', ":", "false", ",", '"summary"', ":", '"'];
  let token = 0, offset = 0, value = "", escape = "", high = "", done = false;
  return async delta => {
    if (done || !onPreview) return;
    const before = value.length;
    for (let i = 0; i < delta.length; i++) {
      let c = delta[i];
      if (token < prefix.length) {
        if (!offset && /[ \t\r\n]/.test(c)) continue;
        if (prefix[token][offset++] !== c) { done = true; break; }
        if (offset === prefix[token].length) { token++; offset = 0; }
        continue;
      }
      if (escape) {
        escape += c;
        if (escape[1] === "u" && escape.length < 6) continue;
        c = JSON.parse('"' + escape + '"');
        escape = "";
      } else if (c === "\\") {
        escape = c;
        continue;
      } else if (c === '"') {
        done = true;
        break;
      } else if (c < " ") throw new Error();

      // Neither a split Unicode escape nor the preview limit may expose half a pair.
      if (high) {
        if (!/[\udc00-\udfff]/.test(c)) throw new Error();
        c = high + c;
        high = "";
      } else if (/[\ud800-\udbff]/.test(c)) {
        high = c;
        continue;
      } else if (/[\udc00-\udfff]/.test(c)) throw new Error();
      if (value.length + c.length > MAX_PREVIEW) { done = true; break; }
      value += c;
    }
    if (value.length > before) await onPreview(value);
  };
}

// SSE lines can end at LF, CR or CRLF. A UTF-8 code point or CRLF can span reads.
async function* lines(body) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, partial = "", cr = false;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error();
    const text = decoder.decode(chunk, { stream: true });
    if (!text) continue;
    let start = cr && text[0] === "\n" ? 1 : 0;
    cr = text.endsWith("\r");
    for (let i = start; i < text.length; i++) {
      if (text[i] !== "\n" && text[i] !== "\r") continue;
      yield partial + text.slice(start, i);
      partial = "";
      if (text[i] === "\r" && text[i+1] === "\n") i++;
      start = i + 1;
    }
    partial += text.slice(start);
  }
  decoder.decode(); // Reject truncated UTF-8 sequences.
  if (partial) throw new Error();
}

async function readResponseStream(response, onPreview, body, onProgress, officialGPT=false) {
  const preview = directAnswer(onPreview);
  let completed, name = "", data = [];
  try {
    for await (const line of lines(response.body)) {
      if (line) {
        if (line.startsWith("event:")) name = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        continue;
      }
      const event = name;
      name = "";
      if (!data.length) continue; // Heartbeat or comment.
      const payload = data.join("\n");
      data = [];
      if (completed && payload.trim() === "[DONE]") continue;
      if (completed) throw new Error();
      const record = JSON.parse(payload);
      const type = record.type || event;
      if (officialGPT) {
        if (type==="response.incomplete")
          throw openAIError(200,{code:record.response?.incomplete_details?.reason});
        if (type==="error" || type==="response.failed" || record.error)
          throw openAIError(200,record.response?.error || record.error || record);
        if (type==="response.refusal.delta" || type==="response.refusal.done")
          throw openAIError(200,{code:"refusal"});
      }
      if (!type || (event && event !== "message" && type !== event) || record.error ||
          ["error", "response.failed", "response.incomplete", "response.cancelled", "response.refusal.delta", "response.refusal.done"].includes(type)) {
        throw new Error();
      }
      if (type === "response.output_text.delta") {
        if (typeof record.delta !== "string") throw new Error();
        if (record.delta.trim()) onProgress?.();
        await preview(record.delta);
      } else if (type === "response.completed") {
        completed = record.response;
        if (completed?.status !== "completed" || completed.error || completed.incomplete_details || !Array.isArray(completed.output)) throw new Error();
      }
    }
    if (!completed || data.length || name) throw new Error();
    return completed;
  } catch (error) {
    if (officialGPT && openAIErrorMessage(error)) throw error;
    // Provider errors, partial JSON, reasoning text and callback errors are private.
    throw new Error("模型流式响应未完整结束");
  }
}

// Kimi emits Chat Completions chunks. Forward only content deltas, never
// reasoning_content, tool arguments, usage chunks or raw transport errors.
async function readChatStream(response,onPreview,body,onProgress) {
  let model,content="",stopped=false,done=false;
  const preview=body.response_format ? directAnswer(onPreview) : async () => {
    if (content.length<=MAX_PREVIEW) await onPreview(content);
  };
  try {
    for await (const line of lines(response.body)) {
      if (!line || line.startsWith(":") || line==="event: message") continue;
      if (done || !line.startsWith("data:")) throw new Error();
      const data=line.slice(5).trim();
      if (data==="[DONE]") { done=true; continue; }
      const chunk=JSON.parse(data);
      if (chunk.error || !Array.isArray(chunk.choices) || chunk.choices.length>1) throw new Error();
      if (chunk.model) {
        if (model && model!==chunk.model) throw new Error();
        model=chunk.model;
      }
      const choice=chunk.choices[0];
      if (!choice && !chunk.choices.length && chunk.usage) continue;
      if (stopped || !choice || (choice.index ?? 0)!==0) throw new Error();
      const {delta,finish_reason:finish}=choice;
      if (!delta || delta.refusal || delta.tool_calls?.length || delta.function_call ||
          (delta.role && delta.role!=="assistant") || (finish!=null && finish!=="stop")) throw new Error();
      if (delta.content!=null && typeof delta.content!=="string") throw new Error();
      // Reasoning is progress for the idle clock only. Never send it to the
      // preview callback or store it in the assembled message.
      if (delta.content?.trim() || (typeof delta.reasoning_content==="string" && delta.reasoning_content.trim()))
        onProgress?.();
      if (delta.content) {
        content+=delta.content;
        await preview(delta.content);
      }
      stopped=finish==="stop";
    }
    if (!done || !stopped || !content.trim()) throw new Error();
    return {model,choices:[{finish_reason:"stop",message:{role:"assistant",content}}]};
  } catch {
    throw new Error("模型流式响应未完整结束");
  }
}

module.exports = { readResponseStream, readChatStream };
