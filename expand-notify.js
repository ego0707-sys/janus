"use strict";

// Page-side coordinator. The phone never receives the desktop control key or
// the local helper's credentials. Only the original tab can resume its reader.
window.createExpandNotify = function createExpandNotify({call,openLogin,closeInbox,continueReview}) {
  const get = id => document.getElementById("expand-alerts"+id);
  const panel=get(""), state=get("-state"), link=get("-link");
  if (!panel || !link || typeof panel.showModal!=="function") {
    if (link) link.hidden=true;
    return;
  }
  const token = value => typeof value==="string" && /^[a-f0-9]{32}$/.test(value);
  const randomId = () => crypto.randomUUID().replace(/-/g,"");
  const isPhone = () => matchMedia("(pointer: coarse)").matches ||
    matchMedia("(max-width: 760px)").matches || navigator.maxTouchPoints>1;
  const deviceKey="janus.expand.alerts.device.v1", routeKey="janus.expand.alerts.route.v1";
  let uid="", generation=0, checking=0, view="", foregroundTimer, countdown, active=null;
  let dismissed="", busy=false, deviceId="", setup=null, initiating=null;
  const local = new Set();
  let outbound="";
  const valid = n => !!uid && n===generation;
  const badge = () => state.textContent=active ? "待处理 ›" : deviceId ? "已开启 ›" : "查看 ›";
  const request = async (action,body={},ms=9500) => {
    let timer;
    try {
      return await Promise.race([call({action,...body}),new Promise(resolve=>{
        timer=setTimeout(()=>resolve(null),ms);
      })]);
    } catch { return null; }
    finally { clearTimeout(timer); }
  };
  function desktop({threadId,runId,remainingMs,stepQuery,update,decide}) {
    const n=generation, key="janus.expand.alerts.pending."+runId;
    if (!valid(n) || !token(threadId) || !token(runId)) return;
    let stopped=false, id="", timer, keyValue, until=0;
    try { keyValue=sessionStorage.getItem(key); } catch {}
    const desktopKey=token(keyValue) ? keyValue : randomId();
    try { sessionStorage.setItem(key,desktopKey); } catch {}
    const fields={threadId,runId,desktopKey};
    if (stepQuery) fields.stepQuery=stepQuery;
    const end=Date.now()+(Number.isSafeInteger(remainingMs) ? Math.min(300000,remainingMs) : 180000);
    const cancel=()=>request("handoffCancel",{handoffId:id,desktopKey});
    function stop(complete=false) {
      if (stopped) return;
      stopped=true;
      sessions.delete(stop);
      if (initiating===desktopKey) initiating=null;
      clearTimeout(timer);
      if (id) {
        local.delete(id);
        if (!complete && valid(n)) void cancel();
      }
      try { if (sessionStorage.getItem(key)===desktopKey) sessionStorage.removeItem(key); } catch {}
    }
    function finish(message) { stop(true); if (valid(n)) update(message); }
    async function poll() {
      if (!valid(n) || stopped) return;
      if (Date.now()>=until) return finish("手机提醒已过期，可在本机继续。");
      const data=await request("handoffPoll",{handoffId:id,desktopKey});
      if (!valid(n) || stopped) return;
      if (Date.now()>=until) return finish("手机提醒已过期，可在本机继续。");
      if (data?.ok && ["resume","skip"].includes(data.status)) {
        stop(true);
        decide(data.status);
      } else if (data?.status==="closed" || data?.error==="not_found") {
        finish("手机提醒已结束，可在本机继续。");
      } else {
        timer=setTimeout(poll,Math.min(until-Date.now(),data?.ok ? 3200 : 6500));
      }
    }
    async function start(retry) {
      const remainingMs=end-Date.now();
      if (remainingMs<1000) return finish("本机核查即将过期。");
      const data=await request("handoffOpen",{...fields,remainingMs});
      if (!valid(n)) return;
      if (!data && !retry && !stopped) return start(true);
      if (initiating===desktopKey) initiating=null;
      id=data?.ok && token(data.handoff?.id) ? data.handoff.id : "";
      if (stopped) { if (id) void cancel(); return; }
      if (!id) return finish(data?.error==="busy" ? "另一项核查正在等待手机确认，请在本机处理。" :
        "手机提醒暂不可用，请在本机处理。");
      local.add(id);
      until=Math.min(end,Date.now()+Math.max(0,data.handoff.expiresAtMs-data.nowMs));
      if (!Number.isFinite(until) || until<=Date.now()) return finish("手机提醒已过期。");
      update(data.pushed ? "已提交手机通知，正在等待确认。" :
        "手机登录同一账号后可在「消息通知」中处理。开启登录提醒后还可接收系统通知。");
      timer=setTimeout(poll,Math.min(2800,until-Date.now()));
    }
    sessions.add(stop);
    initiating=desktopKey;
    update("正在同步登录提醒…");
    void start(false);
    return ()=>stop(false);
  }

  function show(mode,title,paragraphs,actions) {
    clearInterval(countdown);
    view=mode;
    get("-title").textContent=title;
    const body=get("-body"), buttons=get("-actions");
    body.replaceChildren();
    buttons.replaceChildren();
    for (const [i,text] of paragraphs.entries()) {
      const p=document.createElement("p");
      p.textContent=text;
      if (i) p.className="sub";
      body.append(p);
    }
    for (const [action,text,style="",href] of actions) {
      const el=document.createElement(href ? "a" : "button");
      el.className=style;
      el.textContent=text;
      if (href) {
        el.href=href;
        el.target="_blank";
        el.rel="noopener noreferrer";
        el.referrerPolicy="no-referrer";
      } else {
        el.type="button";
        el.dataset.alert=action;
      }
      buttons.append(el);
    }
    if (!panel.open) { closeInbox(); panel.showModal(); }
  }
  function message(title,detail,settings=false) {
    show("info",title,[detail],settings ? [["settings","查看提醒设置","primary"]] : [["close","知道了","primary"]]);
  }
  function close() {
    if (active && view==="task") dismissed=active.id;
    clearInterval(countdown);
    view="";
    if (panel.open) panel.close();
  }
  function target(raw) {
    try {
      const url=new URL(raw);
      if (url.origin!=="https://www.douyin.com" || url.username || url.password || url.search || url.hash ||
          !/^\/(?:search\/[^/]+|(?:note|video)\/\d{10,25})$/.test(url.pathname)) return;
      return url.href;
    } catch {}
  }
  async function transfer({threadId,runId}) {
    const n=generation;
    if (!valid(n) || !token(threadId) || !token(runId) || busy) return {ok:false};
    busy=true;
    checking++;
    const data=await request("handoffTransfer",{threadId,runId});
    if (!valid(n)) return {ok:false};
    busy=false;
    const t=data?.handoff;
    if (!data?.ok || !t?.transfer || !token(t.id) || t.threadId!==threadId || t.runId!==runId) {
      message("暂未发出提醒",data?.error==="busy" ? "还有一项核查待处理，请先到消息通知查看。" :
        data?.error==="rate_limited" ? "发送太频繁，请稍后再试。" : "请稍后重试，也可在另一台设备登录同一账号，直接打开原对话。");
      schedule();
      return {ok:false,error:data?.error};
    }
    outbound=t.id;
    const minutes=Math.max(1,Math.ceil((t.expiresAtMs-data.nowMs)/60000));
    show("outgoing","已发送站内核查提醒",[
      "在另一台设备登录同一红孩子账号，打开「消息通知」里的站内核查提醒，即可回到这条对话。本机可以关闭。",
      (data.pushed ? "已提交系统通知。" : "")+"提醒约 "+minutes+" 分钟内有效。抖音需在接手设备上登录。"
    ],[["close","知道了","primary"],["revoke","撤回提醒","flat"]]);
    schedule();
    return {ok:true};
  }
  async function take(decision) {
    const t=active,n=generation,revoke=decision==="revoke";
    if (busy || !valid(n) || (revoke ? view!=="outgoing" || !outbound : view!=="task" || !t?.transfer)) return;
    const handoffId=revoke?outbound:t.id;
    checking++;
    busy=true;
    const data=await request("handoffTake",{handoffId,decision:revoke?"dismiss":decision});
    if (!valid(n)) return;
    busy=false;
    if (outbound===handoffId) outbound="";
    if (active?.id===handoffId) active=null;
    badge();
    schedule();
    if (view!==(revoke?"outgoing":"task")) return;
    if (!data?.ok) return message("未能处理提醒","请在消息通知中重试，或直接打开原对话。");
    close();
    if (decision==="open" && (data.threadId!==t.threadId || data.runId!==t.runId ||
        !continueReview?.({threadId:t.threadId,runId:t.runId})))
      message("暂未打开核查","请稍后从历史对话继续，已保存的内容仍在。");
  }
  function renderTask() {
    const t=active;
    if (!t) return;
    if (t.transfer) show("task","在这台设备继续核查",[
      "打开原对话，使用这台设备上的抖音查看作品。原设备可以关机。",
      "只在抖音官方页面或 App 登录。请勿上传登录页、二维码或个人信息。"
    ],[["open","继续核查","primary"],["dismiss","忽略提醒","flat"]]);
    else show("task","抖音需要你确认",[
      "电脑上的站内核查已暂停。请在抖音官方页面或 App 完成登录或确认，只处理你本人发起的请求。",
      "手机登录可能只在本机生效。确认后可以让电脑重新检查，仍需登录时会标为访问受限。"
    ],[["official","打开抖音","primary",t.url],["resume","让电脑复查"],
      ...(typeof continueReview==="function" && token(t.runId) && token(t.threadId) ?
        [["switch","停止电脑核查，改在本机继续"]] : []),["skip","跳过本轮","flat"]]);
    const time=document.createElement("span");
    time.className="sub";
    get("-body").append(time);
    function tick() {
      const seconds=Math.ceil((t.end-Date.now())/1000);
      if (seconds>0) time.textContent="剩余 "+Math.floor(seconds/60)+" 分 "+String(seconds%60).padStart(2,"0")+" 秒";
      else if (active===t) {
        active=null;
        badge();
        message("这次提醒已过期",t.transfer ? "可直接打开原对话继续核查。" : "手机操作已停止。请回到电脑查看原核查窗口。");
      }
    }
    countdown=setInterval(tick,1000);
    tick();
  }
  async function decide(decision) {
    const t=active, n=generation;
    if (!valid(n) || view!=="task" || !t || t.transfer || busy || t.end<=Date.now()) return;
    checking++;
    busy=true;
    for (const b of get("-actions").querySelectorAll("button")) b.disabled=true;
    const data=await request("handoffDecide",{handoffId:t.id,decision:decision==="switch"?"skip":decision});
    if (!valid(n)) return;
    busy=false;
    if (!data?.ok && !["closed","not_found"].includes(data?.error)) {
      if (active===t && view==="task") {
        renderTask();
        get("-body").prepend("暂时没能确认操作，请重试。");
      }
      return;
    }
    dismissed=t.id;
    active=null;
    badge();
    if (view!=="task") return;
    if (!data?.ok) return message("这次提醒已结束","它可能已过期，或已在其他设备处理。");
    if (decision==="switch") {
      close();
      if (!continueReview?.({threadId:t.threadId,runId:t.runId}))
        message("已请求停止电脑核查","请在本机从历史对话继续。");
    } else if (decision==="skip") message("已请求跳过","电脑收到后会停止本次接管，标记为访问受限。");
    else message("已请求电脑复查","电脑需保持运行。核查结果以电脑实际读取的页面为准。");
  }
  function schedule() {
    clearTimeout(foregroundTimer);
    if (uid && !document.hidden && (isPhone() || active)) {
      foregroundTimer=setTimeout(()=>void peek(),active ? 8500 : 18000);
    }
  }
  async function peek(mode="",expected="") {
    if (!uid || busy || (!mode && (document.hidden || (!isPhone() && !active)))) return schedule();
    const n=generation, seq=++checking;
    clearTimeout(foregroundTimer);
    const data=await request("handoffPeek",typeof continueReview==="function" ? {acceptTransfer:true} : {});
    if (!valid(n) || seq!==checking) return;
    if (!data?.ok) {
      if (mode==="settings") void settings();
      if (mode==="click") message("暂时无法读取提醒","请在「消息通知」中重试。");
      return schedule();
    }
    const t=data.handoff, url=target(t?.url);
    const left=t?.expiresAtMs-data.nowMs;
    const transfer=t?.transfer===true;
    const incoming=t?.platform==="douyin" && token(t.id) && url && left>0 && left<=(transfer?900000:180000) &&
      (!transfer || (typeof continueReview==="function" && token(t.threadId) && token(t.runId))) &&
      (outbound!==t.id || mode) && !local.has(t.id) && !initiating ?
      {id:t.id,url,end:Date.now()+left,transfer,threadId:t.threadId,runId:t.runId} : null;
    if (expected && incoming?.id!==expected) {
      message("这次提醒已结束","请确认使用了发起核查的账号。过期或已处理的提醒无法继续。");
      return schedule();
    }
    const last=active;
    if (last?.id && last.id===incoming?.id) active.end=incoming.end;
    else active=incoming;
    badge();
    if (!active && view==="task") message("这次提醒已结束","已在其他设备处理，或核查窗口已关闭。");
    if (active && mode!=="inbox" && (mode || (!document.hidden && dismissed!==active.id && (!panel.open || last?.id!==active.id)))) renderTask();
    else if (!active && mode==="settings") void settings();
    schedule();
  }

  // Keep the subscription in the user agent. Storage only associates a random
  // device ID with the account that enabled notifications in this browser.
  const worker=()=>navigator.serviceWorker;
  async function binding(reg,type,id) {
    if (!reg?.active || !token(id)) return false;
    return new Promise(resolve=>{
      const channel=new MessageChannel();
      const done=ok=>{ clearTimeout(timer); channel.port1.close(); resolve(ok); };
      const timer=setTimeout(()=>done(false),3200);
      channel.port1.onmessage=e=>done(e.data?.ok===true);
      reg.active.postMessage({type,deviceId:id},[channel.port2]);
    });
  }
  function stored() {
    try { return JSON.parse(localStorage.getItem(deviceKey)) || {}; } catch { return {}; }
  }
  async function registration() {
    const reg=await worker()?.getRegistration("./");
    return reg?.active?.scriptURL===new URL("expand-notify-sw.js",location.href).href ? reg : null;
  }
  async function detach(id) {
    if (!token(id)) return;
    try {
      if (stored().deviceId===id) localStorage.removeItem(deviceKey);
      const reg=await registration();
      if (reg && await binding(reg,"expand-clear",id) && !stored().deviceId) {
        const sub=await reg.pushManager.getSubscription();
        if (sub && !stored().deviceId) await sub.unsubscribe();
      }
    } catch {}
  }
  const install="在 iPhone 或 iPad 上，请用 Safari 打开红孩子，轻点分享，选择「添加到主屏幕」。从主屏幕图标打开并登录同一账号，再到「消息通知」开启提醒。";
  const fallback="保持手机网页打开也能看到站内弹窗。";
  const settingsTitle="站内核查提醒";
  async function settings() {
    if (!uid || busy) return;
    const apple=/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
    const home=navigator.standalone || matchMedia("(display-mode: standalone)").matches;
    if (apple && !home) return message("先添加到主屏幕",install+fallback);
    if (!window.isSecureContext || !worker() || !window.PushManager || !window.Notification)
      return message("当前浏览器不支持系统提醒",fallback+"也可以换用支持网站通知的浏览器。");
    const n=generation;
    show("settings",settingsTitle,["正在检查本机通知设置…"],[]);
    const id=deviceId;
    const info=await request("pushInfo",id ? {deviceId:id} : {});
    if (!valid(n) || view!=="settings") return;
    const turnOff=["disable","关闭本机提醒"];
    const remove=id ? [turnOff] : [];
    if (!info?.available || !info.publicKey) return show("settings",settingsTitle,
      ["系统提醒服务暂不可用。"+fallback],[["settings","重试","primary"],...remove]);
    const enabled=info.enabled && id && Notification.permission==="granted";
    try {
      const reg=await registration();
      if (!valid(n) || view!=="settings") return;
      if (enabled && reg && await reg.pushManager.getSubscription() && await binding(reg,"expand-bind",id)) {
        if (valid(n) && view==="settings") show("settings","本机提醒已开启",
          ["换设备或核查需要你确认时，这台设备可以收到系统通知。","通知不会显示搜索词、对话和登录信息。"],[turnOff]);
        return;
      }
    } catch {}
    if (!valid(n) || view!=="settings") return;
    if (Notification.permission==="denied") return show("settings","通知权限已关闭",
      ["请在系统或浏览器设置中允许红孩子发送通知。"+fallback],remove);
    setup={publicKey:info.publicKey};
    show("settings",settingsTitle,["换设备或核查需要你确认时，即使离开手机网页，也可以收到系统通知。",
      "请在常用手机上开启。只提醒本人，通知中隐藏搜索内容和登录信息。"],[["enable","开启本机提醒","primary"],...remove]);
  }
  async function enable() {
    if (busy || !uid || !setup || view!=="settings") return;
    const {publicKey}=setup, n=generation, id=deviceId || randomId();
    busy=true;
    let reg,registered=false;
    try {
      // The permission request must start inside the button's user gesture.
      const permission=Notification.permission==="granted" ? "granted" : await Notification.requestPermission();
      if (!valid(n)) return;
      if (permission!=="granted") return message("未开启系统提醒",fallback,true);
      show("settings",settingsTitle,["正在为本机开启通知…"],[]);
      let timer;
      try {
        reg=await Promise.race([
          worker().register("./expand-notify-sw.js",{scope:"./"}).then(()=>worker().ready),
          new Promise((_,reject)=>{ timer=setTimeout(reject,14000); })
        ]);
      } finally { clearTimeout(timer); }
      if (!valid(n) || reg.active?.scriptURL!==new URL("expand-notify-sw.js",location.href).href) throw Error();
      const raw=atob(publicKey.replace(/-/g,"+").replace(/_/g,"/"));
      const key=Uint8Array.from(raw,c=>c.charCodeAt(0));
      let sub=await reg.pushManager.getSubscription();
      const old=sub?.options?.applicationServerKey;
      if (sub && old && String(new Uint8Array(old))!==String(key)) {
        await sub.unsubscribe();
        sub=null;
      }
      if (!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      if (!valid(n)) return;
      const data=await request("pushSubscribe",{deviceId:id,publicKey,subscription:sub.toJSON()});
      registered=data?.ok && data.enabled;
      if (!valid(n) || !registered || !await binding(reg,"expand-bind",id) || !valid(n)) throw Error();
      localStorage.setItem(deviceKey,JSON.stringify({deviceId:id,uid}));
      deviceId=id;
      badge();
      if (view==="settings") message("本机提醒已开启","换设备或需要登录时，请点通知查看并处理。可在「消息通知」中随时关闭。");
    } catch {
      if (registered) {
        if (valid(n)) await request("pushUnsubscribe",{deviceId:id});
        await detach(id);
      }
      if (valid(n) && view==="settings") message("未能开启系统提醒","请确认本机允许通知，且网络能连接浏览器推送服务。"+fallback,true);
    } finally {
      if (valid(n)) { busy=false; schedule(); }
    }
  }
  async function disable() {
    if (!uid || busy || !deviceId) return;
    const id=deviceId, n=generation;
    busy=true;
    const [data]=await Promise.all([request("pushUnsubscribe",{deviceId:id}),detach(id)]);
    if (!valid(n)) return;
    deviceId="";
    busy=false;
    badge();
    schedule();
    if (view==="settings") message("本机提醒已关闭",data?.ok ? fallback : "本机已清除绑定，云端未确认解绑。"+fallback);
  }
  function route(fromClick) {
    let path=fromClick || location.hash;
    const wanted=v=>/^#expand\?(alerts|handoff=[a-f0-9]{32})$/.test(v);
    if (!wanted(path)) {
      if (!uid) return false;
      try {
        const item=JSON.parse(sessionStorage.getItem(routeKey));
        if (item?.until>Date.now() && wanted(item.path)) path=item.path;
      } catch {}
    }
    if (!wanted(path)) return false;
    if (!uid) {
      try { sessionStorage.setItem(routeKey,JSON.stringify({path,until:Date.now()+180000})); } catch {}
      openLogin();
      return true;
    }
    try { sessionStorage.removeItem(routeKey); } catch {}
    if (location.hash===path) history.replaceState(history.state,"",location.pathname+location.search+"#expand");
    if (path.endsWith("?alerts")) void peek("settings");
    else void peek("click",path.split("=")[1]);
    return true;
  }
  function setUser(next) {
    if (uid!==next || !next) {
      for (const stop of [...sessions]) stop();
      generation++;
      checking++;
      close();
      uid=next;
      initiating=null;
      outbound="";
      active=setup=null;
      busy=false;
      dismissed="";
      clearTimeout(foregroundTimer);
      const saved=stored();
      deviceId=uid && saved.uid===uid && token(saved.deviceId) ? saved.deviceId : "";
      if (saved.deviceId && !deviceId) void detach(saved.deviceId);
      badge();
    }
    if (!route() && uid) void peek();
  }
  async function logout() {
    const id=deviceId;
    for (const stop of [...sessions]) stop();
    const unlink=id ? request("pushUnsubscribe",{deviceId:id},1800) : null;
    setUser("");
    await unlink;
  }
  const sessions=new Set();
  panel.addEventListener("cancel",e=>{ e.preventDefault(); close(); });
  panel.addEventListener("click",e=>{
    const action=e.target.closest("[data-alert]")?.dataset.alert;
    switch(action) {
      case "close": close(); break;
      case "settings": void settings(); break;
      case "enable": void enable(); break;
      case "disable": void disable(); break;
      case "open": case "dismiss": case "revoke": void take(action); break;
      case "switch": case "skip": case "resume": void decide(action); break;
    }
  });
  link.addEventListener("click",()=>void peek("settings"));
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) clearTimeout(foregroundTimer);
    else if (uid) void peek();
  });
  window.addEventListener("hashchange",()=>route());
  worker()?.addEventListener("message",e=>{
    if (e.data?.type==="expand-open" && token(e.data.id)) route("#expand?handoff="+e.data.id);
  });
  return {setUser,logout,desktop,transfer,checkInbox:()=>peek("inbox")};
};
