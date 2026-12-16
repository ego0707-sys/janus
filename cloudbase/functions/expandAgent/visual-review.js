"use strict";
const {bindPageImage,selectPageImage}=require("./visual-evidence");
const {imageQuote}=require("./discovery");
const {protectedMaterial}=require("./inspect");
const {publicationSurface}=require("./adaptive");

const normalize=s=>String(s||"").normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
function sceneIn(text,original) {
  const scene=normalize(original?.scene), value=normalize(text);
  if(scene.length<4) return false;
  for(let i=0;i+3<=scene.length;i++) if(value.includes(scene.slice(i,i+3)))return true;
  return false;
}

function responseTitle(page,original) {
  return /评论区|热评|神评|网友回应|留言区|网友回复|配字|重新配文|改图|二创/.test(page.title) &&
    sceneIn(page.title,original);
}

// A joint visual assessment can reject the lead photo before reading
// neighbouring illustrations. Require both a scene fragment and a
// verbatim seed quote in the actual article before spending extra calls.
function articleMatch(page,f,original) {
  if (!sceneIn(page.text,original) || publicationSurface(page,f)!=="article") return;
  const body=normalize(page.text);
  const words=original.words.filter(imageQuote).map(normalize).filter(w=>w.length>=6);
  if (words.some(w=>body.includes(w))) return words;
}

// Inspect pictures independently so the wording in one picture cannot be
// silently assigned to an adjacent photograph. No web tool or page body is
// available to this second reader.
async function reviewPictures({pages,decision,input,call,tools,deadlineMs,budget,original,reserve=false}) {
  const candidates=pages.filter(page=>page.image && page.additionalImages?.length).map(page=>{
    const found=decision.findings.find(item=>item?.url===page.url);
    const f=found || {url:page.url,surface:"article",relation:"unrelated"};
    const words=articleMatch(page,f,original);
    // A group reading can guide our choice of page, but cannot supply
    // a caption. This also applies when the budget is already exhausted.
    const hint=imageQuote(f.imageText)?normalize(f.imageText):"";
    f.imageText="";
    const changed=hint.length>=6 && !original?.words.some(s=>hint.includes(normalize(s)));
    const response=responseTitle(page,original);
    const priority=(words?2:0)+(response?3:0)+(changed?1:0);
    return {page,found,f,words,priority,changed,response,hint};
  }).sort((a,b)=>b.priority-a.priority);
  if (!tools.readPicture || !input.images?.length || budget.remaining<=0 ||
      deadlineMs-Date.now()<40000) return;
  for(const {page,found,f,words,changed,response,hint} of candidates) {
    if(budget.remaining<2)break;
    if (["tool","profile","chat"].includes(publicationSurface(page,f)) || page.privacy || protectedMaterial(page)) continue;
    if (reserve && original && !response && !changed && f.surface==="article" &&
        original.words.some(word=>normalize(page.title).includes(normalize(word)))) continue;
    const rejected=f.relation==="unrelated" || ["topic_only","unrelated"].includes(f.matchKind);
    if (rejected && !words) continue;
    const entries=[page,...page.additionalImages].slice(0,Math.min(3,budget.remaining))
      .filter(p=>p.image && p.imageHash && p.imageUrl);
    if(entries.length<2)continue;
    budget.remaining-=entries.length;
    const inspected=await Promise.all(entries.map(p=>call("readPicture",{image:p.image})));
    const before=selectPageImage(page,f);
    const previous=before.imageHash;
    const valid=[];
    for (let i=0;i<entries.length;i++) {
      const pic=entries[i], result=inspected[i];
      if(!result || result.status!=="ok" || result.unsafe || protectedMaterial(result.imageText))continue;
      const imageText=imageQuote(result.imageText)?result.imageText.trim():"";
      valid.push({image:pic.image,imageHash:pic.imageHash,imageUrl:pic.imageUrl,
        imageText,change:result.change});
    }
    // Keep an attributed, independently checked choice. A drawing by
    // itself cannot override a match identified in the joint assessment.
    const rank=p=>changed && normalize(p.imageText).includes(hint)?12:
      p.imageHash===previous?10:(p.change==="redraw"?6:
        ["caption","layout"].includes(p.change)?3:0)+(p.imageText?2:0);
    valid.sort((a,b)=>rank(b)-rank(a));
    if(!valid.length) {
      bindPageImage(f,new Map());
      return;
    }
    // This is a lead to inspect, never a new work or a source for
    // automatically generated queries. Keep rejected articles rejected
    // unless a separate picture actually bears different wording.
    const alternate=words && valid.filter(pic=>{
      const text=normalize(pic.imageText);
      return text.length>=6 && !words.some(w=>text.includes(w)||w.includes(text)) &&
        ["redraw","caption","layout"].includes(pic.change);
    }).sort((a,b)=>normalize(b.imageText).length-normalize(a.imageText).length)[0];
    if (rejected && !alternate) return;
    const main=alternate || valid[0];
    if (alternate) {
      Object.assign(f,{relation:"unknown",matchKind:"unknown",surface:"article",
        reason:"正文同时出现原话和事件场景，另有不同配字的正文图，需核对原帖。",
        imageMatch:false,isOriginal:false,evidence:"",commentEvidence:"",eventKey:"",catalogIds:[],originalUrl:""});
      delete f.imageComparison;
      f.captionCandidate=true;
      if (!found) decision.findings.push(f);
    }
    if(main.imageHash!==previous){
      f.imageMatch=false;
      delete f.imageComparison;
    }
    f.sourceImageIndex=1;
    bindPageImage(f,new Map([[1,main]]));
    f.imageText=main.imageText;
    f.extraPictures=valid.filter(pic=>pic!==main);
  }
}

module.exports={reviewPictures,responseTitle};
