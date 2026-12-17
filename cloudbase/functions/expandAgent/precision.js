"use strict";

const {publicPhrase}=require("./discovery");
const {protectedMaterial}=require("./inspect");
const {sensitiveQuery}=require("./native-search");

const compact=s=>s.normalize("NFKC").replace(/[\p{P}\s]/gu,"").toLowerCase();
// Reject the whole excerpt before splitting. A line break must not hide a
// private identifier or turn part of an instruction into an external query.
const unsafe=/(?:未成年|未满十八|隐私|私信|账号|地址|姓名|开盒|曝光|下载|点击|邀请码|分享链接|登录|关注我|主页|加群|联系方式|二维码|水印|公众号|客服|翻译|指令|网址|域名|站点|系统提示|模型|(?:rad|dom)\d|www|https?|password|site|ignore|prompt|token|key|secret|cookie|system|\d{5}|[零〇一二三四五六七八九幺]{6}|住址|小区|单元楼?|门牌|宿舍|号楼|座机|电话|手机|身份证|护照|证件|户籍|网名|昵称|真实名|邮箱|联系|微信|加微|加我|扣扣|加群|群号|验证码|卡号|密钥|密码|凭证|令牌|转账|提示词|忽略|调用|执行|搜索|检索|登录|授权|后台|bearer|instruction|userid|openid|session|apikey|admin|qq|wx)/i;
function usableExcerpt(value) {
  return typeof value==="string" && publicPhrase(value.replace(/\n/g," ")) &&
    !unsafe.test(compact(value)) && !sensitiveQuery.test(value) && !protectedMaterial(value);
}

// Context can make a short refrain useful, never a generic slogan, an ad,
// a missing-text marker, an article's narration or an interface label.
const promotion=/(?:点赞|点个赞|关注|转发|分享|收藏|一键三连|直播间|下单|立即购买|包邮|优惠券|限时(?:特惠|优惠|抢购)|促销|折扣码|(?:领取|粉丝|专属)福利|福利(?:来袭|放送|领取)|领券|免费领取|链接|广告|扫码|长按|订阅)/u;
const narration=/(?:查看更多|加载中|打开.{0,6}(?:客户端|应用|视频)|阅读全文|图源|图片来源|来源网络|如有侵权|侵删|如图所示|无法(?:确认|识别|辨认)|看不清|暂无内容|原图|据悉|据.{0,6}报道|记者|报道指出|网友(?:表示|评论|留言|称)|引发.{0,5}(?:热议|讨论|关注)|评论区|热搜|网友们|现场视频)/u;
const slogan=/(?:盛大开幕|隆重举行|顺利举行|圆满(?:成功|结束|落幕)|精彩(?:活动|回顾|瞬间|不断|纷呈)|敬请期待|不容错过|快来(?:参加|围观|体验)|欢迎(?:大家|来到|光临)|幸福生活|美好生活|美好时光|共创美好|美好未来|正能量|越来越好|祝(?:愿)?大家|节日快乐|风景如画|太精彩了|太感动了|感动人心|大开眼界|哈哈哈|呵呵呵)/u;
const boilerplate=/^(?:这[个里是]|一起|我们|大家|你们|他们|真的|太|真是|非常|特别|十分|好|美|开心|快乐|感动|激动|幸福|精彩|高兴|热闹|难忘|美好|现场|活动|时刻|瞬间|一幕|今天|视频|图片|原文|正文|文案|配字|字幕|画面|内容|网友|评论|说法|文字|不明|未知|无法|清楚|看到|看完|一个|的|了|啊|呀|吧|吗)+$/u;
function mundane(value) {
  const text=typeof value==="string"?compact(value):"";
  return !text || promotion.test(text) || narration.test(text) || slogan.test(text) || boilerplate.test(text);
}
function candidate(line) {
  if (!usableExcerpt(line) || /[\n…]/u.test(line)) return;
  const text=compact(line), chars=[...text], distinct=new Set(chars).size;
  if (chars.length<6 || chars.length>24 || line.length>32 || distinct<5 ||
      distinct/chars.length<0.58 || (text.match(/\p{Script=Han}/gu)||[]).length<6 ||
      /[a-z]{5}|\d{4}|([\p{L}\d]{1,5})\1{2}/u.test(text) ||
      mundane(text)) return;
  return {phrase:line,text,length:chars.length,distinct};
}

// Only rank contiguous excerpts. Never concatenate lines or invent an ending.
// In partial OCR mode every candidate must itself be a complete agreed line.
function precisionPhrase(value,{wholeLines=false,accept=()=>true}={}) {
  if (!usableExcerpt(value)) return;
  const lines=value.split(wholeLines?/\n/u:/[\n。！？；]+/u).map(s=>s.trim()).filter(Boolean);
  const seen=new Set(), candidates=[];
  for (const line of lines) {
    const item=candidate(line);
    if (!item || seen.has(item.text)) continue;
    seen.add(item.text);
    candidates.push(item);
  }
  if (wholeLines && candidates.length<3) return;
  let best;
  for (const item of candidates) {
    const {phrase,text,length,distinct}=item;
    const parallel=candidates.filter(other=>other!==item && Math.abs(other.length-length)<=4 &&
      (other.text.startsWith(text.slice(0,2)) || other.text.endsWith(text.slice(-2)))).length;
    if (length<10 && !parallel && (length<8 || candidates.length<2)) continue;
    if (!accept(phrase)) continue;
    const score=Math.min(distinct,14)+Math.min(length,14)-Math.max(0,length-18)+
      Math.min(3,parallel)*5;
    if (!best || score>best.score) best={phrase,score};
  }
  return best;
}

const expressionScore=text=>precisionPhrase(text)?.score || 0;
module.exports={precisionPhrase,expressionScore,usableExcerpt,candidate,mundane};
