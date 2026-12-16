"use strict";

// Keep the coordinates local to this assessment. A provider can identify an
// attached image by number, but cannot supply its bytes, hash or URL.
const chosen = Symbol("source picture");
const valid = bytes => typeof bytes==="string" && bytes.length<=700000 &&
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(bytes);

function attachPages(pages,images,enabled,multiple) {
  const slots=pages.map(()=>new Map());
  if (!enabled) return slots;
  for (const [i,page] of pages.entries()) {
    const bytes=page.image || page.screenshot;
    if (valid(bytes)) slots[i].set(images.push(bytes),page);
  }
  // Give every page its lead picture first. Only distribute spare slots
  // among pages that already have a captured, attributable body image.
  if (multiple) for (let j=0;j<2 && images.length<8;j++) {
    for (const [i,page] of pages.entries()) {
      if (images.length>=8) break;
      const pic=page.additionalImages?.[j];
      if (!slots[i].size || !page.image || !page.imageHash || !page.imageUrl ||
          !pic?.imageHash || !pic.imageUrl || !valid(pic.image) ||
          [...slots[i].values()].some(v=>v.imageHash===pic.imageHash || v.image===pic.image)) continue;
      slots[i].set(images.push(pic.image),pic);
    }
  }
  return slots;
}

function bindPageImage(item,slots) {
  const requested=item.sourceImageIndex;
  const number=requested===undefined && slots.size===1 ? slots.keys().next().value : requested;
  const picture=Number.isSafeInteger(number) ? slots.get(number) : null;
  delete item.sourceImageIndex;
  if (picture) {
    item[chosen]={image:picture.image,imageHash:picture.imageHash,imageUrl:picture.imageUrl};
    return true;
  }
  item[chosen]=null;
  item.imageMatch=false;
  delete item.imageComparison;
  if (item.imageText) item.imageText="";
  return false;
}

function selectPageImage(page,finding) {
  const {additionalImages,...base}=page;
  const selected=finding[chosen];
  if (!selected && (selected===null || additionalImages?.length)) {
    const {image,imageUrl,imageHash,screenshot,...text}=base;
    return text;
  }
  if (!selected) return base;
  const match=[page,...(additionalImages||[])].find(p=>p.image===selected.image &&
    p.imageHash===selected.imageHash && p.imageUrl===selected.imageUrl);
  if (!match) return selectPageImage(page,{[chosen]:null});
  return {...base,...selected};
}

module.exports={attachPages,bindPageImage,selectPageImage};
