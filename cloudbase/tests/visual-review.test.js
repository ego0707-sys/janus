"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {reviewPictures} = require("../functions/expandAgent/visual-review");
const {selectPageImage,bindPageImage} = require("../functions/expandAgent/visual-evidence");
const photo = n => ({image:"data:image/png;base64,QUJ"+n,imageHash:"h"+n,imageUrl:"https://post.example/"+n+".png"});
async function read(options={}) {
  const page={...photo(1),url:"https://post.example/a",additionalImages:[photo(2),photo(3)],...options.page};
  const item={url:page.url,relation:"repost",surface:"article",imageText:"混合配文",sourceImageIndex:1,
    imageComparison:{relation:"same"},imageMatch:true,...options.finding};
  bindPageImage(item,new Map([[1,page]]));
  const calls=[],checks=[];
  const call=async(name,args)=>{
    assert.equal(name,"readPicture");
    if (args.verify) {
      assert.deepEqual(Object.keys(args),["image","verify"]);
      checks.push(args.image);
      if (options.verify) return options.verify(args.image);
    } else {
      assert.deepEqual(Object.keys(args),["image"]);
      calls.push(args.image);
    }
    return options.reader ? options.reader(args.image) :
      {status:"ok",imageText:args.image===page.image?"照片原句":"漫画新句",change:args.image===page.image?"none":"redraw"};
  };
  const budget={remaining:3,verifyRemaining:1,...options.budget};
  await reviewPictures({pages:[page],decision:{findings:[item]},input:{images:[photo(0).image]},call,original:options.original,
    tools:{readPicture:call},deadlineMs:Date.now()+(options.ms||90000),budget,reserve:options.reserve});
  return {calls,checks,item,picture:selectPageImage(page,item),budget};
}
test("独立识别不混入邻图，已绑定的主图不会因附图是插画而被替换",async()=>{
  const {item,picture,calls,budget}=await read();
  assert.equal(picture.imageHash,"h1");
  assert.equal(item.imageText,"照片原句");
  assert.deepEqual(item.extraPictures.map(p=>[p.imageHash,p.imageText]),[["h2","漫画新句"],["h3","漫画新句"]]);
  assert.equal(calls.length,3);
  assert.equal(budget.remaining,0);
});
test("只有原话和事件场景均在正文中才补查被首图遮住的候选，新配字只待核",async()=>{
  const original={scene:"湖心书亭夜读",words:["举起手灯齐声朗读"]};
  const options={original,page:{text:"湖心书亭邀请读者们「举起手灯，齐声朗读」。"},
    finding:{surface:"article",matchKind:"topic_only",relation:"unrelated",evidence:"正文",catalogIds:["RAD-101"]},
    reader:image=>({status:"ok",change:image===photo(3).image?"layout":"caption",
      imageText:image===photo(3).image?"一起点亮夜晚的城市":"举起手灯，齐声朗读"})};
  const {item,picture,calls,checks}=await read(options);
  assert.equal(calls.length,3);
  assert.deepEqual(checks,[photo(3).image]);
  assert.equal(item.reviewStatus,"agreement");
  assert.equal(picture.imageHash,"h3");
  assert.equal(item.imageText,"一起点亮夜晚的城市");
  assert.equal(item.relation,"unknown");
  assert.equal(item.isOriginal,false);
  assert.equal(item.imageComparison,undefined);
  assert.deepEqual(item.catalogIds,[]);
  assert.equal(item.evidence,"");
  for(const text of ["同学们举起手灯齐声朗读","湖心书亭举办夜读活动"]){
    assert.equal((await read({...options,page:{text}})).calls.length,0);
  }
  const same=await read({...options,reader:()=>({status:"ok",change:"caption",imageText:original.words[0]})});
  assert.equal(same.item.relation,"unrelated");
  assert.equal(same.item.captionCandidate,undefined);
});
test("逐图受限或失败时丢弃该图，换图后不沿用比对结论",async()=>{
  const {item,picture}=await read({reader:image=>image===photo(1).image?{status:"restricted",unsafe:true}:
    image===photo(2).image?{status:"failed"}:{status:"ok",imageText:"画面上的字",change:"layout"}});
  assert.equal(picture.imageHash,"h3");
  assert.equal(item.imageText,"画面上的字");
  assert.equal(item.imageMatch,false);
  assert.equal(item.imageComparison,undefined);
  assert.deepEqual(item.extraPictures,[]);
  const failed=await read({reader:()=>({status:"failed"})});
  assert.equal(failed.picture.image,undefined);
  assert.equal(failed.item.imageText,"");
  assert.equal(failed.item.imageMatch,false);
});
test("余量不足、无附图、无关或受限页面不启动单图复核",async()=>{
  for(const options of [{ms:1000},{budget:{remaining:1}},{page:{additionalImages:[]}},
    {page:{privacy:true}},{finding:{surface:"chat"}},{finding:{relation:"unrelated"}},{finding:{matchKind:"topic_only"}}]){
    assert.equal((await read(options)).calls.length,0);
  }
});

test("多图原页被整批评估遗漏，仍按场景和正文补查，优先保留回应页",async()=>{
  const text="湖心书亭举办夜读，读者举起手灯齐声朗读";
  const original={scene:"湖心书亭夜读",words:["举起手灯齐声朗读"]};
  const page={...photo(1),title:"湖心书亭夜读",url:"https://post.example/a",text,additionalImages:[photo(2)]};
  const response={...page,...photo(3),url:"https://post.example/b",title:"书亭夜读的评论区",additionalImages:[photo(4)]};
  const decision={findings:[{url:page.url,relation:"repost",surface:"article"}]};
  const seen=[],checks=[];
  await reviewPictures({pages:[page,response],original,decision,input:{images:[photo(0).image]},budget:{remaining:3,verifyRemaining:1},
    tools:{readPicture:true},deadlineMs:Date.now()+90000,call:async(name,{image,verify})=>{
      (verify?checks:seen).push(image);
      return {status:"ok",change:"layout",imageText:image===photo(3).image?original.words[0]:"读者把星星带回家"};
    }});
  assert.deepEqual(seen,[photo(3).image,photo(4).image]);
  assert.deepEqual(checks,[photo(4).image]);
  assert.equal(decision.findings.length,2);
  assert.equal(decision.findings[1].relation,"unknown");
  assert.equal(selectPageImage(response,decision.findings[1]).imageHash,"h4");
});

test("标题只写原话与评论提示时，正文同时确认该句及场景才可提早核读附图",async()=>{
  const original={scene:"山谷换书节",words:["把闲书带去旅行","让晚风翻开一页"]};
  const title="评论区热议“把闲书带去旅行”";
  const run=(text,heading=title)=>read({original,reserve:true,page:{title:heading,text},finding:{
    imageText:original.words[0],relation:"unrelated",matchKind:"topic_only"
  },reader:image=>({status:"ok",change:"layout",imageText:image===photo(2).image?
    "把一条小河夹进书里\n让一片落叶成为书签":original.words[0]})});
  const body=original.scene+"，活动现场写着"+original.words[0];
  const result=await run(body);
  assert.deepEqual(result.checks,[photo(2).image]);
  assert.equal(result.item.reviewStatus,"agreement");
  assert.equal(result.item.captionCandidate,true);
  assert.equal(result.item.isOriginal,false);
  for (const text of [original.words[0],original.scene,original.scene+original.words[1]])
    assert.deepEqual((await run(text)).calls,[]);
  assert.deepEqual((await run(body,"重读“把闲书带去旅行”")).calls,[]);
});

test("多图核查额度用尽或只剩一图时绝不把整组文字绑定到主图",async()=>{
  for (const remaining of [0,1]) {
    const {item,picture,calls}=await read({budget:{remaining}});
    assert.equal(item.imageText,"");
    assert.equal(picture.imageHash,"h1");
    assert.equal(calls.length,0);
  }
  assert.equal((await read({ms:500})).item.imageText,"");
});

test("只能用独立识别确认的文字选回正确图片，整组判断错位时清除旧判断",async()=>{
  const result=await read({finding:{imageText:"读者把星星带回家"},
    reader:image=>({status:"ok",change:"layout",imageText:image===photo(2).image?"读者把星星带回家\n一起夜读":"现场照片"})});
  assert.equal(result.picture.imageHash,"h2");
  assert.equal(result.item.imageText,"读者把星星带回家\n一起夜读");
  assert.deepEqual(result.checks,[photo(2).image]);
  assert.equal(result.item.reviewStatus,"agreement");
  assert.equal(result.item.imageMatch,false);
  assert.equal(result.item.imageComparison,undefined);
});

test("单图只消耗独立核读额度，逐字保留相同行，不以形似字或不同分行替换原文", async()=>{
  const imageText="在河边看书\n等一盏灯亮起\n月光照着小船";
  for (const [confirmed,status,expected] of [
    [imageText,"agreement",imageText],
    [imageText.replace("灯","行"),"partial","在河边看书\n月光照着小船"],
    ["在河边看\n书等一盏灯亮起\n月光照着小船","partial","月光照着小船"],
    [imageText.replaceAll("\n",""),"conflict",""],
    ["在河边看书本\n等待灯光\n月光照见小船","conflict",""]
  ]) {
    const result=await read({page:{additionalImages:[]},finding:{imageText},
      verify:()=>({status:"ok",imageText:confirmed})});
    assert.deepEqual(result.calls,[]);
    assert.deepEqual(result.checks,[photo(1).image]);
    assert.equal(result.budget.remaining,3);
    assert.equal(result.budget.verifyRemaining,0);
    assert.equal(result.item.reviewStatus,status);
    assert.equal(result.item.imageText,expected);
  }
});

test("单图额度不足、复核失败或超时不回填初读结果，受保护内容不保留图片", async t=>{
  const imageText="小镇迎来清晨\n湖畔列车出发";
  let time=Date.now();
  t.mock.method(Date,"now",()=>time);
  for (const opts of [
    {budget:{verifyRemaining:0}},{ms:14999},
    {verify:()=>({status:"failed"})},{verify:()=>{throw new Error("测试失败");}},
    {verify:()=>({status:"ok",imageText:""})},
    {verify:()=>{time+=12000;return {status:"ok",imageText};}},
    {verify:()=>({status:"restricted",unsafe:true}),sensitive:true}
  ]) {
    const result=await read({page:{additionalImages:[]},finding:{imageText},...opts});
    assert.equal(result.checks.length,opts.verify?1:0);
    assert.equal(result.item.reviewStatus,"unverified");
    assert.equal(result.item.imageText,"");
    if (opts.sensitive) assert.equal(result.picture.image,undefined);
  }
});

test("分区读到额外模糊行时仅作部分一致，受限制的单图不发送任何核读请求",async()=>{
  const imageText="晨光初现\n早班车来了";
  const partial=await read({page:{additionalImages:[]},finding:{imageText},
    verify:()=>({status:"ok",imageText,incomplete:true})});
  assert.equal(partial.item.reviewStatus,"partial");
  assert.equal(partial.item.imageText,imageText);
  for (const opts of [{page:{privacy:true,additionalImages:[]},finding:{imageText}},
    {page:{additionalImages:[]},finding:{imageText:"挂人名单"}}]) {
    const result=await read(opts);
    assert.deepEqual(result.checks,[]);
    assert.equal(result.item.imageText,"");
    assert.equal(result.picture.image,undefined);
  }
});

test("首轮误把附图文字放在主图时，换回附图只能使用该图自己的两次核读",async()=>{
  const old="一列湖边小火车\n水面映着星星";
  const result=await read({finding:{imageText:old},
    reader:image=>({status:"ok",change:"layout",imageText:image===photo(2).image?old:"无关短句"}),
    verify:image=>({status:"ok",imageText:image===photo(2).image?"一列湖边小火车\n水面迎着星星":old})});
  assert.equal(result.picture.imageHash,"h2");
  assert.deepEqual(result.checks,[photo(2).image]);
  assert.equal(result.item.imageText,"一列湖边小火车");
  assert.equal(result.item.reviewStatus,"partial");
  assert.deepEqual(result.item.extraPictures.map(p=>[p.imageHash,p.imageText,p.reviewStatus]),
    [["h1","无关短句",undefined],["h3","无关短句",undefined]]);
  assert.doesNotMatch(JSON.stringify(result.item),/水面|星星/);
});

test("多图优先复核主图文字，邻图无剩余额度时只保留图片，绝不借用整组配文",async()=>{
  const text="街角的灯亮了\n人们踏上归途";
  const result=await read({finding:{imageText:"整批误读出来的一句话"},
    reader:image=>({status:"ok",change:"layout",imageText:image===photo(1).image?text:"隔壁的另一行\n另一幅图"}),
    verify:()=>({status:"ok",imageText:"街角的灯亮了\n人们踏上征途"})});
  assert.deepEqual(result.checks,[photo(1).image]);
  assert.equal(result.item.reviewStatus,"partial");
  assert.equal(result.item.imageText,"街角的灯亮了");
  assert.deepEqual(result.item.extraPictures.map(p=>[p.imageHash,p.reviewStatus,p.imageText]),
    [["h2","unverified",""],["h3","unverified",""]]);
  assert.doesNotMatch(JSON.stringify(result.item),/整批误读|另一幅|归途|征途/);
});

test("正文被排除后有新配字的附图必须核对成功，冲突时不可提升为待核候选",async()=>{
  const original={scene:"湖心书亭夜读",words:["举起手灯齐声朗读"]};
  const result=await read({original,page:{text:"湖心书亭的读者举起手灯齐声朗读"},
    finding:{relation:"unrelated",matchKind:"topic_only",surface:"article"},
    reader:image=>({status:"ok",change:"caption",imageText:image===photo(2).image?"一条新的语句\n没有来自正文":original.words[0]}),
    verify:()=>({status:"ok",imageText:"首轮与复核不一致"})});
  assert.deepEqual(result.checks,[photo(2).image]);
  assert.equal(result.item.reviewStatus,"conflict");
  assert.equal(result.item.captionCandidate,undefined);
  assert.equal(result.item.relation,"unrelated");
  assert.equal(result.item.imageText,"");
  assert.equal(result.picture.image,undefined);
});
