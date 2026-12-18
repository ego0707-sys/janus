"use strict";

const {readPublicJSON,protectedMaterial}=require("./inspect");
const {publication}=require("./work-links");
const {primaryTrack,safeComment}=require("./work-routes");

// This reader only sees the first public discussion page for a music-labelled
// video. No session, cookie, arbitrary host, account lookup or pagination.
const service="https://api.bilibili.com";
const failure=reason=>({status:"failed",reason});
const unavailable=()=>({status:"restricted",reason:"平台限制读取这条作品的公开评论，已停止。"});
const compact=s=>s.normalize("NFKC").replace(/[\s·]/gu,"");
function workOf(page) {
  const work=publication(page.url),track=primaryTrack(page);
  if (!work || !track || page.status!=="ok" || page.externalLead || page.comments?.trim() ||
      page.commentStatus==="restricted" || page.commentStatus==="empty") return;
  if (page.requestedUrl && publication(page.requestedUrl)?.key!==work.key) return;
  const id=work.url.match(/^https:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[0-9a-zA-Z]{10})$/)?.[1];
  return id && {id,track};
}

// Never pass through an account, reply link, thread identity, or neighbouring
// line. A hit must be attributable to one reply on the exact video.
function quotations(data,aid,accept) {
  const quotes=new Set(),seen=new Set();
  const roots=[...list(data.hots),...list(data.replies)];
  const onPage=row=>row && String(row.oid)===String(aid) && row.type===1 && row.state===0 &&
    !row.invisible && !row.deleted && !row.reply_control?.is_up_self && !row.content?.members?.length;
  let matched=0,examined=0;
  for (const root of roots) {
    if (!onPage(root)) continue;
    for (const row of [root,...list(root.replies).slice(0,3)]) {
      if (!onPage(row) || row!==root && (!root.rpid || String(row.root)!==String(root.rpid))) continue;
      if (++examined>40) break;
      const message=row.content?.message;
      if (typeof message!=="string" || !message.trim()) continue;
      if (seen.has(message)) continue;
      seen.add(message);
      matched++;
      if (message.length>1000 || /[@＠]|(?:回复|回覆|昵称|用户|ID|账号|主页|私信)\s*[:：]|https?:|网址|\d{5}/iu.test(message) ||
          /^\s*(?:回复\s*|回覆\s*)?[^\s:：]{1,24}[:：]|^\s*(?:回复|回覆|用户|网友|楼主|层主)/mu.test(message) ||
          protectedMaterial(message)) continue;
      const part=message.split(/(?<=[。！？!?])|[\r\n]+/u).map(s=>s.trim())
        .map(s=>s.replace(/^(?:\[[\u3400-\u9fff]{1,8}\]\s*)+|(?:\s*\[[\u3400-\u9fff]{1,8}\])+$/gu,"").trim())
        .find(s=>s.length>=4 && s.length<=96 && safeComment(s) && accept(s));
      if (part) quotes.add(part);
      if (quotes.size===3) break;
    }
    if (quotes.size===3 || examined>=40) break;
  }
  if (!matched && roots.length) return failure("评论的作品归属或可见性无法确认。");
  if (!matched) return {status:"empty",reason:"公开首屏未展示可核对的评论。"};
  return {status:quotes.size?"hit":"miss",quotes:[...quotes],sampleSize:matched,reason:quotes.size?
    "已核对同一作品下的公开评论。":"首屏抽查 "+matched+" 条不同的公开留言，未见可引用的主题原话。"};
}
function list(items) {return Array.isArray(items)?items.slice(0,20):[];}

function publicComments({signal,read=readPublicJSON,deadlineMs=Infinity}) {
  let stopped=false;
  // A duration check can rule out a candidate before any reply is read.
  // Allow one substitute from pages already opened, never a fifth thread.
  let workLimit=4;
  const seen=new Set();
  async function lookup(path,timeout) {
    const result=await read(service+path,timeout);
    if (result?.status==="restricted") return unavailable();
    if (result?.status!=="ok") return failure("公开评论服务未返回可核对的结果。");
    if (result.data?.code!==0) return unavailable();
    if (!result.data.data || typeof result.data.data!=="object") return failure("未读到公开作品数据。");
    return result;
  }
  async function readOne(id,accept,shortVideo) {
    const clock=AbortSignal.timeout(8000);
    const timeout=signal?AbortSignal.any([signal,clock]):clock;
    const info=await lookup("/x/web-interface/view?bvid="+id,timeout);
    if (info.status!=="ok") return info;
    const v=info.data.data;
    if (v.bvid!==id || !Number.isSafeInteger(v.aid) || v.aid<1 || v.videos!==1 || v.state!==0 ||
        !Number.isFinite(v.duration) || v.duration<=0) return failure("无法唯一确认视频编号、分集或时长。");
    if (v.rights?.pay || v.rights?.is_stein_gate || v.rights?.arc_pay || v.is_upower_exclusive ||
        v.is_upower_play || v.is_upower_preview) return unavailable();
    if (shortVideo && v.duration>180)
      return {status:"skip",duration:v.duration,reason:"作品时长超过三分钟，未作为短视频抽查评论。"};
    if (v.stat?.reply===0)
      return {status:"empty",duration:v.duration,replyCount:0,reason:"平台显示 0 条评论，未抽样。"};
    const replies=await lookup("/x/v2/reply?type=1&oid="+v.aid+"&pn=1&ps=20&sort=2",timeout);
    if (replies.status!=="ok") return replies;
    const data=replies.data.data;
    if (data.control?.input_disable && !list(data.replies).length && !list(data.hots).length) return unavailable();
    return {...quotations(data,v.aid,accept),duration:v.duration};
  }

  return async ({page,known,accept,shortVideo})=>{
    const work=workOf(page);
    if (!work || stopped || seen.has(work.id) || seen.size>=workLimit || signal?.aborted ||
        deadlineMs-Date.now()<15000 || known.some(n=>compact(n)===work.track.name)) return;
    seen.add(work.id);
    try {
      const result=await readOne(work.id,accept,shortVideo);
      if (result.status==="skip") workLimit=5;
      if (result.status==="restricted") stopped=true;
      return result;
    } catch {return failure("本轮未能完成公开评论核对。");}
  };
}
module.exports={publicComments};
