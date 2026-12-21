"use strict";

// Display-only estimates for GPT-6.3 Astra Standard, in integer micro-USD.
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/prompt-caching
const count=n=>Number.isSafeInteger(n) && n>=0;

function gptUsage(data) {
  const unknown={calls:1,measured:0,inputTokens:0,outputTokens:0,cachedTokens:0,webSearches:0,estimatedMicroUsd:0};
  try {
    const usage=data?.usage;
    const input=usage?.input_tokens,output=usage?.output_tokens,details=usage?.input_tokens_details;
    const reads=details?.cached_tokens ?? 0;
    // Retain the higher estimate for cacheable input when writes aren't reported.
    const writes=details?.cache_write_tokens ?? (input>=1024 ? input-reads : 0);
    const reported=usage?.num_server_side_tools_used ?? 0;
    // A truncated response can still have valid, billable token counts.
    if(![input,output,reads,writes,reported].every(count) || !input || reads+writes>input ||
       (usage.total_tokens!=null && usage.total_tokens!==input+output))return unknown;
    const actions=Array.isArray(data.output) ? data.output.filter(item=>item?.type==="web_search_call").length : 0;
    const webSearches=Math.max(actions,reported);
    const long=input>272000;
    const estimatedMicroUsd=((input-reads-writes)*8+writes*10)*(long?2:1)+
      Math.ceil(reads*(long?4:2)/5)+output*(long?60:40)+webSearches*10000;
    if(!count(estimatedMicroUsd))return unknown;
    return {calls:1,measured:1,inputTokens:input,outputTokens:output,cachedTokens:reads,webSearches,estimatedMicroUsd};
  } catch {
    return unknown;
  }
}

module.exports={gptUsage};
