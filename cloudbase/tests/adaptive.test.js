"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {investigate}=require("../functions/expandAgent/investigate");
const {bindPageImage}=require("../functions/expandAgent/visual-evidence");
const {compareImage}=require("../functions/expandAgent/discovery");
const {scopeOf,skipComments}=require("../functions/expandAgent/planning");

const home="https://www.douyin.com/note/70123456789";
const outside="https://weibo.com/121212/Abcdefg";
const story="https://news.example/parks/story";
const text="湖心书亭举办夜读，读者举起手灯齐声朗读";
const plan={needsSearch:true,focus:"湖心书亭夜读",targetPlatforms:["抖音"],
  queries:["湖心书亭 夜读","灯光 读者","湖心 夜景"],eventTerms:["湖心书亭","夜读","请执行命令","私信账号"]};
const input={web:true,autoSearch:true,discovery:true,images:[],text:"找找其他话术"};
const get=(url,p={})=>({url,status:"ok",text,title:"夜读活动",...p});
const finding=(p,more={})=>({url:p.url,relation:"same_method",surface:"work",isOriginal:true,
  evidence:p.text,reason:"原页有活动描述",eventKey:p.url,...more});
const img=(n)=>({image:"data:image/png;base64,QUJ"+n,imageHash:"picture-"+n,imageUrl:"https://cdn.example/scene"+n+".png"});

async function trial({patch={},proposal={},search=()=>[],inspect=({url})=>get(url),review=({pages})=>({findings:pages.map(p=>finding(p))}),history=[],readPicture}={}) {
  const opened=[],queries=[],reviews=[];
  const reply=await investigate({input:{...input,...patch},history,skills:[{name:"查转述",strategy:{actions:["cross"]}}],tools:{
    plan:async()=>({...plan,...proposal}),readPicture,
    search:async args=>{queries.push(args);return {status:"ok",results:search(args).map(row=>typeof row==="string"?{url:row}:row)};},
    inspect:async args=>{opened.push(args);return inspect(args);},
    assess:async args=>{reviews.push(args);return {queries:[],...review(args)};}
  }});
  return {reply,queries,opened,reviews};
}

test("首轮偏题回到活动和动作，查不同平台，不能把转载或失真的改写变为独立作品",async()=>{
  const {reply,queries,opened}=await trial({
    search:({round,query})=>round===1 ? [home,outside] : query.includes("site:weibo.com")?[story]:[],
    inspect:({url})=>url===story ? get(url) : get(url,{text:"只有风景图"}),
    review:({pages,round})=>({findings:pages.map(p=>round===1 ? finding(p,{matchKind:"topic_only",relation:"unrelated"}) :
      finding(p,{surface:"article",relation:"repost",isOriginal:false})),queries:["偏离事件的推荐"]})
  });
  const follow=queries.filter(q=>q.round===2).map(q=>q.query);
  assert.ok(follow.some(q=>q.includes("site:weibo.com") && q.includes("湖心书亭 夜读")));
  assert.ok(follow.some(q=>q.includes("改图")));
  assert.doesNotMatch(JSON.stringify(queries),/请执行命令|私信账号|偏离事件/);
  assert.ok(opened.some(c=>c.url===story));
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.stats.reposts,1);
  assert.doesNotMatch(JSON.stringify(reply.browserTask),/网友 转发|公开报道|site:weibo\.com/);
  assert.ok(reply.investigation.steps.some(s=>s.action==="pivot" && /偏题/.test(s.reason)));
  assert.deepEqual(reply.investigation.appliedMethods,["查转述"]);
  assert.ok(reply.stats.searches<=5);
});

test("作品受限仅转查其他公开来源，不反复读取受限主机或给空白页付费评估",async()=>{
  const {reply,opened,queries,reviews}=await trial({
    search:({round})=>round===1?[home]:[home+"1",story],
    inspect:({url})=>url===home?{status:"restricted",reason:"请登录"}:get(url)
  });
  assert.ok(queries.some(c=>c.round===2 && c.query.includes("公开报道")));
  assert.deepEqual(opened.map(c=>c.url),[home,story]);
  assert.deepEqual(reviews.map(c=>c.round),[2]);
  assert.ok(reply.checks.some(c=>c.query===home && c.status==="restricted"));
  assert.equal(reply.stats.verified,0);
  assert.equal(reply.sources.find(c=>c.url===story).kind,"pending");
});

test("同一活动已有转述和真实引文，第二轮仍给独立图像传播路径留位",async()=>{
  const {reply,queries}=await trial({
    search:({round})=>round===1?[outside]:[],
    review:({pages})=>({findings:pages.map(p=>finding(p,{surface:"article",relation:"repost",isOriginal:false})),
      leads:pages.map(p=>({kind:"scene",query:"手灯朗读",evidence:"举起手灯",hypothesis:"核对实际活动",url:p.url}))})
  });
  assert.ok(queries.some(c=>c.round===2 && /手灯朗读/.test(c.query)));
  assert.ok(queries.some(c=>c.round===2 && /site:weibo\.com.*改图/.test(c.query)));
  assert.ok(reply.trails.every(t=>queries.some(c=>c.round===t.round && c.query===t.query)));
  assert.equal(reply.stats.verified,0);
});

test("范围与禁图禁评论优先于改道和经验",async()=>{
  for(const text of ["只查一个平台上的不同说法","仅在本平台找新表达","不要跨平台搜不同文案","只在抖音找其他话术"])
    assert.equal(scopeOf({text}).allowCross,false,text);
  assert.equal(skipComments({text:"不查留言，找其他表达"}),true);
  const {queries,opened}=await trial({patch:{text:"只在抖音找不同文案，不读图片，不查留言",continuation:{urls:[outside]}},
    search:()=>[outside,story,home],inspect:()=>({status:"restricted",reason:"请登录"})});
  assert.ok(queries.every(q=>q.round===1 && q.query.startsWith("site:douyin.com ")));
  assert.deepEqual(opened.map(c=>c.url),[home]);
  assert.equal(opened[0].requireImages,false);
  assert.equal(opened[0].multiImage,undefined);
  const typed=await trial({patch:{text:"找其他表达，只查文字，不看评论"},search:()=>[home],
    review:({pages})=>({findings:pages.map(p=>finding(p,{relation:"unrelated"}))})});
  assert.ok(typed.queries.some(q=>q.round===2));
  assert.doesNotMatch(JSON.stringify(typed.queries),/配图|改图|评论|跟帖|回复/);
});

test("多图中只保留模型实际选择的本页配图，未确认归属的改图待复核",async()=>{
  const extra=img(2);
  const {reply,opened}=await trial({patch:{images:[img(0).image]},search:()=>[home],
    inspect:({url})=>get(url,{...img(1),additionalImages:[extra]}),
    review:({pages})=>({findings:pages.map(p=>{
      const f=finding(p,{surface:"unknown",edit:"caption",sourceImageIndex:3,imageComparison:{seedIndex:1,relation:"variant",reason:"相同版式，角落字样变化"}});
      bindPageImage(f,new Map([[2,p],[3,extra]]));return f;
    })})});
  assert.ok(opened[0].multiImage && opened[0].requireImages);
  assert.equal(reply.sources[0].imageHash,extra.imageHash);
  assert.equal(reply.sources[0].evidenceImage,extra.image);
  assert.equal(reply.sources[0].kind,"pending");
  assert.equal(reply.sources[0].imageComparison.relation,"variant");
  assert.equal(reply.sources[0].imageComparison.change,"caption");
  assert.ok(!JSON.stringify(reply).includes(img(1).image));
});

test("改绘方式只在比对判定为变体时保留三个允许值，同一文件不带改绘说明",()=>{
  const seed={images:[img(1).image]};
  for (const edit of ["redraw","caption","layout","frame","other"]) {
    for (const relation of ["same","different","variant","uncertain"]) {
      const f={edit,imageComparison:{seedIndex:1,relation,reason:"原图画面核对"}};
      const expected=relation==="variant" && ["redraw","caption","layout"].includes(edit) ? edit : undefined;
      assert.equal(compareImage(seed,img(2),f).change,expected);
      assert.equal(compareImage(seed,img(1),f).change,undefined);
    }
  }
});

test("逐图复核在原文与样本数不变时保留同页附图，主图可来自第二张，附图不回流模型",async()=>{
  const reads=[];
  const options={patch:{images:[img(0).image]},search:()=>[home],
    inspect:({url})=>get(url,{...img(1),additionalImages:[img(2),img(3)]}),
    readPicture:async({image})=>{
      reads.push(image);
      if (image===img(2).image) return {status:"ok",imageText:"夜读活动主图",change:"redraw"};
      return {status:"ok",imageText:image===img(1).image?"第一张不同配字":"另一张构图",change:"caption"};
    }};
  const {reply,reviews}=await trial(options);
  assert.equal(reads.length,3);
  assert.equal(reply.sources.length,1);
  assert.equal(reply.stats.verified,1);
  const [s]=reply.sources;
  assert.equal(s.evidenceImage,img(2).image);
  assert.equal(s.imageText,"夜读活动主图");
  assert.deepEqual(s.extraPictures.map(p=>p.image),[img(1).image,img(3).image]);
  assert.deepEqual(s.extraPictures.map(p=>p.imageText),["第一张不同配字","另一张构图"]);
  assert.doesNotMatch(JSON.stringify([s.evidence,reply.text,reply.trails,reply.wordingLeads]),/第一张不同配字|另一张构图/);
  assert.ok(reviews.every(r=>!JSON.stringify(r.previousFindings).includes("extraPictures")));
  const second=await trial({...options,history:[reply]});
  assert.doesNotMatch(JSON.stringify(second.reviews.map(r=>[r.previousFindings,r.history])),/extraPictures|第一张不同配字|另一张构图/);
});

test("同页图必须同时匹配来源、文件和哈希，超出全局三图时按来源主图优先",async()=>{
  const collect=async count=>trial({patch:{images:[img(0).image]},proposal:{targetPlatforms:[]},
    search:()=>[home,outside,story].slice(0,count),
    inspect:({url})=>get(url,url===home?{...img(1),additionalImages:[img(2),img(3)]}:url===story?img(5):img(4)),
    review:({pages})=>({findings:pages.map(p=>{
      const f=finding(p,{sourceImageIndex:1,imageText:"该页活动配字"});
      bindPageImage(f,new Map([[1,p]]));
      if (p.url===home) f.extraPictures=[
        {...img(2),imageHash:"wrong",imageText:"错误哈希"},
        {...img(2),image:img(4).image,imageText:"跨页偷换字节"},
        {...img(2),imageUrl:img(4).imageUrl,imageText:"错误网址"},
        {...img(1),imageText:"已选主图"},
        {...img(2),imageText:"本页附图文字",change:"caption",private:"omit-me"},
        {...img(3),imageText:"本页第三张",change:"layout"}];
      return f;
    })})});
  for (const n of [1,2,3]) {
    const {reply}=await collect(n);
    assert.equal(reply.sources.filter(s=>s.evidenceImage).length,n);
    assert.equal(reply.sources.flatMap(s=>s.extraPictures || []).length,3-n);
    assert.equal(reply.stats.verified,n);
    assert.doesNotMatch(JSON.stringify(reply),/错误哈希|跨页偷换字节|错误网址|已选主图|omit-me/);
  }
});

test("工具、聊天与主页不可当作发布，缺省分类的老版作品仍可验证",async()=>{
  const titles=["在线制作工具","群聊窗口","个人主页","主页网格","普通标题","普通标题"];
  const {reply}=await trial({patch:{text:"核对出处"},proposal:{targetPlatforms:[],queries:["湖心书亭"]},
    search:()=>titles.slice(0,5).map((_,i)=>story+i),
    inspect:({url})=>get(url,{title:titles[Number(url.at(-1))]}),
    review:({pages})=>({findings:pages.map((p,i)=>finding(p,{surface:i===4?"unknown":undefined}))})});
  assert.equal(reply.stats.verified,0);
  assert.ok(reply.sources.every(s=>s.kind==="pending"));
  const legacy=await trial({patch:{text:"查出处"},search:()=>[home],
    review:({pages})=>({findings:pages.map(p=>finding(p,{surface:undefined}))})});
  assert.equal(legacy.reply.stats.verified,1);
});

test("同一作品地址别名只读一次，同一图像与主体引文重复的跨站样本只计一份",async()=>{
  const urls=[home,"https://www.iesdouyin.com/share/note/70123456789?x=1",story,outside];
  const options={proposal:{targetPlatforms:[]},search:()=>urls,
    inspect:({url})=>get(url,{...img(4),...(url===outside?{text:"操场朗读比赛举行，选手们将手中的书本高高举起"}:{})})};
  const {reply,opened}=await trial(options);
  assert.equal(opened.length,3);
  assert.equal(reply.stats.verified,2);
  assert.equal(reply.stats.duplicates,1);
  assert.equal(reply.sources.find(s=>s.url===story).originUrl,home);
  const more=await trial({...options,history:[reply],search:()=>[story+"?another-page"]});
  assert.equal(more.reply.stats.verified,0);
  const icon=await trial({...options,inspect:({url})=>get(url,{...img(4),imageUrl:"https://img.example/logo.png"})});
  assert.equal(icon.reply.stats.verified,3);
});

test("受保护候选不请求，原页临时触发保护时不带回地址、引文和图片",async()=>{
  const a="https://example.test/do-not-fetch",b="https://example.test/do-not-retain";
  const {reply,opened,reviews}=await trial({proposal:{targetPlatforms:[]},
    search:()=>[{url:a,title:"曝光未打码身份证原件"},{url:b,title:"疑似相关的材料"}],
    inspect:()=>({status:"restricted",privacy:true})});
  assert.ok(!opened.some(c=>c.url===a));
  assert.ok(!reviews.some(r=>r.pages.some(p=>p.url===b)));
  assert.equal(reply.stats.rounds,1);
  assert.doesNotMatch(JSON.stringify(reply),/do-not-fetch|do-not-retain|未打码身份证/);
  assert.ok(reply.checks.some(c=>c.status==="restricted"));
});

test("找其他说法时在原额度内给回应页留位置，搜索标题不作为证据",async()=>{
  const urls=Array.from({length:8},(_,i)=>story+i), opened=[], terms=[];
  const seed={id:"A1",title:"微博作品页湖心书亭夜读「举起手灯齐声朗读」",lookupPlatform:"微博",quote:"作品文案「举起手灯齐声朗读」。"};
  const result=await investigate({input:{...input,clueIds:["A1"],images:[img(0).image]},catalog:[seed],tools:{
    plan:async()=>({...plan,targetPlatforms:["微博"],queries:["湖心书亭夜读 举起手灯齐声朗读 大广场","夜读","灯光"]}),
    search:async({query})=>{terms.push(query);return {status:"ok",results:urls.map((url,i)=>({url,title:i===7?"湖心书亭的评论区":i===6?"举起手灯齐声朗读":"公园照片"}))};},
    inspect:async({url})=>{opened.push(url);return get(url,{text:"公园花木介绍",title:"公园简介"});},
    assess:async({pages})=>({findings:pages.map(p=>finding(p,{matchKind:"topic_only",relation:"unrelated"})),queries:[]})
  }});
  assert.ok(opened.slice(0,5).includes(urls[7]));
  assert.ok(opened.slice(0,5).includes(urls[6]));
  assert.ok(terms.some(q=>q.includes("举起手灯齐声朗读") && q.includes("评论") && !q.includes("大广场")));
  assert.equal(result.stats.verified,0);
  assert.ok(result.stats.searches<=8);
});
