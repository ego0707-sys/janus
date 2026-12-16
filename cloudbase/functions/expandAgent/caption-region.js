"use strict";

const {imageSize}=require("./materials");

// A phone screenshot can contain a small letterboxed work above the replies.
// Only trim when both side margins are flat and the centre contains a
// distinct, well separated block. Never infer a region from model output.
function framedRegion({data,width:w,height:h}) {
  if (w<160 || w>960 || h<w || w*h>2000000) return;
  const edge=Math.floor(w/8), middle=Math.floor(w/2);
  const blocks=[];
  let block;
  for(let y=0;y<h;y++) {
    const row=y*w*4;
    const bg=data[row];
    if(bg>32 && bg<224) {block=null;continue;}
    const ink=x=>{
      const i=row+x*4;
      return Math.max(Math.abs(data[i]-bg),Math.abs(data[i+1]-bg),Math.abs(data[i+2]-bg))>38;
    };
    let leftNoise=0,rightNoise=0,activity=0;
    for(let x=0;x<edge;x++) {
      leftNoise+=Number(ink(x));
      rightNoise+=Number(ink(w-x-1));
    }
    if(Math.min(leftNoise,rightNoise)>edge/12 || Math.max(leftNoise,rightNoise)>edge*.54 ||
       (block && Math.abs(bg-block.bg)>28)) {block=null;continue;}
    for(let x=middle-edge;x<middle+edge;x++) activity+=Number(ink(x));
    if(!block){
      block={top:y,bottom:y,bg,first:-1,last:-1,active:0};
      blocks.push(block);
    }
    block.bottom=y;
    if (activity>=Math.max(3,edge/12)) {
      if(block.first<0)block.first=y;
      block.last=y;
      block.active++;
    }
  }
  const meaningful=blocks.filter(b=>b.active>=w*.12 && b.last-b.first>=w*.18 &&
    b.last-b.first<=w*1.6 && b.first<h*.6 && b.bottom-b.top>=h*.13);
  if(meaningful.length!==1)return;
  const {top,bottom,first,last,bg}=meaningful[0];
  const pad=Math.ceil(w*.035);
  const y=Math.max(top,first-pad), end=Math.min(bottom,last+pad);
  // A sparse UI icon in one corner should not determine the width.
  let left=w,right=0;
  for(let x=edge;x<w-edge;x++){
    let count=0;
    for(let i=y;i<=end;i++){
      const n=(w*i+x)*4;
      if(Math.max(Math.abs(data[n]-bg),Math.abs(data[n+1]-bg),Math.abs(data[n+2]-bg))>38)count++;
    }
    if(count>=Math.max(3,(end-y)*.025)){left=Math.min(left,x);right=x;}
  }
  if(left<=edge || right>=w-edge-1 || left>middle-w*.065 || right<middle+w*.065 ||
    Math.abs(left+right-w)>w*.15 || right-left>w*.65) return;
  const width=right-left+1+2*pad,height=end-y+1;
  if (width*height>w*h*.5 || Math.min(width,height)<64) return;
  return {x:left-pad,y,width,height};
}

// An additional reading may magnify existing pixels. Do not edit the
// evidence, search with the crop or use it as an identity/hash reference.
function readingView(image) {
  if(typeof image!=="string" || !image.startsWith("data:image/jpeg;base64,") || image.length>700000)return image;
  try {
    if(!imageSize(image))return image;
    const bytes=Buffer.from(image.split(",")[1],"base64");
    const {width:w,height:h}=require("image-size").imageSize(bytes);
    if(w<160 || w>960 || h<w || w*h>2000000)return image;
    const jpeg=require("jpeg-js");
    const decoded=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:2,maxMemoryUsageInMB:48,tolerantDecoding:false});
    if(decoded.width!==w || decoded.height!==h)return image;
    const area=framedRegion(decoded);
    if(!area)return image;
    const scale=Math.min(4,Math.floor(1160/Math.max(area.width,area.height)));
    if(scale<2)return image;
    const width=area.width*scale,height=area.height*scale;
    const data=Buffer.alloc(width*height*4);
    for(let y=0;y<height;y++){
      const row=(area.y+Math.floor(y/scale))*w+area.x;
      for(let x=0;x<width;x++){
        const i=(row+Math.floor(x/scale))*4,j=(y*width+x)*4;
        data[j]=decoded.data[i]; data[j+1]=decoded.data[i+1]; data[j+2]=decoded.data[i+2]; data[j+3]=255;
      }
    }
    const result=jpeg.encode({data,width,height},95).data;
    if(result.length<=512*1024)return "data:image/jpeg;base64,"+result.toString("base64");
  } catch { /* A nonessential rendering failure must not discard the original. */ }
  return image;
}

module.exports={readingView,framedRegion};
