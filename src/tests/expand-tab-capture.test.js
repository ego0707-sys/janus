"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const {File} = require("node:buffer");
const script = fs.readFileSync(path.resolve(__dirname,"../../expand-tab-capture.js"),"utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
const pending = () => new Promise(() => {});
const jpeg = (size=48000,type="image/jpeg") => new Blob([new Uint8Array(size)],{type});
function track(surface="browser",kind="video") {
  const handlers = new Map();
  return {kind,surface,readyState:"live",handlers,stops:0,
    addEventListener(name,fn){handlers.set(name,fn);},
    removeEventListener(name){handlers.delete(name);},
    getSettings(){return {displaySurface:this.surface};},
    stop(){this.stops++;this.readyState="ended";}};
}

function page({tracks=[track()],pick,play,encode,draw,width=3840,height=2160}={}) {
  const requests = [], frames = [], encodes = [], canvases = [], timers = new Map(), videos = [];
  const stream = {getTracks:()=>tracks,getVideoTracks:()=>tracks.filter(t=>t.kind==="video"),
    getAudioTracks:()=>tracks.filter(t=>t.kind==="audio")};
  const navigator = {userAgent:"Desktop",platform:"MacIntel",maxTouchPoints:0,mediaDevices:{
    getDisplayMedia(options) {
      requests.push(JSON.parse(JSON.stringify(options)));
      return pick ? pick(stream) : Promise.resolve(stream);
    }
  }};
  const document = {createElement(tag) {
    if (tag === "video") {
      const video = {tag,videoWidth:width,videoHeight:height,readyState:2,
        play(){return play ? play(this) : Promise.resolve();},
        pause(){this.paused=true;}};
      videos.push(video);
      return video;
    }
    if (tag !== "canvas") throw new Error("unexpected element");
    const canvas = {tag,
      getContext(){return {drawImage(source,x,y,w,h){
        frames.push({source:source.tag,x,y,w,h});
        draw?.();
      }};},
      toBlob(fn,type,quality){
        encodes.push({type,quality,stopped:tracks.every(t=>t.stops===1)});
        if (encode) encode(fn,encodes.length);
        else fn(jpeg());
      }};
    canvases.push(canvas);
    return canvas;
  }};
  const win = {isSecureContext:true};
  const ctx = {window:win,document,navigator,File,
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},
    clearTimeout(fn){timers.delete(fn);}};
  vm.runInNewContext(script,ctx);
  return {...win.expandTabCapture,win,navigator,ctx,requests,frames,encodes,canvases,tracks,stream,videos,
    expire() {
      assert.equal(timers.size,1);
      const fn = timers.keys().next().value;
      timers.delete(fn);
      fn();
    },
    cleaned() {
      assert.equal(timers.size,0);
      for (const t of tracks) {
        assert.equal(t.stops,1);
        assert.equal(t.handlers.size,0);
      }
      for (const video of videos) {
        assert.equal(video.paused,true);
        assert.equal(video.srcObject,null);
        assert.equal(video.onloadeddata,null);
      }
      for (const canvas of canvases) assert.equal(canvas.width+canvas.height,0);
    }};
}

test("仅安全桌面环境显示入口，检测能力时不触发选择器",async()=>{
  const desktop = page();
  assert.equal(desktop.available(),true);
  assert.equal(desktop.requests.length,0);
  for (const configure of [
    p=>p.win.isSecureContext=false,
    p=>p.navigator.mediaDevices=null,
    p=>p.navigator.userAgent="iPhone",
    p=>p.navigator.userAgent="Android tablet",
    p=>p.navigator.maxTouchPoints=5,
    p=>p.navigator.userAgentData={mobile:true},
    p=>p.ctx.File=undefined
  ]) {
    const p = page();
    configure(p);
    assert.equal(p.available(),false);
    await assert.rejects(p.capture(),{code:"unsupported"});
    assert.equal(p.requests.length,0);
  }
});

test("同步请求无音频的标签页，取一帧立即停止，压缩时只重用本地画布",async()=>{
  const p = page({encode:(fn,i)=>fn(jpeg(i<4 ? 790000 : 540000))});
  const capture = p.capture();
  assert.deepEqual(p.requests,[{video:{displaySurface:"browser"},audio:false,
    selfBrowserSurface:"exclude",surfaceSwitching:"exclude",monitorTypeSurfaces:"exclude",systemAudio:"exclude"}]);
  const file = await capture;
  assert.ok(file instanceof File);
  assert.equal(file.name,"result-page.jpg");
  assert.equal(file.type,"image/jpeg");
  assert.equal(file.size,540000);
  assert.equal(p.videos[0].muted,true);
  assert.deepEqual(p.frames[0],{source:"video",x:0,y:0,w:2304,h:1296});
  assert.deepEqual(p.frames.map(f=>f.source),["video","canvas"]);
  assert.ok(p.frames[1].w < p.frames[0].w);
  assert.ok(p.encodes.every(e=>e.stopped && e.type==="image/jpeg"));
  p.cleaned();
});

test("拒绝桌面、窗口、不能确认的类型及额外音轨，所有轨道都停止",async()=>{
  for (const tracks of [[track("window")],[track("monitor")],[track(null)],
    [Object.assign(track(),{getSettings:undefined})],
    [Object.assign(track(),{getSettings(){throw new Error("private");}})],
    [track(),track("browser","audio")],[track(),track()],[]]) {
    const p = page({tracks});
    await assert.rejects(p.capture(),{code:"wrong_surface"});
    assert.equal(p.videos.length,0);
    assert.equal(p.frames.length,0);
    p.cleaned();
  }
});

test("第一帧可用前再次核验共享类型，禁止切换到窗口后绘制",async()=>{
  const p = page({play:pending});
  const result = p.capture();
  await tick();
  p.tracks[0].surface = "window";
  p.videos[0].onloadeddata();
  await assert.rejects(result,{code:"wrong_surface"});
  assert.equal(p.frames.length,0);
  p.cleaned();
});

test("用户取消授权、系统不支持或出现读屏错误，只公开固定错误码",async()=>{
  for (const [name,code] of [["NotAllowedError","cancelled"],["AbortError","cancelled"],
    ["NotSupportedError","unsupported"],["NotReadableError","failed"]]) {
    const cause = Object.assign(new Error("private"),{name});
    const p = page({tracks:[],pick:()=>{if (name==="AbortError") throw cause;return Promise.reject(cause);}});
    await assert.rejects(p.capture(),{code,message:code});
    p.cleaned();
  }
});

test("选择期间取消或超时，迟到的授权只会触发停止，不影响下次请求",async()=>{
  const cancelled = new AbortController();
  cancelled.abort();
  const hidden = page();
  await assert.rejects(hidden.capture({signal:cancelled.signal}),{code:"cancelled"});
  assert.equal(hidden.requests.length,0);
  for (const timeOut of [false,true]) {
    let respond;
    const p = page({pick:stream=>new Promise(resolve=>{respond=()=>resolve(stream);})});
    const controller = new AbortController();
    const result = p.capture({signal:controller.signal});
    await assert.rejects(p.capture(),{code:"failed"});
    assert.equal(p.requests.length,1);
    if (timeOut) p.expire();
    else controller.abort();
    await assert.rejects(result,{code:timeOut ? "failed" : "cancelled"});
    respond();
    await tick();
    assert.equal(p.frames.length,0);
    p.cleaned();
    p.navigator.mediaDevices.getDisplayMedia = () => Promise.reject({name:"AbortError"});
    await assert.rejects(p.capture(),{code:"cancelled"});
  }
});

test("等待视频时外部中止、停止共享、播放失败或卡住均回收资源",async()=>{
  for (const action of ["abort","ended","videoError","timeout"]) {
    const p = page({play:pending});
    const controller = new AbortController();
    const result = p.capture({signal:controller.signal});
    await tick();
    const late = p.videos[0].onloadeddata;
    if (action==="abort") controller.abort();
    if (action==="ended") p.tracks[0].handlers.get("ended")();
    if (action==="videoError") p.videos[0].onerror();
    if (action==="timeout") p.expire();
    await assert.rejects(result,{code:["abort","ended"].includes(action) ? "cancelled" : "failed"});
    late();
    assert.equal(p.frames.length,0);
    p.cleaned();
  }
  const p = page({play:()=>Promise.reject(new Error("private"))});
  await assert.rejects(p.capture(),{code:"failed"});
  p.cleaned();
});

test("空帧、画布绘制异常、编码失败、不支持 JPEG 或文件过大时不交付",async()=>{
  for (const options of [{width:0},{draw(){throw new Error("private");}},
    {encode:fn=>fn(null)},{encode:fn=>fn(jpeg(10,"image/png"))},{encode:fn=>fn(jpeg(605000))},
    {encode(){throw new Error("private");}}]) {
    const p = page(options);
    await assert.rejects(p.capture(),{code:"failed"});
    p.cleaned();
  }
});

test("编码期间取消或超时，清空画布，迟到的编码回调不能交付或重复截取",async()=>{
  for (const timeOut of [false,true]) {
    let complete;
    const p = page({encode:fn=>{complete=fn;}});
    const controller = new AbortController();
    const result = p.capture({signal:controller.signal});
    await tick();
    assert.equal(p.tracks[0].stops,1);
    if (timeOut) p.expire();
    else controller.abort();
    await assert.rejects(result,{code:timeOut ? "failed" : "cancelled"});
    complete(jpeg(600000));
    assert.equal(p.encodes.length,1);
    assert.equal(p.frames.length,1);
    p.cleaned();
  }
});
