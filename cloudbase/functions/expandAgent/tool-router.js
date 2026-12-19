"use strict";

const {pageURL,protectedMaterial}=require("./inspect");
const {sensitiveQuery}=require("./native-search");
const {scopeOf}=require("./planning");
const {offlineOnly}=require("./materials");

// The plan nominates operations, never endpoints, arguments, or permissions.
// Text queries and candidate URLs arrive from the existing, filtered queue.
const names=["deep_search","read_url","search"];
const count=n=>Number.isSafeInteger(n)&&n>0?n:0;

function createToolRouter({tools,input,objective,plan,publicOnly,deadlineMs=Infinity,progress}){
  const scope=scopeOf(input);
  const request=[input.text,input.continuation?.seedText].join("，");
  // In requests such as “分别提供链接”, 别 belongs to the preceding word.
  const excluded=/(?:禁止|排除|(?<![分区识甄鉴类特个辨差性])别|不查|不搜|不要|不用|跳过|请勿|不看|不访问|不允许|无需).{0,12}(?:平台|网站|来源|海外|站外|境外|国外|外网|链接|网页|微博|微信|抖音|快手|小红书|豆瓣|知乎|贴吧|推特|视频号|哔哩|B站|youtube|reddit|google|twitter|instagram|facebook|x\b|[a-z]+\.[a-z]+)/iu.test(request);
  const choices=new Set(Array.isArray(plan?.toolChoices)?plan.toolChoices.filter(v=>names.includes(v)):[]);
  const enabled=publicOnly===true && input.web===true && input.autoSearch===true && plan?.needsSearch===true &&
    !input.catalogUnavailable && !input.catalogSnapshotOnly && !input.stationReview && !input.useBrowserReport &&
    !objective?.decision && ["explore","trace"].includes(objective?.intent) &&
    !offlineOnly(input.text) && !protectedMaterial(input);
  const usable=op=>enabled && choices.has(op) && !operations.has(op) && deadlineMs-Date.now()>40000;
  const operations=new Map();
  const update=async text=>{try{await progress?.("tool",text)}catch{/* Presentation is optional. */}};
  function record(op,r) {
    const meta=r?.meta;
    const status=["restricted","ok","failed"].includes(r?.status)?r.status:"failed";
    operations.set(op,{op,status,submitted:meta?.submitted===true,called:meta?.called===true,
      completed:count(meta?.completed),searches:count(meta?.spent?.searches),reads:count(meta?.spent?.fetches),
      candidates:status==="ok" && Array.isArray(r.results)?r.results.length:0});
  }
  async function search(call,args) {
    const q=args.query;
    // The provider cannot constrain its internal navigation to one domain.
    // Leave exact, site-scoped, sensitive and special-purpose lookups alone.
    if(!usable("deep_search") || typeof tools.deepResearch!=="function" || !scope.allowCross || excluded ||
       !scope.reports || !scope.reposts || typeof q!=="string" || q.trim().length<2 ||
       /(?:\bsite\s*:|https?:|www\.|@|\b(?:RAD|DOM)-\d+\b)/iu.test(q) ||
       protectedMaterial(q) || sensitiveQuery.test(q) ||
       /(?:不使用|不用|不要|禁止|别用|无需|跳过).{0,6}(?:深度|自主|外部工具)/u.test(input.text))
      return call("search",args);

    operations.set("deep_search",null);
    await update("正在深度检索公开资料…");
    const r=await call("deepResearch",{query:q});
    record("deep_search",r);
    // A locally rejected tool request consumed no provider slot. For a real
    // remote failure leave other slots intact and never repeat this request.
    if (r?.meta?.submitted===false && r?.status!=="ok") return call("search",args);
    if (r?.status==="ok" && (!r.meta?.called || !count(r.meta.completed)))
      return {status:"failed",reason:"未取得深度检索记录",results:[]};
    return r;
  }
  async function inspect(call,args) {
    const page=await call("inspect",args);
    // Reading is a cross-check on a public, readable original. Never ask a
    // hosted tool to get around access barriers or to fetch a redirect.
    if (!usable("read_url") || typeof tools.readPublicUrl!=="function" || excluded ||
        page?.status!=="ok" || page.privacy || !page.text || page.url!==args.url ||
        page.commentStatus==="restricted" || protectedMaterial(page,args.candidate) ||
        /(?:禁止|别|不|无需|不要)(?:再|用|去|要|另行|额外)*(?:阅读链接|打开链接|打开网页|读取链接|读链接|交给外部工具)/u.test(input.text)) return page;
    let url;
    try{url=pageURL(args.url)}catch{return page}
    const publicVideo=url.hostname==="www.youtube.com" && url.pathname==="/watch" &&
      /^\?v=[\w-]{11}$/.test(url.search);
    if (url.protocol!=="https:" || url.href!==args.url || (url.search && !publicVideo) || url.hash ||
        /(?:^|[./])(?:login|accounts?|admin|oauth|docs|drive|auth|private|redirect|settings)(?:[./]|$)/i.test(url.hostname+url.pathname))return page;
    operations.set("read_url",null);
    await update("正在交叉核对原页…");
    const r=await call("readPublicUrl",{url:args.url});
    record("read_url",r);
    const same=r?.status==="ok" && r.meta?.called && count(r.meta?.completed) && Array.isArray(r.results) &&
      r.results.find(x=>x?.url===args.url && x.opened===true && !protectedMaterial(x));
    if(!same)return page;
    const title=typeof same.title==="string"?same.title.trim().slice(0,160):"";
    // Only use a missing title when independently present in the direct text.
    // Never supply body, publication date, comments or a verification verdict.
    if(!page.title && title && page.text.includes(title))return {...page,title};
    return page;
  }
  function report(){
    const records=[...operations.values()].filter(Boolean);
    return enabled && choices.size ? {selected:[...choices],records} : undefined;
  }
  return {search,inspect,report};
}
module.exports={createToolRouter};
