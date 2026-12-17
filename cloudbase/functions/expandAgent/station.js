"use strict";

const {validWork}=require("./browser");
const {validShots,reviewBrowser}=require("./browser-review");
const {staysOffline}=require("./learning");

// The only client-controlled fields are the declared area of each upload
// and an optional public work URL. The query and scope belong to the parent.
function readStation(input,review) {
  const shots=review?.shots;
  if (!input.web || !input.autoSearch || !input.continueRunId || input.sourceIndex!==-1 ||
      input.text!=="巡查抖音截图，筛选值得追查的线索" || input.clueIds.length ||
      input.useBrowserReport || input.searchUploadedImages || !input.images.length ||
      !Array.isArray(shots) || shots.length!==input.images.length ||
      Object.keys(review).some(k=>k!=="shots") || new Set(input.images).size!==shots.length) return;
  const normalized=[];
  for (const meta of shots) {
    if (!["search","work","comments"].includes(meta?.kind) ||
        Object.keys(meta).some(k=>k!=="url" && k!=="kind") ||
        (meta.url!==undefined && (meta.kind==="search" || !validWork(meta.url)))) return;
    normalized.push({kind:meta.kind,...(meta.url ? {url:meta.url} : {})});
  }
  return {shots:normalized};
}

function stationContext(input,parent) {
  const task=parent.reply?.browserTask;
  if (!task || !parent.input.web || parent.offline || staysOffline(input,parent) ||
      input.continueRunId!==parent.id || !input.route || input.route!==parent.input.route ||
      input.model!==parent.input.model || !input.web || !input.autoSearch ||
      input.stationReview.shots.length!==input.images.length) return;
  const shots=input.stationReview.shots.map((meta,i)=>({...meta,image:input.images[i]}));
  if (validShots(task,shots)) return {task,shots,objective:parent.reply.focus};
}

async function stationReply({task,shots,objective},tools,signal) {
  const review=await reviewBrowser({task,shots,objective,tools,signal});
  const count=review.items.length;
  const text=count ? "筛出 "+count+" 条待复核内容。"+(review.status==="partial"?"部分截图未能完整核读。":"") :
    ({failed:"未能读清截图，请检查截图类型和清晰度。",restricted:"截图受限或含敏感信息，已停止读取。",
      partial:"可读部分未发现相关文字，其余截图未能核读。",done:"在可读区域没有找到相关文字。"})[review.status];
  // The next task is still click-to-open. Never turn a member's screenshot
  // or an extracted sentence into a network request or a verified post.
  let browserTask=review.query ?
    {mode:"explore",query:review.query,urls:[],bodyOnly:!!task.bodyOnly} : task;
  // An uploaded work or comment can supply a precise next destination.
  // Only accept the link the member attached to that specific readable
  // screenshot. Never lift a URL from OCR or a neighbouring search card.
  if (task.mode==="explore") {
    const links=review.items.filter(item=>item.kind!=="candidate" && validWork(item.url) &&
      item.url===shots[item.shotIndex]?.url).map(item=>item.url);
    if (links.length) {
      const count=browserTask.queries?.length || Number(!!browserTask.query);
      const urls=[...new Set([...links,...(browserTask.urls || []).filter(validWork)])].slice(0,6-count);
      browserTask={...browserTask,urls,...(!review.query ? {sourceFirst:true} : {})};
    }
  }
  return {role:"reply",kind:"reply",text,discovery:true,needsSearch:true,searchUsed:false,
    stationReview:review,browserTask,sources:[],checks:review.checks.map(({shotIndex,status,reason})=>({
      query:"截图 "+(shotIndex+1),status,reason})),
    stats:{rounds:0,searches:0,traced:0,verified:0,reposts:0,duplicates:0,pending:0,topics:0,matches:0}};
}
module.exports={readStation,stationContext,stationReply};
