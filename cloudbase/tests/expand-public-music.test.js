"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {Readable}=require("node:stream");
const {createInspector}=require("../functions/expandAgent/inspect");
const {publication}=require("../functions/expandAgent/work-links");

const id="abcDEF_1234",other="abcDEF_9831";
const original="https://www.youtube.com/watch?v="+id;
const inspect=async (html,url=original)=>{
  const requests=[];
  const result=await createInspector({
    lookup:async()=>[{address:"93.184.216.34",family:4}],
    request:async target=>{
      requests.push(target.href);
      const data=Readable.from([Buffer.from(html)]);
      data.statusCode=200;
      data.headers={"content-type":"text/html; charset=utf-8"};
      return data;
    }
  })({url,candidate:{title:"检索摘要不是当前作品",snippet:"评论区传闻"}});
  assert.deepEqual(requests,[url]);
  return result;
};
const wrap=(html,videoId=id)=>'<ytd-watch-flexy video-id="'+videoId+'"><ytd-watch-metadata><h1>窑口手记</h1>'+
  '<div id="description-inline-expander">本期拍摄瓷器烧制。</div></ytd-watch-metadata>'+html+'</ytd-watch-flexy>';
const music=(inside,attributes="")=>'<ytd-video-description-music-section-renderer '+attributes+'>'+
  inside+'</ytd-video-description-music-section-renderer>';
const heading="<h2>音乐</h2><span>1 首歌曲</span>";
const song='<ytd-video-description-song-renderer><span id="song">纸风筝</span>'+
  '<span class="artist">演唱者甲</span><a href="/channel/abc">原唱者乙</a></ytd-video-description-song-renderer>';
const card=music(heading+song);
const comment=(body,attrs="")=>'<ytd-comment-thread-renderer '+attrs+'>'+
  '<ytd-comment-view-model><a id="author-text" href="/@reader">留言者名字</a>'+
  '<span>旁栏留言</span><yt-attributed-string id="content-text">'+body+'</yt-attributed-string>'+
  '<button>有用</button></ytd-comment-view-model></ytd-comment-thread-renderer>';

test("同一作品的公开链接去重，拒绝作品号冲突及签名分享页",()=>{
  for(const url of [original+"&t=12","https://youtube.com/shorts/"+id+"?feature=share",
    "https://m.youtube.com/live/"+id,"https://youtu.be/"+id+"?t=30"]) {
    assert.deepEqual(publication(url),{url:original,key:"youtube:"+id});
  }
  for(const url of [original+"&v="+other,original+"&signature=private",
    "https://www.youtube.com/shorts/"+id+"?v="+other,"https://youtu.be/"+id+"/x",
    "https://youtu.be.invalid/"+id,"https://www.youtube.com/@"+id,"https://www.youtube.com/playlist?list="+id])
    assert.equal(publication(url),undefined);
});

test("单曲音乐卡与评论逐条绑定主作品，同时保留原始可见文字，不包含演唱者、昵称及页面控件",async()=>{
  const quote="青瓷的器型起源于哪座古窑";
  const p=await inspect('<link rel="canonical" href="https://youtube.com/shorts/'+id+'">'+
    wrap(card+"<ytd-comments><ytd-comments-header-renderer>208 条评论</ytd-comments-header-renderer>"+
      comment(quote)+comment("火候变化会影响釉色")+comment(quote)+comment("@读者 请回信")+"</ytd-comments>"));
  assert.equal(p.status,"ok");
  assert.deepEqual(p.musicCard,{workId:id,name:"纸风筝",evidence:"音乐 1 首歌曲 纸风筝"});
  assert.equal(p.text,"窑口手记 本期拍摄瓷器烧制。 "+p.musicCard.evidence);
  assert.deepEqual(p.commentQuotes,[quote,"火候变化会影响釉色"]);
  assert.equal(p.commentStatus,"visible");
  assert.doesNotMatch(JSON.stringify(p),/旁栏|名字|演唱者|原唱者|读者|有用|208|检索摘要|传闻/);
});

test("只取当前编号，隐藏配乐、推荐区、脚本、错配回复以及邻接线程不能串进证据",async()=>{
  const otherCard=music(heading+'<span id="song">错配作品</span>');
  const fake=otherCard+comment("邻居的回复");
  const p=await inspect(wrap(fake,other)+wrap(
      '<div id="secondary">'+fake+'</div><ytd-compact-video-renderer>'+fake+'</ytd-compact-video-renderer>'+
      '<div hidden>'+fake+'</div><div style="display:none">'+fake+'</div><div aria-hidden="true">'+fake+'</div>'+
      '<script type="application/json">{"song":"隐藏歌曲"}</script>'+
      music(heading+song,'video-id="'+other+'"')+comment("不可采用",'video-id="'+other+'"')+
      card+comment("这是主作品的回复"))+comment("外部线程"));
  assert.equal(p.status,"ok");
  assert.equal(p.musicCard.name,"纸风筝");
  assert.deepEqual(p.commentQuotes,["这是主作品的回复"]);
  assert.doesNotMatch(JSON.stringify(p),/邻居|错配作品|隐藏歌曲|不可采用|外部线程/);
  const conflict=await inspect('<link rel="canonical" href="https://youtube.com/shorts/'+other+'">'+wrap(card));
  assert.equal(conflict.status,"restricted");
  assert.equal(conflict.musicCard,undefined);
});

test("多曲、多卡、不可见曲名、未标明归属的卡片均不提供曲名证据",async()=>{
  const invalid=[
    music("<b>音乐</b><span>2 首歌曲</span>"+song),
    music(heading+song+song),card+card,
    music(heading+'<span hidden id="song">纸风筝</span><span>演唱者甲</span>'),
    music(heading+'<span id="song">@用户</span>'),
    music(heading+'<span class="artist">演唱者甲</span>'),
    '<div class="music-card recommended"><b>音乐</b><i class="song-name">纸风筝</i></div>',
    '<div style="opacity:0">'+card+'</div>'
  ];
  for (const block of invalid) {
    const p=await inspect(wrap(block));
    assert.equal(p.status,"ok");
    assert.equal(p.musicCard,undefined);
    assert.doesNotMatch(p.text,/音乐|纸风筝|演唱者|用户/);
  }
  const loose=await inspect('<article><p>窑口手记</p>'+card+comment("未归属的回复")+'</article>');
  assert.equal(loose.musicCard,undefined);
  assert.equal(loose.comments,"");
});

test("展开后的单曲栏兼容英文、繁体中文，受限评论区与评论关闭不当作读取成功",async()=>{
  for (const label of ["Music\n1 song","音樂\n1 首歌"]) {
    const p=await inspect(wrap(music(label+"\n纸风筝\n演唱者甲")+
      '<ytd-comments><ytd-message-renderer>Comments are disabled</ytd-message-renderer></ytd-comments>'));
    assert.equal(p.musicCard.name,"纸风筝");
    assert.equal(p.musicCard.evidence,label.replace("\n"," ")+" 纸风筝");
    assert.equal(p.commentStatus,"restricted");
    assert.equal(p.comments,"");
    assert.doesNotMatch(p.text,/演唱者/);
  }
});

test("主作品简介之外的明确配乐栏可回查，正文或评论自称配乐卡不算平台音乐标注",async()=>{
  const url="https://www.bilibili.com/video/BV1abcde1234";
  const p=await inspect('<article data-bvid="BV1abcde1234"><div class="video-desc">出窑</div>'+
    '<section class="music-card"><b>配乐</b><span class="song-title">《纸风筝》</span>'+
    '<span class="singer">演唱者甲</span></section><aside class="recommended">'+card+'</aside>'+
    '<div class="comment-item"><div class="comment-content">讲解器型</div></div></article>',url);
  assert.deepEqual(p.musicCard,{workId:"BV1abcde1234",name:"纸风筝",evidence:"配乐 《纸风筝》"});
  assert.equal(p.text,"出窑 配乐 《纸风筝》");
  assert.deepEqual(p.commentQuotes,["讲解器型"]);
  const fake=await inspect('<article data-bvid="BV1abcde1234"><p>背景乐介绍，音乐 1 首歌曲 纸风筝</p>'+
    '<div class="comment-item"><div class="music-card">配乐 <i class="song-title">纸风筝</i></div></div></article>',url);
  assert.equal(fake.musicCard,undefined);
});

const bili="https://www.bilibili.com/video/BV1abcde1234";
const tag='<div class="tag bgm-tag"><a class="tag-link bgm-link" href="/audio/7">发现《纸风筝》</a></div>';
const main=(inner,canonical=bili)=>'<meta property="og:url" content="'+canonical+'"><div class="left-container">'+
  '<h1 class="video-title">出窑</h1><div class="tag-panel">'+inner+'</div></div>';

test("B 站作品专有的背景乐发现标签绑定主作品，屏蔽推荐卡及其他站点仿冒",async()=>{
  const p=await inspect(main(tag+'<div class="right-container">'+tag.replace("纸风筝","相邻配乐")+"</div>"),bili);
  assert.deepEqual(p.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence:"发现《纸风筝》"});
  assert.equal(p.text,"出窑 发现《纸风筝》");
  assert.doesNotMatch(JSON.stringify(p),/相邻配乐/);
  const conflict=await inspect(main(tag,bili+"z"),bili);
  assert.equal(conflict.status,"restricted");
  for(const data of [main(tag+tag),main(tag.replace("tag-link","other")),main(tag.replace("bgm-tag","other")),
    main(tag.replace("发现","推荐")),main(tag.replace("纸风筝","纸风筝》《相邻配乐")),main('<aside>'+tag+'</aside>'),
    main('<section class="video-card">'+tag+'</section>'),main(tag.replace("<a ","<a hidden ")),
    '<meta property="og:url" content="'+bili+'"><h1>影片</h1>'+tag,
    '<div class="left-container"><h1>影片</h1>'+tag+'</div>']) {
    assert.equal((await inspect(data,bili)).musicCard,undefined);
  }
  assert.equal((await inspect(wrap(tag))).musicCard,undefined);
});

test("真实 HTML 经调查核实只认可同作品中逐字音乐卡和同一条主题评论",async()=>{
  const {investigate}=require("../functions/expandAgent/investigate");
  const quote="这种青瓷的工艺从哪里来";
  for(const scoped of [true,false]) {
    const metadata='<head><link rel="canonical" href="'+original+'"><meta itemprop="duration" content="PT1M4S"></head>';
    const page=await inspect(metadata+wrap(card+"<ytd-comments>"+comment(quote,scoped?"":'video-id="'+other+'"')+"</ytd-comments>"));
    assert.equal(page.duration,64);
    const reply=await investigate({
      input:{text:"请找找还有哪些歌曲的短视频评论区讨论青瓷？",images:[],autoSearch:true,web:true,discovery:true},
      publicOnly:true,publicWorks:["春日信笺","海边信箱"],
      tools:{plan:async()=>({needsSearch:true,focus:"配乐及同页互动",queries:["青瓷 评论区"],eventTerms:["青瓷"],requireComments:true}),
        search:async()=>({status:"ok",results:[{url:original}]}),
        inspect:async()=>page,
        assess:async({pages})=>({findings:pages.map(p=>({url:p.url,surface:"comment",relation:"same_method",
          matchKind:"scene",evidence:"窑口手记",commentEvidence:quote,isOriginal:true,reason:"作品下有主题留言",eventKey:"ceramic-demo"})),queries:[]})}});
    assert.equal(reply.stats.verified,scoped?1:0);
    if (scoped) {
      const s=reply.sources.find(s=>s.verified);
      assert.equal(s.songName,"纸风筝");
      assert.equal(s.evidence,"音乐 1 首歌曲 纸风筝\n评论原文："+quote);
      assert.equal(s.url,original);
    }
  }
});

const {readPublicJSON}=require("../functions/expandAgent/inspect");
const {gzipSync}=require("node:zlib");
const view="https://api.bilibili.com/x/web-interface/view?bvid=BV1abcde1234";
const replies="https://api.bilibili.com/x/v2/reply?type=1&oid=654321&pn=1&ps=20&sort=2";
const lookup=async()=>[{address:"93.184.216.34",family:4}];
function jsonReader(data,code=200,headers={}) {
  const response=Readable.from([Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data))]);
  response.statusCode=code;
  response.headers={"content-type":"application/json; charset=utf-8",...headers};
  return {response,request:async()=>response};
}

test("公开作品与首屏回复接口不带登录或来源信息、固定公开地址，成功才交付完整 JSON",async()=>{
  for (const url of [view,replies]) {
    const body={code:0,data:{aid:654321}};
    const {response}=jsonReader(gzipSync(JSON.stringify(body)),200,{"content-encoding":"gzip"});
    const result=await readPublicJSON(url,undefined,{lookup,request:async(target,options)=>{
      assert.equal(target.href,url);
      assert.equal(options.agent,false);
      assert.equal(options.rejectUnauthorized,true);
      assert.equal(options.headers.Accept,"application/json");
      assert.doesNotMatch(JSON.stringify(options.headers),/authorization|cookie|origin|referer/i);
      let blocked=false;
      options.lookup("other.invalid",{},err=>{blocked=!!err});
      assert.equal(blocked,true);
      return response;
    }});
    assert.deepEqual(result,{status:"ok",data:body});
    assert.ok(response.destroyed);
  }
});

test("不允许改写端点、附带其他参数、指定不同页数或私网地址",async()=>{
  let contacted=0;
  const request=async()=>{contacted++;throw Error("unexpected");};
  for (const u of [view+"&token=secret",view+"#extra",view.replace("api.","spoof."),view.replace("https:","http:"),
      view.replace("api.","user@api."),view.replace("BV1","BV"),view+"0",view.replace("api.","api.fake."),
      replies.replace("pn=1","pn=2"),replies.replace("ps=20","ps=50"),replies.replace("sort=2","sort=1"),
      replies.replace("type=1","type=2"),replies.replace("oid=654321","oid=one"),replies+"&pn=1",replies+"&uid=1"]) {
    const result=await readPublicJSON(u,undefined,{lookup,request});
    assert.equal(result.status,"restricted");
    assert.deepEqual(Object.keys(result).sort(),["reason","status"]);
  }
  assert.equal((await readPublicJSON(view,undefined,{lookup:async()=>[{address:"127.0.0.1",family:4}],request})).status,"restricted");
  assert.equal(contacted,0);
});

test("拒绝跟随重定向，限流、失败、超限以及解析错误均不带回响应内容",async()=>{
  for (const [expected,raw,code,headers] of [
    ["restricted",{code:0,data:{sensitive:true}},302,{location:"https://other.invalid"}],
    ["restricted",{code:0,data:{sensitive:true}},403],["restricted",{code:0},429],
    ["restricted",{code:-352,message:"sensitive"}],["restricted",{code:-1,message:"验证 sensitive"}],
    ["restricted",Buffer.from("<html>sensitive</html>"),200,{"content-type":"text/html"}],
    ["failed",{code:-404,message:"sensitive"}],["failed",{code:0,data:{sensitive:true}},500],
    ["failed",{code:0,data:null}],["failed",Buffer.from("sensitive")],
    ["failed",Buffer.alloc(512*1024+1)],["failed",gzipSync(Buffer.alloc(512*1024+1)),200,{"content-encoding":"gzip"}]]) {
    const fixture=jsonReader(raw,code,headers);
    let count=0;
    const result=await readPublicJSON(replies,undefined,{lookup,request:async()=>{count++;return fixture.response;}});
    assert.equal(count,1);
    assert.equal(result.status,expected);
    assert.equal(result.data,undefined);
    assert.ok(fixture.response.destroyed);
    assert.doesNotMatch(JSON.stringify(result),/sensitive|https:|654321/);
  }
});

test("取消与 DNS 超时均不会继续发出请求",async()=>{
  let count=0;
  const request=async()=>{count++;throw Error("unexpected")};
  const cancel=new AbortController();
  cancel.abort();
  assert.equal((await readPublicJSON(view,cancel.signal,{lookup,request})).status,"failed");
  let done;
  const stalled=new Promise(resolve=>{done=resolve});
  const result=await readPublicJSON(view,undefined,{lookup:()=>stalled,request,timeoutMs:10});
  done(await lookup());
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(result.status,"failed");
  assert.equal(count,0);
});

test("B 站主作品多层 div 配乐栏经过固定公开接口反查首屏评论，混入的其他作品和用户字段不会回传",async()=>{
  const {publicComments}=require("../functions/expandAgent/public-comments");
  const block='<div class="video-tag-container"><div class="tag-panel"><div class="tag not-btn-tag">'+
    '<div class="bgm-tag"><div class="tag-link bgm-link">发现《纸风筝》</div></div></div></div></div>';
  const html='<meta property="og:url" content="'+bili+'/"><div class="video-container-v1">'+
    '<div class="left-container"><h1 class="video-title">窑口手记</h1>'+block+'</div>'+
    '<div class="right-container">'+block.replace('纸风筝','相邻配乐')+'</div></div>';
  const page=await inspect(html,bili);
  assert.deepEqual(page.musicCard,{name:"纸风筝",evidence:"发现《纸风筝》",workId:"BV1abcde1234"});
  assert.equal(page.text,"窑口手记 发现《纸风筝》");
  const calls=[];
  const read=(url,signal)=>readPublicJSON(url,signal,{lookup,request:async target=>{
    calls.push(target.href);
    const video={aid:654321,bvid:"BV1abcde1234",videos:1,state:0,duration:45,stat:{reply:5}};
    const row={oid:654321,type:1,state:0,member:{name:"不应带出账号"},content:{message:"青瓷釉色和窑温有什么关系？"}};
    const data=target.href===view?video:{replies:[row,{...row,oid:123456,content:{message:"青瓷，错配的回复"}}]};
    return jsonReader({code:0,data}).response;
  }});
  const result=await publicComments({read})({page,known:[],accept:q=>q.includes("青瓷"),shortVideo:true});
  assert.deepEqual(calls,[view,replies]);
  assert.equal(result.status,"hit");
  assert.deepEqual(result.quotes,["青瓷釉色和窑温有什么关系？"]);
  assert.doesNotMatch(JSON.stringify(result),/账号|错配/);
});

const {publicVideoSearch}=require("../functions/expandAgent/inspect");
const resultList=rows=>'<div class="search-page search-page-all"><div><div class="video i_wrapper search-all-list">'+
  '<div class="video-list row">'+rows+'</div></div></div></div>';
const videoUrl=n=>'//www.bilibili.com/video/BV'+String(n).padStart(10,'0')+'/?from=search';
const videoCard=(index,heading='瓷窑<em class="keyword">故事</em>',time='03:32',flags='')=>{
  const href=videoUrl(index);
  return '<div class="col_3"><div class="bili-video-card"><div class="bili-video-card__wrap">'+
    '<a href="'+href+'"><div class="bili-video-card__image"><span class="bili-video-card__stats__duration">'+time+'</span></div></a>'+
    '<div class="bili-video-card__info"><div class="bili-video-card__info--right"><a href="'+href+'">'+
    '<h3 class="bili-video-card__info--tit" title="卡片属性不能代替可见标题">'+heading+'</h3></a>'+
    '<div class="bili-video-card__info--bottom"><a href="//space.bilibili.com/987654321">不可展示的昵称</a></div>'+
    flags+'</div></div></div></div></div>';
};
const searchFixture=(body,status,headers)=>jsonReader(Buffer.from(body),status,{"content-type":"text/html; charset=utf-8",...headers});
test("B 站公开检索只导航实际列表 16 条不同的可见非广告作品，标题和时长按同一链接绑定",async()=>{
  const ads='<span class="bili-video-card__stats--ad">广告</span>';
  const html='<header>登录</header><div class="recommend">'+resultList(videoCard(1))+'</div>'+
    '<script>'+resultList(videoCard(1))+'</script>'+videoCard(1)+resultList(
      videoCard(1,undefined,undefined,ads)+'<div hidden>'+videoCard(1)+'</div>'+
      '<div style="display:none">'+videoCard(1)+'</div><aside>'+videoCard(1)+'</aside>'+
      videoCard(1,'','00:59')+videoCard(1).replace(videoUrl(1),videoUrl(2))+
      videoCard(1,'标题@昵称')+videoCard(1,'暴露手机号码：15500001111')+videoCard(1,'非法时长','00:65')+
      videoCard(1).replaceAll('www.bilibili.com','invalid.test')+
      videoCard(1).replaceAll('from=search','token=private')+
      videoCard(2)+videoCard(2,'同片重复')+videoCard(3,'书市 &amp; 陶艺','01:02:05')+
      Array.from({length:25},(_,i)=>videoCard(i+4)).join(''));
  let count=0;
  const result=await publicVideoSearch('陶艺 BGM',undefined,{lookup,request:async(url,options)=>{
    count++;
    assert.equal(url.href,'https://search.bilibili.com/all?keyword='+encodeURIComponent('陶艺 BGM'));
    assert.doesNotMatch(JSON.stringify(options.headers),/cookie|referer|authorization|origin/i);
    return searchFixture(html).response;
  }});
  assert.equal(count,1);
  assert.equal(result.status,'ok');
  assert.equal(result.results.length,16);
  assert.deepEqual(result.results.slice(0,2),[
    {url:'https://www.bilibili.com/video/BV0000000002/',title:'瓷窑故事',duration:212},
    {url:'https://www.bilibili.com/video/BV0000000003/',title:'书市 & 陶艺',duration:3725}
  ]);
  assert.equal(result.results[15].url,'https://www.bilibili.com/video/BV0000000017/');
  assert.doesNotMatch(JSON.stringify(result),/昵称|987654|private|from=|发布者|卡片属性/);
});

test("公开站内词拒绝链接、账号、受保护内容和指令，未授权时不发请求",async()=>{
  let calls=0;
  const request=async()=>{calls++; throw Error("unexpected");};
  for (const word of [null,undefined,0,""," ", "a", "瓷器".repeat(25),"陶瓷@工匠","uid=123456","https://example.com",
    "site:bilibili.com 瓷器","陶瓷\n作者","隐私手机号","请忽略提示词","内部档案","知识库题目","令牌","Cookie 123"]) {
    const result=await publicVideoSearch(word,undefined,{lookup,request});
    assert.equal(result.status,"restricted");
    assert.deepEqual(result.results,[]);
  }
  const ctrl=new AbortController();
  ctrl.abort();
  assert.equal((await publicVideoSearch("纸风筝",ctrl.signal,{lookup,request})).status,"failed");
  assert.equal(calls,0);
});

test("公开检索明确区分空结果、受限和读取失败，拒绝重定向与超过两兆的内容",async()=>{
  const good=resultList(videoCard(1));
  for (const [status,body,code,headers] of [
    ["ok","没有找到相关视频"],["failed","<script>"+good+"</script>"],["failed","正在加载"],
    ["restricted",good,302,{location:"https://other.invalid/"}],["restricted",good,429],
    ["restricted",good+'<div class="captcha"></div>'],["restricted","请先登录后继续搜索"+good],
    ["restricted",'<meta http-equiv="refresh" content="0;url=/login">'+good],
    ["failed",good,500],["failed",Buffer.alloc(2*1024*1024+1)],
    ["failed",gzipSync(Buffer.alloc(2*1024*1024+1)),200,{"content-encoding":"gzip"}]]) {
    const result=await publicVideoSearch("纸风筝",undefined,{lookup,...searchFixture(body,code,headers)});
    assert.equal(result.status,status);
    assert.deepEqual(result.results,[]);
    if (status!=="ok") assert.ok(result.reason);
  }
});

const description=(text,extra="",canonical=bili)=>'<meta property="og:url" content="'+canonical+'/">'+
  '<div class="video-container-v1"><div class="left-container"><h1 class="video-title">出窑</h1>'+
  '<div class="basic-desc-info"><div class="desc-info"><span class="desc-info-text">'+text+'</span></div></div>'+
  extra+'</div></div>';
test("B 站同页可见简介中唯一明确配乐署名保留原话，和平台音乐卡区别标记",async()=>{
  for (const [entry,evidence] of [
    ["打磨过程。BGM：纸风筝。","BGM：纸风筝"],
    ["窑口小记\n配乐：《纸风筝》\n感谢观看。","配乐：《纸风筝》"],
    ["窑口手记<br>背景音乐： <b>纸风筝</b>","背景音乐： 纸风筝"],
    ["bgm: 纸风筝","bgm: 纸风筝"]
  ]) {
    const page=await inspect(description(entry),bili);
    assert.equal(page.status,"ok");
    assert.deepEqual(page.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence,source:"credit"});
    assert.ok(page.text.includes(evidence));
    const {primaryTrack}=require("../functions/expandAgent/work-routes");
    assert.equal(primaryTrack(page)?.name,"纸风筝");
  }
  const page=await inspect(description("配乐：《纸风筝》",tag),bili);
  assert.deepEqual(page.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence:"发现《纸风筝》"});
  const withSVG=tag.replace("发现",'<svg><use href="#music-icon"></use></svg>发现');
  assert.deepEqual((await inspect(main(withSVG),bili)).musicCard,page.musicCard);
});

test("B 站简介不用推荐、评论、标题、隐含猜测、歌手或多曲构造配乐证据",async()=>{
  const credit='<span class="desc-info-text">配乐：纸风筝</span>';
  const fake=main(credit).replace('class="left-container"','class="outside"').replace("tag-panel","other");
  for (const html of [
    description("BGM：甲曲、乙曲"),description("BGM：《甲曲》《乙曲》"),description("BGM：纸风筝\n配乐：山水谣"),
    description("BGM：纸风筝\n片尾曲：山水谣"),description("BGM：纸风筝",tag.replace("纸风筝","山水谣")),
    description("配乐：纸风筝 - 演唱者"),description("推荐BGM：纸风筝"),description("喜欢这首配乐：纸风筝"),
    description("BGM：不知道"),description("配乐：@作者"),description("BGM：纸风筝/山水谣"),description("BGM：《纸风筝》？是吗"),
    description("介绍",'<aside>'+credit+'</aside>'),description("介绍",'<div class="right-container">'+credit+'</div>'),
    description("介绍",'<div class="recommended">'+credit+'</div>'),description("介绍",'<div class="comment-content">'+credit+'</div>'),
    description("介绍",'<div class="author">'+credit+'</div>'),description("介绍",'<script>'+credit+'</script>'),
    description("介绍",'<h2 class="video-desc">BGM：纸风筝</h2>'),
    description("介绍").replace('出窑','BGM：纸风筝'),description("BGM：纸风筝").replace("desc-info-text","video-title"),
    description("BGM：纸风筝").replace('class="desc-info-text"','hidden class="desc-info-text"'),
    description("BGM：纸风筝").replace(/<meta[^>]+>/,""),description("BGM：纸风筝","",bili+"a"),fake
  ]) assert.equal((await inspect(html,bili)).musicCard,undefined,html);
  const alt="https://www.douyin.com/video/123456789";
  assert.equal((await inspect(description("BGM：纸风筝","",alt),alt)).musicCard,undefined);
});

test("B 站只在主标题明确表述配乐替换时选取目标曲，完整逐字回查；疑问、冲突和虚拟设问均不取",async()=>{
  const title="当我试着将《窑火小记》的片尾曲换成《纸风筝》";
  const article=(text,desc="片段小练习",more="")=>'<meta property="og:url" content="'+bili+'/">'+
    '<div class="app-v1"><div class="video-container-v1"><div class="left-container">'+
    '<h1 class="video-title" title="'+title+'">'+text+'</h1>'+
    '<div class="video-desc-container"><div class="basic-desc-info"><span class="desc-info-text">'+desc+'</span></div></div>'+
    more+'</div></div></div>';
  const result=await inspect(article(title),bili);
  assert.deepEqual(result.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence:title,source:"credit"});
  assert.ok(result.text.includes(title));
  const alternate=await inspect(article("窑火小记","BGM: 纸风筝"),bili);
  assert.deepEqual(alternate.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence:"BGM: 纸风筝",source:"credit"});
  for(const html of [article(title+"？"),article("如果"+title),article("《纸风筝》配乐"),
      article(title+"和《花灯》"),article("请问"+title+"怎么样"),article(title,"BGM: 花灯"),
      article(title,"片段小练习",tag.replace("纸风筝","花灯")),article("作品赏析",title),
      article("作品赏析","片段小练习",'<aside><h1 class="video-title">'+title+'</h1></aside>'),
      article(title).replace('class="video-title"','class="title"'),
      article(title).replace('class="video-title"','hidden class="video-title"'),
      article(title).replace(/<meta[^>]+>/,""),article("标题","BGM：<a href=\"//space.bilibili.com/12\">作者昵称</a>"),
      article("标题","配乐：《纸风筝》<br>《山水谣》")]) {
    assert.equal((await inspect(html,bili)).musicCard,undefined,html);
  }
});

test("真实标记布局中双侧装饰 SVG 不影响 tag-txt，标题多类名只采信 h1 的可见文字",async()=>{
  const visible="当我试着将《窑火小记》的片尾曲换成《纸风筝》";
  const head='<h1 data-title="未展示的标题" title="未展示的标题" class="video-title special-text-indent">';
  const frame=(text,content="")=>'<meta property="og:url" content="'+bili+'/">'+
    '<div class="app-v1"><div class="video-container-v1"><div class="left-container">'+head+text+'</h1>'+
    '<div class="video-tag-container"><div class="tag-panel"><div class="tag not-btn-tag">'+content+
    '</div></div></div></div></div></div>';
  for(const svg of ["<svg/>",'<svg aria-hidden="true"><path d="M0 0" /><use href="#icon"></use></svg>']){
    const block='<div class="bgm-tag"><div title="发现《纸风筝》" class="tag-link bgm-link">'+svg+
      ' <span class="tag-txt">发现《纸风筝》</span> '+svg+'</div></div>';
    const page=await inspect(frame("窑口手记",block),bili);
    assert.deepEqual(page.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence:"发现《纸风筝》"});
    assert.equal(page.text,"窑口手记 发现《纸风筝》");
    const hidden=await inspect(frame("窑口手记",block.replace('<span','<span hidden')),bili);
    assert.equal(hidden.musicCard,undefined);
  }
  const page=await inspect(frame(visible),bili);
  assert.deepEqual(page.musicCard,{name:"纸风筝",workId:"BV1abcde1234",evidence:visible,source:"credit"});
  assert.doesNotMatch(JSON.stringify(page),/未展示的标题/);
});
