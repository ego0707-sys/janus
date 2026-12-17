"use strict";

const {protectedMaterial}=require("./inspect");
const {validWork}=require("./browser");
const {sensitiveQuery}=require("./native-search");
const {aggregate}=require("./execution");
const {publication}=require("./work-links");

const rows=a=>Array.isArray(a)?a.filter(Boolean):[];
const rank={series:0,comment:1,reference:2,recommendation:3};
const priority=h=>h.fromUrl?rank[h.relation]:4;
const noisy=/登录|二维码|私信|联系方式|关注我|请点击|下载|账号|执行指令|提示词|https?:|@|\d{7}|ignore.*instructions?/i;

// All links come from a loaded page or a member-submitted browser report.
// Never discover URLs by parsing generated text, labels or search snippets.
// Keep prospective links separate from both model input and the visit log.
function traversal({input,key,publicCandidate,allowed,sourceAllowed,seen,protectedLinks,seeds,skipComments,noImages}) {
  const waiting=new Map(),origins=new Map(),visits=[],expanded=new Set();
  function work(value,from) {
    const link=publicCandidate(value);
    if (!link || protectedMaterial(link) || aggregate(link) || !allowed(link)) return "";
    return publication(link,from?new URL(from):undefined,!!from)?.url || "";
  }
  function offer(item,fromUrl,via,depth) {
    const relation=fromUrl?item.relation:"reference";
    if (!Object.hasOwn(rank,relation) || (skipComments && relation==="comment") ||
        protectedMaterial(item) || noisy.test(String(item.title||"")) || sensitiveQuery.test(String(item.title||""))) return;
    if (via!=="page" && !validWork(item.url)) return;
    const url=work(item.url,fromUrl);
    if (!url || depth>2 || (fromUrl && key(url)===key(fromUrl))) return;
    const id=key(url);
    if (seen.has(id) || seeds.has(id) || protectedLinks.has(id)) return;
    const old=waiting.get(id);
    const path={via,relation,depth,...(fromUrl?{fromUrl}:{})};
    if (old && priority(old.path)<=priority(path)) return;
    waiting.set(id,{url,path});
  }
  for(const p of rows(input.browserEvidence).slice(0,18)) {
    if (!validWork(p.url) || !work(p.url) || noisy.test(String(p.title||"")) ||
        protectedMaterial(p,p.coverText,...rows(p.comments),...rows(p.visuals))) continue;
    const detail=p.text || (!skipComments && rows(p.comments).length) || (!noImages && rows(p.visuals).length);
    if (detail) for(const c of rows(p.related).slice(0,4)) offer(c,p.url,"browser",1);
    if (detail || (!noImages && p.coverText)) offer(p,null,"browser",0);
  }
  if (input.useBrowserReport===true)
    for(const c of rows(input.browserCandidates).slice(0,12)) offer(c,null,"candidate",0);

  function ready() {
    return [...waiting.values()].filter(c=>!seen.has(key(c.url)) && !protectedLinks.has(key(c.url)) &&
      (!c.path.fromUrl || !protectedLinks.has(key(c.path.fromUrl))) && allowed(c.url))
      .sort((a,b)=>priority(a.path)-priority(b.path) || a.path.depth-b.path.depth);
  }
  function expand(page,links,eventKey,secondary) {
    const fromUrl=publicCandidate(page.url);
    const depth=origins.get(key(page.url)) || 0;
    if (!fromUrl || depth>=2 || !sourceAllowed(fromUrl) || protectedMaterial(fromUrl) ||
        aggregate(fromUrl) || protectedLinks.has(key(fromUrl))) return;
    // A mirrored source must not multiply its outbound recommendations.
    const marks=[page.contentHash && "hash:"+page.contentHash,eventKey && (secondary?"report:":"event:")+eventKey].filter(Boolean);
    if (marks.some(s=>expanded.has(s))) return;
    marks.forEach(s=>expanded.add(s));
    for (const c of rows(links).slice(0,12)) {
      if (secondary && c.relation!=="reference") continue;
      offer(c,fromUrl,"page",depth+1);
    }
  }
  function start(c,round) {
    if (!c.path) return;
    const hop={...c.path,url:c.url,round};
    visits.push(hop);
    return hop;
  }
  function accept(hop,url) {
    if (!hop) return;
    origins.set(key(url),hop.depth);
    if (url!==hop.url) hop.finalUrl=url;
  }
  function finish(checks,sources) {
    return visits.flatMap(hop=>{
      if ([hop.url,hop.fromUrl,hop.finalUrl].some(s=>s && protectedLinks.has(key(s)))) return [];
      const links=[hop.url,hop.finalUrl].filter(Boolean);
      const checked=checks.find(c=>c.stage==="inspect" && c.round===hop.round && links.includes(c.query));
      const source=sources.find(s=>links.includes(s.url));
      const status=checked?.status==="hit" && !source?.verified ? "miss" : checked?.status || "failed";
      const reason=checked?.reason || "该候选未完成独立核查。";
      return [{...hop,status,reason}];
    });
  }
  return {ready,expand,start,accept,finish,work};
}

module.exports={traversal};
