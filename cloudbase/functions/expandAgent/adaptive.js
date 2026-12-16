"use strict";

const {publicPhrase} = require("./discovery");

// Keep the event independent of any later article, search snippet or skill.
// In particular never turn text from a rejected/irrelevant page into a query.
const normalized = text => String(text || "").normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
const unsafe = /(?:\d{5}|(?:rad|dom)\d+|微信|隐私|个人|姓名|地址|登录|密码|凭证|邀请码|账号|联系|令牌|转账|未成年|忽略|提示词|指令|网址|站点|site|token|key|secret|system|prompt|ignore|cookie|https?)/i;
const generic = /^(?:同一|相同|类似|可能|相关|其他|不同|未知|搜索|查找|平台|原帖|话术|网友|画面|场景|地点|人物|动作|评论区?|视频|文章|图片|截图|文字|事件|标题|文案|原文|微博|推特|抖音|小红书|转述|来源|报道|社交媒体|二创|改图|配图|讨论|表达)+$/;
function validTerm(value) {
  if (typeof value !== "string") return "";
  const term=value.normalize("NFKC").trim().replace(/\s+/g," ");
  const key=normalized(term);
  return key.length>=2 && key.length<=24 && publicPhrase(term) &&
    /^[\p{Script=Han}a-zA-Z0-9 ]+$/u.test(term) && /\p{L}/u.test(term) &&
    !unsafe.test(key) && !generic.test(key) ? term : "";
}

function eventAnchor(plan,original,anchor,skipComments,noImages) {
  const scene=validTerm(original?.scene);
  const planned=[plan.focus,...(plan.queries || []),...(plan.directions || []).map(x=>x?.query),scene]
    .map(normalized);
  const words=(original?.words || []).map(normalized);
  const terms=[];
  for (const raw of Array.isArray(plan.eventTerms) ? plan.eventTerms.slice(0,8) : []) {
    const term=validTerm(raw), key=normalized(term);
    if (!term || words.some(w=>w.includes(key)) || terms.some(w=>normalized(w).includes(key))) continue;
    if (scene && !planned.some(s=>s.includes(key))) continue;
    if (skipComments && /留言|评论|跟帖|回复/.test(term) || noImages && /图片|画面|配图|截图|视频/.test(term)) continue;
    terms.push(term);
    if (terms.length===4) break;
  }
  const combined=terms.join(" ");
  const main=terms.length>=2 && normalized(combined).length>=5 ? combined :
    scene || validTerm(anchor) || terms[0];
  if (!main || normalized(main).length<4 || !publicPhrase(main) || unsafe.test(normalized(main)) ||
      skipComments && /留言|评论|跟帖|回复/.test(main) || noImages && /图片|画面|配图|截图|视频/.test(main)) return;
  return {main,hasTerms:terms.length>=2};
}

// A signal changes the route, never the evidence standard. Stay in the
// existing second window and require a real new quotation for a third.
function redirect({anchor,observations,blocked,missed,grounded,scope,readImages,preferCross,site,external}) {
  if (!anchor) return [];
  const missingVariant=readImages && observations.some(row=>row.report) &&
    !observations.some(row=>row.variant);
  if (!missingVariant && (grounded || observations.some(row=>row.useful))) return [];
  const offTopic=observations.some(row=>row.offTopic);
  const empty=observations.length && observations.every(row=>!row.event);
  if (!missingVariant && !blocked && !offTopic && !empty && !(missed && anchor.hasTerms)) return [];
  if (blocked && !scope.allowCross) return [];
  const reason=missingVariant ? "已读到同一事件的转述，尚未看到可比对的改图" :
    blocked ? "首轮候选原页访问受限" :
    offTopic ? "首轮候选偏题或只有画面相似" : empty ? "首轮没有提取到可核对的事件依据" : "首轮未找到可读候选";
  const options=[];
  const add=(route,kind,suffix,description) => {
    const domain=route==="retelling" && external ? "site:"+external+" " :
      (route==="retelling" || route==="report") && site ? "-site:"+site+" " : "";
    const query=domain+anchor.main+" "+suffix;
    options.push({kind,query,route,hypothesis:reason+"，"+description+"。"});
  };
  if (scope.allowCross) {
    if (scope.reports && !missingVariant) add("report","scene","公开报道","从公开报道核对事件、动作和时间");
    if (scope.reposts) add("retelling","scene",missingVariant ? "配字 改图" : "网友 转发",
      missingVariant ? "查其他平台传播的改图和配字" : "从其他平台的公开转述找原始用词");
    if ((external || preferCross) && options.length>1) options.reverse();
  }
  if (readImages) add("visual","variant","配字 改图","查同一事件的改图和重新配字");
  if (!scope.allowCross) {
    if (!site) return [];
    add("text","variant","不同说法","在指定范围内查找不同措辞");
    for (const option of options) option.query="site:"+site+" "+option.query;
  }
  // Keep complementary media in the second slot when the first round has
  // borrowed a search. Both external paths are useful after a login wall.
  if (!blocked && options.length===3) options.splice(1,0,options.pop());
  return options;
}

// A search-result index, utility or chat window can echo the requested
// phrase verbatim. It does not establish a publication or its author.
function publicationSurface(page,finding) {
  const title=String(page.title || "").slice(0,200);
  const sample=title+" "+String(page.text || "").slice(0,400);
  if (/工具页|在线(?:转换|制作|生成|编辑)工具|(?:文字|表情包|图片|文案|海报)生成器|(?:粘贴|输入).{0,12}(?:一键生成|立即生成)/.test(sample)) return "tool";
  if (/主页网格|个人主页|作品网格|个人空间|用户主页|作品列表|账号主页/.test(title) ||
      /(?:关注|获赞)\s*\d+.{0,15}粉丝\s*\d+.{0,20}(?:获赞|作品|喜欢|收藏)/.test(sample)) return "profile";
  if (/聊天记录|群聊窗口|聊天窗口|私信列表|聊天页面|聊天界面|聊天室/.test(title) ||
      /^(?:群聊|聊天记录|私信对话|聊天窗口|聊天界面)(?:[：:\s]|$)/.test(String(page.text || "").trim())) return "chat";
  return finding.surface;
}

function samePicture(item,previous) {
  if (!item.imageHash || /(?:avatar|favicon|logo|icon|placeholder|default)/i.test(item.imageUrl || "") ||
      ["different","uncertain"].includes(item.imageComparison?.relation)) return;
  const quote = value=>normalized(String(value || "").split("\n")[0]);
  const body=quote(item.evidence), text=quote(item.imageText);
  return previous.find(other=>{
    if (!other.verified || item.imageHash!==other.imageHash ||
        /(?:avatar|favicon|logo|icon|placeholder|default)/i.test(other.imageUrl || "") ||
        ["different","uncertain"].includes(other.imageComparison?.relation)) return false;
    const prior=quote(other.evidence);
    return (text.length>=6 && text===quote(other.imageText)) ||
      (Math.min(body.length,prior.length)>=10 && (body.includes(prior) || prior.includes(body)));
  });
}

module.exports={eventAnchor,redirect,publicationSurface,samePicture};
