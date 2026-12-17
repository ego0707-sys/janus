"use strict";

const http = require("node:http");
const {validWork,validQuery,validQueries,cleanReport,compactReport} = require("../functions/expandAgent/browser");
const {createBudget,ceilings}=require("./budget");
const {scan} = require("./douyin");
const {readVisuals} = require("./vision");
const PORT=17659;
const ORIGIN="https://ego0707-sys.github.io";
const HOST="127.0.0.1";
const id = s => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const error = error => ({ok:false,error});
const view = (status,reason) => ({status,reason,results:[],candidates:[]});
const safePage = value => {
  try {
    const u = new URL(value);
    return u.origin === "https://www.douyin.com" && !u.username && !u.password &&
      (/^\/search\/[^/]+$/.test(u.pathname) || validWork(u.origin+u.pathname));
  } catch { return false; }
};

// Each launch uses Chrome's disposable context. Never attach to a personal
// profile. Only validated media crops go to local OCR. No login capture or profile export.
async function launch() {
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({channel:"chrome",headless:false,chromiumSandbox:true,
    args:["--mute-audio"],timeout:18000});
  try {
    const context = await browser.newContext({acceptDownloads:false,serviceWorkers:"block",viewport:null});
    const page = await context.newPage();
    // Keep at most one extra work tab. Do not navigate or inspect the DOM
    // during the handoff. The reader rechecks its target on explicit resume.
    let selected;
    context.on("page",other=>{
      if (other === page) return;
      if (!safePage(other.url()) || (selected && !selected.isClosed())) {
        void other.close().catch(()=>{});
      } else selected=other;
    });
    await context.route("**/*",route=>{
      const req = route.request();
      // Keep navigation local to Douyin. Allow official login frames and CDN assets.
      if (req.isNavigationRequest() && req.resourceType()==="document") {
        let isFrame=false;
        try {isFrame=!!req.frame().parentFrame();} catch { /* first navigation of a new tab */ }
        if (!isFrame && !safePage(req.url())) return route.abort();
      }
      return route.continue();
    });
    return {page,resumePage:()=>selected && !selected.isClosed()?selected:page,close:()=>browser.close()};
  } catch (e) { await browser.close(); throw e; }
}

function createReader({open=launch,read=scan,ttl}={}) {
  let job;
  const cancelled = view("cancelled","已关闭独立窗口并清除本机记录。");
  function dropSession(j) {
    const session = j.session;
    j.session = null;
    if (session) return Promise.resolve(session.close()).catch(()=>{});
  }
  async function stop(j) {
    if (!j || j !== job) return;
    clearTimeout(j.timer);
    job = undefined;
    j.controller.abort();
    j.view = cancelled;
    await dropSession(j);
  }
  function aggregate(j,status,reason) {
    const results=[...j.results.values()].slice(0,j.budget?ceilings.works:6);
    const covers=[...j.covers.values()].slice(0,j.budget?ceilings.covers:12);
    const candidates=[...j.cards].filter(([key])=>!j.results.has(key) && !j.covers.has(key)).slice(0,j.budget?100:12).map(([,v])=>v);
    if (status==="done" && results.length && (j.steps.length>1 || j.task.mode==="explore")) {
      const withComments=results.filter(item=>item.comments.length).length;
      reason="已读取 "+results.length+" 条作品" + (j.task.bodyOnly ? "。" :
        withComments ? "，其中 "+withComments+" 条取得了可核对的评论。" : "，未取得可核对的评论。");
    }
    if (j.visionFailed && status!=="login") reason=reason.slice(0,118)+" 部分画面文字识别失败，请检查本机识别环境。";
    const report={status,reason,results,candidates,
      ...(covers.length ? {covers} : {}),
      ...(j.coverStats.seen ? {coverStats:{...j.coverStats}} : {}),
      ...((j.task.mode || j.task.queries) && j.queries.length ? {queries:[...j.queries]} : {})};
    if (!j.budget) return report;
    report.coverage={works:results.length,comments:j.comments,
      frames:results.reduce((n,r)=>n+(r.visuals?.length||0),0)};
    return compactReport(report,j.task,j.origins);
  }
  async function run(j) {
    try {
      if (!j.session) {
        const session = await open();
        if (j !== job) { await session.close(); return; }
        j.session=session;
        session.page.once("close",()=>{ if (j === job && j.session) void stop(j); });
      }
      const maxWorks=j.budget?ceilings.works:6;
      while (j.index < j.steps.length && j.results.size < maxWorks) {
        if (j.budget && Date.now()>=j.deadline) {
          j.view=aggregate(j,"failed","已到本轮核查时间上限，未完成的部分不计为未命中。");
          return;
        }
        const {query,urls}=j.steps[j.index];
        const resumed=!!j.resumed;
        const current=resumed && j.session.resumePage ? j.session.resumePage() : j.session.page;
        if (j.budget && !j.group)
          j.group=j.budget.group(query,j.task.sampleWorks ? j.steps.length-j.index : 1);
        const limit=j.group ? (query ? j.group.capacity : Math.min(j.group.capacity,urls.length+2)) :
          j.task.mode ? 3-j.results.size : Math.ceil((6-j.results.size)/(j.steps.length-j.index));
        if (limit<=0) break;
        if (query && !j.queries.includes(query)) j.queries.push(query);
        const reply=await read(current,{
          query,urls,mode:j.task.mode,bodyOnly:j.task.bodyOnly,textOnly:j.task.textOnly,signal:j.controller.signal,resume:resumed,
          coverHashes:j.coverHashes,priorCards:j.priorCards,coverBudget:j.group?j.group.previews:12-j.seenThisStep,
          budget:j.group,deadline:j.deadline,
          attemptedCovers:j.attemptedCovers,
          previousComments:j.task.sampleWorks ? [] : [...j.results.values()].flatMap(r=>r.comments.slice(0,5).map(c=>c.text)),
          limit:query || j.task.mode==="explore" ? limit : Math.min(6-j.results.size,urls.length),
          excludeUrls:[...j.results.values()].map(item=>item.url),
          readVisuals:j.task.textOnly ? undefined : async (page,options)=>{
            try { return await readVisuals(page,options); }
            catch (err) { j.visionFailed=true; throw err; }
          },
          onProgress:message=>{if (job===j) j.view.reason=(j.steps.length>1 ? (j.index+1)+"/"+j.steps.length+" " : "")+message;}
        });
        if (j !== job) return;
        const clean=cleanReport(reply,j.task.bodyOnly,true,j.task.textOnly,j.task.mode);
        if (!clean) throw Error();
        if (reply.handoff && !resumed && clean.status==="restricted" && safePage(current.url())) {
          clean.status="login";
          clean.reason="页面尚未显示可核实的内容。请在独立窗口查看搜索结果，或打开一条相关作品，再继续核查。";
        } else if (reply.handoff && clean.status==="restricted") {
          clean.reason="未取得能核对的作品内容，独立窗口已关闭。本次访问受限，未计为已查未命中。";
        }
        if (clean.status==="login" && (resumed || !safePage(current.url()))) {
          clean.status="restricted";
          clean.reason="站点仍要求登录或已离开目标页，本次已停止读取。";
        }
        if (clean.status==="done" && reply.results.length && !clean.results.length) {
          clean.status="restricted";clean.reason="原页未取得可安全展示的内容。";
        }
        for (const card of clean.candidates) j.cards.set(card.url.split("/").pop(),card);
        const before=j.results.size;
        for (const work of clean.results) {
          const id=work.url.split("/").pop();
          if (!j.results.has(id)) { j.results.set(id,work);j.origins.set(id,query); }
        }
        if (j.budget && j.results.size>before) {
          const fresh=[...j.results.values()].slice(before);
          j.comments+=fresh.length===clean.results.length && clean.coverage ? clean.coverage.comments :
            fresh.reduce((n,x)=>n+x.comments.length,0);
        }
        for (const card of clean.covers || []) j.covers.set(card.url.split("/").pop(),card);
        if (clean.coverStats) {
          j.seenThisStep+=clean.coverStats.seen;
          for (const field of Object.keys(j.coverStats)) j.coverStats[field]+=clean.coverStats[field];
        }
        j.view=aggregate(j,clean.status,clean.reason);
        if (clean.status!=="done" || j.view.status==="failed") return;
        // Different names share the global budget. Generic variants are
        // fallbacks, not instructions to repeat a productive search.
        if (j.task.mode && !j.task.sampleWorks && (j.results.size || j.covers.size)) return;
        j.index++;
        j.group=undefined;
        j.resumed=false;
        j.seenThisStep=0;
        if (j.index<j.steps.length && j.results.size<maxWorks) j.view=aggregate(j,"running","正在换词核查…");
      }
    } catch {
      if (job===j) j.view=aggregate(j,"failed","未能启动或读取独立 Chrome 窗口，请确认已安装 Chrome 并重试。");
    } finally {
      if (j.view.status!=="login") await dropSession(j);
    }
  }
  async function request(action, body) {
    if (!body || !id(body.runId) || !id(body.threadId) || !id(body.clientId)) return error("invalid");
    const owner=body.threadId+body.runId+body.clientId;
    if (job && job.owner!==owner) return error(action==="start"?"busy":"not_found");
    if (action==="start") {
      const {query,queries,urls,mode,bodyOnly=false,textOnly=false,sourceFirst,sampleWorks}=body;
      if (!Array.isArray(urls) || urls.length>6 || !urls.every(validWork) ||
          !(validQuery(query) || (query==="" && urls.length)) ||
          (queries!==undefined && (!validQueries(queries) || queries[0]!==query)) ||
          (mode!==undefined && !["exact","explore"].includes(mode)) ||
          (sourceFirst!==undefined && (sourceFirst!==true || mode!=="explore" || !urls.length)) ||
          (sampleWorks!==undefined && (sampleWorks!==true || mode!=="explore" || urls.length || bodyOnly || !queries || queries.length<2)) ||
          (mode==="exact" && (urls.length || queries?.length>1)) ||
          typeof bodyOnly!=="boolean" || typeof textOnly!=="boolean") return error("invalid");
      const task={query,urls,bodyOnly,textOnly,mode,...(sampleWorks ? {sampleWorks} : {}),...(sourceFirst ? {sourceFirst} : {}),...(queries ? {queries} : {})};
      if (job && JSON.stringify(job.task)!==JSON.stringify(task)) return error("conflict");
      if (!job) {
        const terms=queries || (query ? [query] : []);
        const steps=terms.map(query=>({query,urls:[]}));
        // Prefer an explicitly supplied work to a fresh search only on
        // expansion. Never report a fallback term as an executed search.
        if (sourceFirst) steps.unshift({query:"",urls:urls.slice(0,3)});
        else if (mode && urls.length) steps.push({query:"",urls:urls.slice(0,3)});
        else if (!queries && query && urls.length<=3) steps[0].urls=urls;
        else if (urls.length) steps.unshift({query:"",urls:urls.slice(0,6-terms.length)});
        const j=job={owner,task,steps,index:0,results:new Map(),cards:new Map(),queries:[],
          covers:new Map(),coverHashes:new Set(),priorCards:new Map(),attemptedCovers:new Set(),
          seenThisStep:0,coverStats:{seen:0,read:0,duplicates:0},comments:0,origins:new Map(),
          budget:mode==="explore"?createBudget():undefined,
          controller:new AbortController(),view:view("running","正在打开独立 Chrome 窗口…")};
        const duration=ttl??(j.budget ? (sampleWorks || (!textOnly && !bodyOnly) ? 900000 : 600000) : 300000);
        j.expiresAt=Date.now()+duration;
        j.deadline=j.expiresAt-Math.min(25000,Math.floor(duration/10));
        j.timer=setTimeout(()=>void stop(j),duration);
        j.timer.unref();
        void run(j);
      }
    }
    if (!job) return error("not_found");
    if (action==="cancel") { await stop(job); return {ok:true,...cancelled}; }
    if (action==="resume" && job.view.status==="login") {
      job.resumed=true;
      job.view=view("running","正在复查原目标，确认可读取的内容…");
      void run(job);
    }
    return {ok:true,...job.view,...(job.view.status==="login" ?
      {remainingMs:Math.max(0,job.expiresAt-Date.now())} : {})};
  }
  return {request,close:()=>stop(job)};
}

function createServer(reader, port=PORT) {
  return http.createServer({maxHeaderSize:8192,requestTimeout:6000,headersTimeout:5000}, async (req,res)=>{
    const send=(status,value)=>{res.writeHead(status); res.end(value?JSON.stringify(value):"");};
    res.setHeader("Content-Type","application/json; charset=utf-8");
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    const action = /^\/janus\/(start|status|resume|cancel)$/.exec(req.url)?.[1];
    if (!action || req.headers.host!==HOST+":"+(port || req.socket.localPort) || req.headers.origin!==ORIGIN)
      return send(403,error("forbidden"));
    res.setHeader("Access-Control-Allow-Origin",ORIGIN);
    res.setHeader("Vary","Origin");
    res.setHeader("Access-Control-Allow-Methods","POST");
    res.setHeader("Access-Control-Allow-Headers","Content-Type");
    if (req.headers["access-control-request-private-network"]==="true")
      res.setHeader("Access-Control-Allow-Private-Network","true");
    if (req.method==="OPTIONS") return send(204);
    if (req.method!=="POST" || !/^application\/json(?:;|$)/i.test(req.headers["content-type"]||""))
      return send(415,error("invalid"));
    try {
      const chunks=[]; let bytes=0;
      for await (const chunk of req) {
        bytes+=chunk.length;
        if(bytes>4096) return send(413,error("invalid"));
        chunks.push(chunk);
      }
      const data=await reader.request(action,JSON.parse(Buffer.concat(chunks).toString()));
      return send(200,data);
    } catch { return send(400,error("invalid")); }
  });
}
if (require.main===module) {
  const reader=createReader(), server=createServer(reader);
  server.on("error",()=>{console.error("无法启动，请检查本机核查助手是否已运行。");process.exitCode=1;});
  server.listen(PORT,HOST,()=>console.log("站内核查助手已就绪，仅本机可用。按 Ctrl+C 退出。"));
  for (const name of ["SIGINT","SIGTERM","SIGHUP"]) process.once(name,async()=>{
    server.close();await reader.close();
  });
}
module.exports={ createServer,createReader,safePage,launch,ORIGIN };
