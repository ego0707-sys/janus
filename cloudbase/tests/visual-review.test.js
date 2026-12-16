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
  const calls=[];
  const call=async(name,args)=>{
    assert.equal(name,"readPicture");
    assert.deepEqual(Object.keys(args),["image"]);
    calls.push(args.image);
    return options.reader ? options.reader(args.image) :
      {status:"ok",imageText:args.image===page.image?"照片原句":"漫画新句",change:args.image===page.image?"none":"redraw"};
  };
  const budget={remaining:3,...options.budget};
  await reviewPictures({pages:[page],decision:{findings:[item]},input:{images:[photo(0).image]},call,original:options.original,
    tools:{readPicture:call},deadlineMs:Date.now()+(options.ms||90000),budget});
  return {calls,item,picture:selectPageImage(page,item),budget};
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
  const {item,picture,calls}=await read(options);
  assert.equal(calls.length,3);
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
  const seen=[];
  await reviewPictures({pages:[page,response],original,decision,input:{images:[photo(0).image]},budget:{remaining:3},
    tools:{readPicture:true},deadlineMs:Date.now()+90000,call:async(name,{image})=>{
      seen.push(image);
      return {status:"ok",change:"layout",imageText:image===photo(3).image?original.words[0]:"读者把星星带回家"};
    }});
  assert.deepEqual(seen,[photo(3).image,photo(4).image]);
  assert.equal(decision.findings.length,2);
  assert.equal(decision.findings[1].relation,"unknown");
  assert.equal(selectPageImage(response,decision.findings[1]).imageHash,"h4");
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
  assert.equal(result.item.imageMatch,false);
  assert.equal(result.item.imageComparison,undefined);
});
