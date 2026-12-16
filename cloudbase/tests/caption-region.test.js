"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createRequire}=require("node:module");
const {readingView,framedRegion}=require("../functions/expandAgent/caption-region");
const jpeg=createRequire(require.resolve("../functions/expandAgent/package.json"))("jpeg-js");
const {createModelTools}=require("../functions/expandAgent/models");

function fixture({second=false,plain=false}={}) {
  const width=320,height=660,data=Buffer.alloc(width*height*4,255);
  function paint(x,y,w,h,tone) {
    for(let i=y;i<y+h;i++)for(let j=x;j<x+w;j++){
      const n=(i*width+j)*4;
      data[n]=tone; data[n+1]=tone; data[n+2]=tone;
    }
  }
  if(!plain){
    paint(0,0,width,245,8);
    paint(114,90,92,76,191);
    for(const y of [48,64,178,192])for(let n=0;n<12;n++)paint(120+n*7,y,4,8,212);
    paint(295,66,8,13,180);
    paint(16,310,284,60,55);
    if(second){paint(0,258,width,200,8);paint(114,281,92,115,192);}
  }
  const bytes=jpeg.encode({width,height,data},95).data;
  return {image:"data:image/jpeg;base64,"+bytes.toString("base64"),decoded:jpeg.decode(bytes)};
}

test("识字区域含完整上下行，保留原始附件，边框不明确或解码异常时用原图",()=>{
  const {image,decoded}=fixture();
  const region=framedRegion(decoded);
  assert.ok(region.x<114 && region.x+region.width>205);
  assert.ok(region.y<48 && region.y+region.height>200 && region.y+region.height<245);
  const bytes=Buffer.from(readingView(image).split(",")[1],"base64");
  const scaled=jpeg.decode(bytes);
  assert.equal(scaled.width,region.width*4);
  assert.equal(scaled.height,region.height*4);
  assert.ok(bytes.length<512*1024);
  for(const sample of [fixture({plain:true}).image,fixture({second:true}).image,
    "data:image/jpeg;base64,/9j/2Q==","data:image/png;base64,QUJD","https://example.test/1.jpg"]){
    assert.equal(readingView(sample),sample);
  }
  assert.equal(framedRegion({width:980,height:1300}),undefined);
  assert.equal(framedRegion({width:850,height:4500}),undefined);
});

test("新视图仅用于核读，不替换上传图、首次识别或搜索原件",async()=>{
  const {image}=fixture(), calls=[];
  const tools=createModelTools({model:"deepseek",env:{DEEPSEEK_API_KEY:"fixture-test"},fetch:async(url,opts)=>{
    const req=JSON.parse(opts.body);
    calls.push(req);
    const output=calls.length===1 ? {change:"caption",imageText:"花市开到月上柳梢",unsafe:false} :
      {top:[],middle:[{text:"花市开到月上柳梢",clear:true}],bottom:[],unsafe:false};
    return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(output)}]}]});
  }});
  await tools.readPicture({image});
  await tools.readPicture({image,verify:true});
  assert.equal(calls[0].input[0].content[1].image_url,image);
  assert.notEqual(calls[1].input[0].content[1].image_url,image);
  assert.equal(calls[1].input[0].content[1].image_url,readingView(image));
  assert.equal(calls[1].tools,undefined);
  assert.deepEqual(JSON.parse(calls[1].input[0].content[0].text),{});
});
