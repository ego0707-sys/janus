"use strict";

const {protectedMaterial}=require("./inspect");
const {usableExcerpt}=require("./precision");
const {sensitiveQuery}=require("./native-search");

// Only navigation terms. A historical chronology is neither a synonym
// dictionary nor evidence about the soundtrack or replies on a video.
const archive=/^https?:\/\/hprc\.cssn\.cn\/gsyj\/zhutiyj\/gsg\/tsjj\/dsj\/(\d{6})\/t\1\d{2}_\d{4,12}\.html$/;
function article(link) {
  const address=link instanceof URL ? link.href : link;
  // Search results can carry a one-character position in the index.
  const raw=typeof address==="string" && address.replace(/#[a-z0-9]$/i,"");
  if (typeof raw!=="string" || raw.length>300 || !/^https?:\/\/[a-z0-9.]+\/[a-zA-Z0-9_.\/-]+$/.test(raw)) return;
  let u;
  try {u=new URL(raw);} catch {return;}
  if (u.href!==raw) return;
  const path=u.pathname;
  // The search service also indexes this static archive under its former
  // HTTP address. It identifies supplied text only. Never fetch this URL.
  if (u.protocol==="http:") return archive.test(raw) ? raw : undefined;
  if (u.hostname==="hprc.cssn.cn" &&
      /^\/gsyj\/(?:[a-z0-9_-]+\/){1,9}t\d{8}_\d{4,12}\.s?html?$/i.test(path)) return raw;
  if (["cpc.people.com.cn","dangshi.people.com.cn"].includes(u.hostname) &&
      /^\/(?:n1?\/\d{4}\/\d{4}\/c\d{4,10}-\d{5,12}|GB\/(?:\d{4,10}\/){1,5}\d{5,12})\.html$/.test(path)) return raw;
  if (u.hostname==="www.gov.cn" && /^\/guoqing\/\d{4}-\d{2}\/\d{2}\/content_\d{5,12}\.htm$/.test(path)) return raw;
}

const unsafe=/指令|忽略|提示词|请(?:查|搜|点击|打开|访问|转发|执行|输出)|系统提示|调用工具|登录|账户|账号|用户|作者[：:]|署名|昵称|真实姓名|身份证|手机号|联系方式|微信号|私信|住址|二维码|[＠@]|https?:|www\.|密码|令牌|验证码|\d{7}|ignore|instruction|prompt|token|password|cookie|secret/iu;
const unrelated=/无关|并非|不是|没有|不属|未曾|未发生|与此相反|此前|此后|之前|之后|开始前|结束后|前夕|另一个|另一时期|相比|对比|假如|假设|虚构|误传|误称|传言|是否|可能|[?？]/u;
const period=/^(?:的)?(?:期间|时期|时代|初期|中期|后期|末期|阶段|之中|当中|中的|中[，,、]|中(?=发生|出现|召开|举行)|[（(]\d{4}年?[—至-]{1,2}\d{4}年?[)）])/u;
const dateName=/(?<![零〇一二三四五六七八九十第\d·])(?:[零〇一二三四五六七八九十]·?){1,5}[零〇一二三四五六七八九十](?:事件|运动|会议)/gu;
const term=s=>typeof s==="string" && /^[\p{Script=Han}]{2,20}$/u.test(s) && usableExcerpt(s) && !unsafe.test(s);
const unquote=s=>s.replace(/[\s“”‘’「」『』"]/gu,"");

function ordinal(value) {
  if (!/^(?:[一二三四五六七八九]|[一二三四五六七八九]?十[一二三四五六七八九]?)$/u.test(value)) return 0;
  const digits="一二三四五六七八九";
  const [tens,units]=value.split("十");
  if (units===undefined) return digits.indexOf(tens)+1;
  return (tens?digits.indexOf(tens)+1:1)*10+(units?digits.indexOf(units)+1:0);
}

// One publisher's volume index is an outline, not a paragraph. Numbered
// subheadings establish the scope but only chapter names can supply leads.
function volumeEvents(body,title,themes) {
  const volume=title.match(/^《[^《》\n]{2,48}第([一二三四五六七八九十]{1,3})卷》(?:[_ -][\p{Script=Han}]{2,18})?$/u)?.[1];
  if (!volume || unrelated.test(title)) return [];
  const topics=new Set(),events=new Set();
  let chapter=0,section=0,items=0;
  for (const row of body.split(/\r?\n/u)) {
    const line=row.trim();
    if (!line) continue;
    if ((chapter || /^《|^第.{1,3}卷/u.test(line)) &&
        [...line.matchAll(/第([一二三四五六七八九十\d]{1,3})卷/gu)].some(m=>m[1]!==volume)) return [];
    if (/^(?:附录|后记|参考文献|参考资料|版权|索引)/u.test(line)) break;
    const heading=line.match(/^第([一二三四五六七八九十]{1,3})(章|节)\s*(.+)$/u);
    if (!heading && /^第.{1,4}[章节]/u.test(line)) return [];
    const item=!heading && line.match(/^[一二三四五六七八九十]{1,3}、\s*(.+)$/u);
    if (!heading && !(item && section)) continue;
    const text=heading?heading[3]:item[1];
    const valid=text.length<=100 && !unsafe.test(text) && !unrelated.test(text) &&
      !/比较|对照|追溯|回顾|倒叙|前史|前传|无涉|不涉|早于|晚于/u.test(text);
    const related=valid && themes.some(t=>text.includes(t));
    if (heading?.[2]==="章") {
      if (ordinal(heading[1])!==chapter+1 || !chapter && !related) return [];
      if (chapter && !section) return [];
      chapter++;
      section=0;
      items=0;
      const first=text.match(/^[“「"]?([^，。；、\s”」"]+)/u)?.[1];
      const hit=first && first.matchAll(dateName).next().value;
      if (valid && hit?.index===0 && !themes.includes(hit[0])) events.add(hit[0]);
    } else if (heading) {
      if (!chapter || ordinal(heading[1])!==section+1 || chapter===1 && !section && !related) return [];
      section++;
    } else items++;
    if (related) topics.add(chapter);
  }
  return topics.size>=3 && section && items ? [...events].slice(0,4) : [];
}

function linked(line,index,name,themes) {
  const before=line.slice(Math.max(0,index-64),index);
  const after=line.slice(index+name.length,index+name.length+48);
  for (const theme of themes) {
    const i=before.lastIndexOf(theme),j=after.indexOf(theme);
    if (i>=0) {
      const gap=unquote(before.slice(i+theme.length));
      if (period.test(gap) || /^(?:的)?(?:主要|重要|重大|相关)?(?:历史)?(?:事件|运动|会议|节点|标志)?(?:包括|有|：|:|发生|召开|爆发|出现|引发|经历|导致)/u.test(gap)) return true;
    }
    if (j>=0 && /^(?:发生|召开|举行|爆发|出现|兴起|始)?(?:在|于|是|属于|标志着|成为|引发|推动了)$/u.test(unquote(after.slice(0,j)))) return true;
  }
  return false;
}

function eventLinks(source,link,subject,fullName) {
  const url=article(link);
  if (!url || !term(subject) || typeof source?.content!=="string" ||
      source.url!==undefined && article(source.url)!==url) return [];
  const body=source.content.slice(0,12000);
  const heading=typeof source.title==="string"?source.title.trim():"";
  if (protectedMaterial(body,heading) || sensitiveQuery.test(body) || unsafe.test(heading)) return [];
  const themes=term(fullName)?[subject,fullName]:[subject];
  if (/(?:^|\n)\s*第[一二三四五六七八九十]{1,3}(?:章|节)/u.test(body))
    return archive.test(url) && source.content.length===body.length ? volumeEvents(body,heading,themes) : [];
  const results=new Set();
  for (const paragraph of body.split(/[\r\n]+/u)) {
    if (unsafe.test(paragraph) || !themes.some(t=>paragraph.includes(t))) continue;
    let prior="";
    for (const [line] of paragraph.matchAll(/[^。！？!?；;]+[。！？!?；;]?/gu)) {
      if (unrelated.test(line)) {prior="";continue;}
      for (const hit of line.matchAll(dateName)) {
        const name=hit[0],start=hit.index;
        if (themes.includes(name) || /《[^》]*$/u.test(line.slice(0,start))) continue;
        const linkedPeriod=prior && prior.length+start<=80 &&
          /^(?:在此期间|其间|期间|当时|此时|这一时期|同期|其中|这期间)/u.test(unquote(line));
        if (linkedPeriod || linked(line,start,name,themes)) results.add(name);
        if (results.size===4) return [...results];
      }
      prior=themes.some(t=>line.includes(t) && period.test(unquote(line.slice(line.lastIndexOf(t)+t.length)))) ? line : "";
    }
  }
  return [...results];
}

module.exports={eventLinks};
