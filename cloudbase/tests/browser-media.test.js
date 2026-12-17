"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {scan} = require("../browser/douyin");
const {createVisualReader,readVisuals} = require("../browser/vision");

const url = "https://www.douyin.com/video/8800000000000000012";
const query = "山间听雨", search = "https://www.douyin.com/search/"+encodeURIComponent(query);

test("移动或消失的裁片单独作废，保留其余仍归属同一作品的裁片",async()=>{
  const crops=[], validations=new Map();
  const targets=["frame","image","commentImage"].map((kind,i)=>({
    kind,position:["视频 1.0 秒","配图 1","评论 1 配图 1"][i],
    clip:{x:50,y:i*150,width:180,height:120}
  }));
  const page={url:()=>url,screenshot:async({clip})=>{
    const bytes=Buffer.from("one crop");
    crops.push({clip,bytes});
    return bytes;
  }};
  const results=await createVisualReader(async()=>query)(page,{url,targets,validateTarget:async t=>{
    const count=(validations.get(t)||0)+1;
    validations.set(t,count);
    return t===targets[0] ? count<3 : t===targets[2];
  }});
  assert.deepEqual(crops.map(c=>c.clip),[targets[0].clip,targets[2].clip]);
  assert.ok(crops.every(c=>c.bytes.every(n=>n===0)));
  assert.deepEqual(results,[{kind:"commentImage",position:"评论 1 配图 1",text:query}]);
});

test("第 100 张搜索卡仍绑定当前作品，原图截取后清空",async()=>{
  let bytes;
  const page={url:()=>search,screenshot:async()=>bytes=Buffer.from("cover")};
  const target={kind:"cover",position:"主图 100",url,clip:{x:32,y:6,width:190,height:120}};
  const results=await createVisualReader(async()=>query)(page,{
    url:search,query,targets:[target],validateTarget:async t=>t===target
  });
  assert.deepEqual(results,[{kind:"cover",position:"主图 100",text:query}]);
  assert.ok(bytes.every(n=>n===0));
  const filtered=await createVisualReader(async()=>"文".repeat(265)+"联系方式")(page,{
    url:search,query,targets:[target],validateTarget:async t=>t===target
  });
  assert.equal(filtered[0].text,"");
  assert.ok(bytes.every(n=>n===0));
});

test("自定义读图回传后再次确认主图位置，隐私信息不因截短绕过过滤",async()=>{
  let shifted=0;
  const page={
    url:()=>url,goto:async()=>({status:()=>200}),waitForTimeout:async()=>{},
    evaluate:async()=>({state:"work",result:{url,text:"古镇散步",comments:[]},
      targets:[1,2,3].map(n=>({kind:"image",position:"配图 "+n,
        clip:{x:n===1 ? shifted : 0,y:140*n,width:260,height:124}}))})
  };
  const out=await scan(page,{urls:[url],bodyOnly:true,readVisuals:async(_,args)=>{
    shifted+=32;
    return args.targets.map((t,i)=>({...t,text:["移位未核","文".repeat(265)+"联系方式",query][i]}));
  }});
  assert.deepEqual(out.results[0].visuals,[{kind:"image",position:"配图 3",text:query}]);
});

// Opt in with JANUS_TEST_VISION=1. The browser only sees generated media;
// no platform, account, capture of the desktop, or remote OCR is involved.
const localVision={skip:process.platform!=="darwin" || process.env.JANUS_TEST_VISION!=="1"};
async function offline(t,html,grid) {
  const {chromium}=require("../browser/node_modules/playwright-core");
  const browser=await chromium.launch({channel:"chrome",headless:true,chromiumSandbox:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1080,height:720},serviceWorkers:"block"});
  await context.route("**/*",route=>{
    const request=route.request().url();
    const body=request===url ? html : request===search ? grid : undefined;
    return body ? route.fulfill({contentType:"text/html; charset=utf-8",body}) : route.abort();
  });
  return context.newPage();
}

test("竖屏视频只读真实画面，播放器两侧的个人组件不入镜，遮在画面内则拒绝",localVision,async t=>{
  const page=await offline(t,`<!doctype html><style>
    body{margin:0} .xgplayer{position:relative;width:960px;height:512px}
    video{width:100%;height:100%;display:block;object-fit:contain}
    .side{position:absolute;left:8px;top:97px;width:200px;height:96px}
    </style>
    <div data-e2e="video-detail"><div data-e2e="player-container"><div class="xgplayer">
      <xg-video-container><video muted playsinline></video></xg-video-container>
      <span class="side" data-e2e="avatar" aria-hidden="true" style="pointer-events:none">侧栏</span>
      <xg-controls style="position:absolute;bottom:0;left:0;right:0;height:40px">控制台</xg-controls>
    </div></div><h1>古镇散步</h1></div>
    <script>
      const drawing=document.createElement("canvas");
      drawing.width=360; drawing.height=640;
      const paint=()=>{
        const ctx=drawing.getContext("2d");
        ctx.fillStyle="white";ctx.fillRect(0,0,360,640);
        ctx.fillStyle="black";ctx.font="60px PingFang SC";
        ctx.fillText("山间听雨",58,260);
      };
      const screenVideo=document.querySelector("video");
      screenVideo.srcObject=drawing.captureStream(20);
      screenVideo.addEventListener("playing",()=>screenVideo.pause(),{once:true});
      screenVideo.play();setInterval(paint,50);
    </script>`);
  const clips=[];
  const read=async(page,args)=>{
    clips.push(...args.targets.map(t=>t.clip));
    return readVisuals(page,args);
  };
  const out=await scan(page,{urls:[url],bodyOnly:true,readVisuals:read});
  assert.deepEqual(clips,[{x:336,y:0,width:288,height:472}]);
  assert.equal(out.results[0].visuals[0].kind,"frame");
  assert.equal(out.results[0].visuals[0].text,query);
  assert.doesNotMatch(JSON.stringify(out),/侧栏|控制台|clip|data:image/);
  await page.locator(".side").evaluate(el=>el.style.left="370px");
  const blocked=await scan(page,{urls:[url],bodyOnly:true,resume:true,readVisuals:read});
  assert.equal(clips.length,1);
  assert.equal(blocked.results[0].visuals,undefined);
});

test("搜索主图扣除时长栏。浮层、二维码或控制条遮挡中心时不读取",localVision,async t=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="360" height="180"><rect width="100%" height="100%" fill="white"/><text x="50" y="90" font-family="PingFang SC" font-size="54">山间听雨</text></svg>';
  const tile=(n,attr,top)=>'<article data-e2e="search-video-card"><a href="'+url.slice(0,-1)+n+'"><img src="data:image/svg+xml;base64,'+
    Buffer.from(svg).toString("base64")+'"></a><div '+attr+' style="top:'+top+'px">遮挡</div></article>';
  const grid='<style>body{margin:0}section{display:grid;grid-template-columns:380px 380px}article{position:relative}article div{position:absolute;height:30px;width:360px;left:0}</style>'+
    '<section data-e2e="search-list">'+tile(2,'data-e2e="video-duration"',150)+tile(3,'data-e2e="video-duration"',70)+
    tile(4,'data-e2e="qr-code"',150)+tile(5,'',76)+'</section>';
  const page=await offline(t,"<h1>古镇散步</h1>",grid), clips=[];
  const out=await scan(page,{mode:"exact",query,bodyOnly:true,readVisuals:async(p,args)=>{
    clips.push(...args.targets.map(t=>t.clip));
    return readVisuals(p,args);
  }});
  assert.deepEqual(clips,[{x:0,y:0,width:360,height:150}]);
  assert.deepEqual(out.covers.map(c=>[c.url,c.text]),[[url,query]]);
});
