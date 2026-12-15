"use strict";

const http = require("node:http");
const {validWork,validQuery,cleanReport} = require("../functions/expandAgent/browser");
const {scan} = require("./douyin");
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
// profile. No screenshots, storage export, tracing, HAR, or login observation.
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

function createReader({open=launch,read=scan,ttl=300000}={}) {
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
  async function run(j) {
    try {
      if (!j.session) {
        const session = await open();
        if (j !== job) { await session.close(); return; }
        j.session=session;
        session.page.once("close",()=>{ if (j === job && j.session) void stop(j); });
      }
      const current=j.resumed && j.session.resumePage ? j.session.resumePage() : j.session.page;
      const reply = await read(current,{ ...j.task, signal:j.controller.signal,resume:!!j.resumed,
        onProgress:message=>{if (job === j) j.view.reason=message;} });
      if (j !== job) return;
      const clean = cleanReport(reply,j.task.bodyOnly,true);
      if (!clean) throw Error();
      if (reply.handoff && !j.resumed && clean.status==="restricted" && safePage(j.session.page.url())) {
        clean.status="login";
        clean.reason="页面尚未显示可核实的内容。请在独立窗口查看搜索结果，或打开一条相关作品，再继续核查。";
      } else if (reply.handoff && clean.status==="restricted") {
        clean.reason="未取得能核对的作品内容，独立窗口已关闭。本次访问受限，未计为已查未命中。";
      }
      if (clean.status==="login") {
        if (j.resumed || !safePage(j.session.page.url())) {
          clean.status="restricted";
          clean.reason="站点仍要求登录或已离开目标页，本次已停止读取。";
        }
      }
      if (clean.status === "done" && reply.results.length && !clean.results.length) {
        clean.status="restricted";clean.reason="原页未取得可安全展示的正文。";
      }
      j.view=clean;
    } catch {
      if (job===j) j.view=view("failed","未能启动或读取独立 Chrome 窗口，请确认已安装 Chrome 并重试。");
    } finally {
      if (j.view.status!=="login") await dropSession(j);
    }
  }
  async function request(action, body) {
    if (!body || !id(body.runId) || !id(body.threadId) || !id(body.clientId)) return error("invalid");
    const owner=body.threadId+body.runId+body.clientId;
    if (job && job.owner!==owner) return error(action==="start"?"busy":"not_found");
    if (action==="start") {
      const {query,urls,bodyOnly=false}=body;
      if (!validQuery(query) || !Array.isArray(urls) || urls.length>3 || !urls.every(validWork) ||
          typeof bodyOnly!=="boolean") return error("invalid");
      const task={query,urls,bodyOnly};
      if (job && JSON.stringify(job.task)!==JSON.stringify(task)) return error("conflict");
      if (!job) {
        const j=job={owner,task,controller:new AbortController(),view:view("running","正在打开独立 Chrome 窗口…")};
        j.timer=setTimeout(()=>void stop(j),ttl);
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
    return {ok:true,...job.view};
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
