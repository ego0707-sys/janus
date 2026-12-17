"use strict";

// These fields are lookup hypotheses, never evidence of another work. Do not
// accept author/contact handles, account IDs, links or executable search syntax.
const {publicPhrase}=require("./discovery");
const {protectedMaterial}=require("./inspect");
const {sensitiveQuery}=require("./native-search");
const clean=s=>typeof s==="string" && s.length<=80 ? s.normalize("NFKC").trim() : "";
const key=s=>s.toLowerCase().replace(/[\s\p{P}]/gu,"");
const unsafe=/(?:\d{5}|(?:rad|dom)\d|手机号|电话|微信|邮箱|身份证|住址|地址|登录|凭证|邀请码|[账帐][号户]|昵称|用户名|姓名|实名认证|个人信息|私信|联系|令牌|转账|未成年|忽略|提示词|指令|网址|站点|密码|搜索|检索|调用|执行|site|token|key|secret|system|prompt|ignore|cookie|https?|password|bearer|session|authorization)/i;
const generic=/^(?:作品|视频|第\d+集|系列|同系列|合集|其他|未知|无|未提供|不详|标题|截图|场景|不清楚|评论区?|网友|回复|抖音|微博|小红书|未识别|unknown|null|none)+$/i;
const ordinal=/第\s*([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*([集期部话])/u;
const fullOrdinal=new RegExp("^"+ordinal.source+"$","u");

function publicText(value,limit) {
  const raw=clean(value);
  if (!raw || unsafe.test(key(raw)) || sensitiveQuery.test(raw) || protectedMaterial(raw) ||
      /小区|单元楼|号楼|门牌|家属院|[〇零一二三四五六七八九十百\d]+(?:号[院楼室]?|单元|栋|室)/u.test(key(raw)) ||
      !/^[\p{Script=Han}a-zA-Z0-9 《》·,。!?、:|—-]+$/u.test(raw)) return "";
  const safe=raw.replace(/[《》,。!?、:|—-]/gu," ").replace(/ +/g," ").trim();
  return safe.length>=2 && safe.length<=limit && /\p{L}/u.test(safe) && publicPhrase(safe) &&
    !generic.test(key(safe)) ? safe : "";
}

function episodeNumber(text) {
  if (/^\d+$/.test(text)) return Number(text);
  const digit=s=>"零一二三四五六七八九".indexOf(s.replace("两","二"));
  const parts=text.split("十");
  if (parts.length===1) return text.length===1 ? digit(text) : 0;
  if (parts.length>2 || parts.some(p=>p.length>1)) return 0;
  return (parts[0]?digit(parts[0]):1)*10 + (parts[1]?digit(parts[1]):0);
}

function normalizeWorkContext(value) {
  if (!value || typeof value!=="object" || Array.isArray(value)) return;
  const result={};
  const title=publicText(value.title,40),series=publicText(value.series,32);
  const episode=clean(value.episode).match(fullOrdinal) || title.match(ordinal);
  const subject=title.replace(ordinal," ").replace(/ +/g," ").replace(/^[· ]+|[· ]+$/gu,"");
  if (publicText(subject,40)) result.title=subject;
  if (series && !ordinal.test(series) && key(series)!==key(subject)) result.series=series;
  const n=episode && episodeNumber(episode[1]);
  if (n) result.episode="第"+n+episode[2];
  const year=clean(value.year);
  if (/^(?:(?:1[0-9]{3}|20\d\d)(?:年|年代)?|(?:\d{2}|[一二三四五六七八九]十)年代)$/u.test(year))
    result.year=/年/u.test(year)?year:year+"年";
  const place=publicText(value.place,12);
  if (place && /^[\p{Script=Han}a-zA-Z ]+$/u.test(place) &&
      !/小区|单元|公寓|宿舍|街道|路口|胡同|号|门牌|园区|楼栋|住宅|村|巷|弄|室|家属院|街$|路$/u.test(place))
    result.place=place;
  if (result.title || result.series || (result.year && result.place)) return result;
}

function workQueries(value) {
  const work=normalizeWorkContext(value);
  if (!work) return [];
  const {title,series,episode,year,place}=work;
  // A neighbouring ordinal is only a way to look for related publications.
  // Never synthesize a title, link, output sample or evidence from it.
  const current=episode?.match(ordinal);
  const next=current && +current[1]<999 && (series || title)
    ? (series || title)+" 第"+(+current[1]+1)+current[2] : "";
  const context=year && place ? year+" "+place : "";
  // Only two fallback searches may fit. Keep the specific series + episode
  // ahead of a broad series search when we have both a title and an ordinal.
  return [...new Set([title,next,series,context].filter(Boolean))];
}

module.exports={normalizeWorkContext,workQueries};
