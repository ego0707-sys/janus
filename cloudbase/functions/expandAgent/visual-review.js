"use strict";
const {bindPageImage,selectPageImage}=require("./visual-evidence");
const {imageQuote}=require("./discovery");
const {protectedMaterial}=require("./inspect");
const {publicationSurface}=require("./adaptive");
const {expressionScore}=require("./expression-leads");
const {mundane}=require("./precision");
const VERIFY_TIMEOUT_MS=12000;
// This proof is never part of a provider response or persisted history.
const verifiedReading=Symbol("independent picture reading");
function confirmedReading(f,picture) {
  const proof=f[verifiedReading];
  return !!proof && proof.hash===picture.imageHash && proof.url===picture.imageUrl &&
    proof.text===f.imageText && proof.status===f.reviewStatus;
}

const normalize=s=>String(s||"").normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase();
function sceneIn(text,original) {
  const scene=normalize(original?.scene), value=normalize(text);
  if(scene.length<4) return false;
  for(let i=0;i+3<=scene.length;i++) if(value.includes(scene.slice(i,i+3)))return true;
  return false;
}

function responseTitle(page,original,bodyQuotes) {
  return /评论区|热评|神评|网友回应|留言区|网友回复|配字|重新配文|改图|二创/.test(page.title) &&
    (sceneIn(page.title,original) || !!bodyQuotes?.some(word=>
      normalize(page.title).includes(word) && normalize(page.text).includes(word)));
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

const lines=text=>text.split(/\r\n?|\n/).map(line=>line.trim().normalize("NFC")).filter(Boolean);
const dense=text=>lines(text).length>1 || normalize(text).length>=12;
const unverified=()=>({imageText:"",reviewStatus:"unverified"});

// Keep only complete, identically read lines in the same order. Never use a
// similar-looking character, a substring or a seed quote to repair a line.
function agreement(text,second) {
  const first=lines(text), next=lines(second.imageText);
  if (!next.length || first.length>16 || next.length>16) return unverified();
  if (!second.incomplete && first.length===next.length && first.every((line,i)=>line===next[i]))
    return {imageText:next.join("\n"),reviewStatus:"agreement"};
  const common=[];
  let start=0;
  for (const row of first) {
    const index=next.indexOf(row,start);
    if (index<0 || normalize(row).length<3) continue;
    common.push(row);
    start=index+1;
  }
  const imageText=common.join("\n");
  return {imageText,reviewStatus:imageText?"partial":"conflict"};
}

async function verifyText(pic,text,{tools,budget,deadlineMs,call}) {
  const expires=Date.now()+VERIFY_TIMEOUT_MS;
  if (!tools.readPicture || !Number.isSafeInteger(budget.verifyRemaining) ||
      budget.verifyRemaining<=0 || deadlineMs<expires+3000) return unverified();
  budget.verifyRemaining--;
  let second;
  try { second=await call("readPicture",{image:pic.image,verify:true}); }
  catch { return unverified(); }
  if (second?.unsafe || second?.status==="restricted" || protectedMaterial(second?.imageText)) return null;
  if (Date.now()>=expires || second?.status!=="ok" || !imageQuote(second.imageText)) return unverified();
  const result=agreement(text,second);
  if (result.imageText) result[verifiedReading]={hash:pic.imageHash,url:pic.imageUrl,
    text:result.imageText,status:result.reviewStatus};
  return result;
}

// Inspect pictures independently so the wording in one picture cannot be
// silently assigned to an adjacent photograph. No web tool or page body is
// available to this second reader.
async function reviewPictures({pages,decision,input,call,tools,deadlineMs,budget,original,reserve=false}) {
  const candidates=pages.filter(page=>page.image && page.imageUrl && page.imageHash).map(page=>{
    const found=decision.findings.find(item=>item?.url===page.url);
    const f=found || {url:page.url,surface:"article",relation:"unrelated"};
    if (["tool","profile","chat"].includes(publicationSurface(page,f)) || page.privacy ||
        protectedMaterial(page,f.imageText)) {
      f.imageText="";
      bindPageImage(f,new Map());
      return;
    }
    const words=articleMatch(page,f,original);
    // A group reading can guide our choice of page, but cannot supply
    // a caption. This also applies when the budget is already exhausted.
    if (!imageQuote(f.imageText)) f.imageText="";
    const text=f.imageText.trim();
    const hint=normalize(text);
    const multi=!!page.additionalImages?.length;
    const check=dense(text) || (hint.length>=6 && (f.relation==="variant" || f.imageComparison?.relation==="variant"));
    if (!multi && !check) return;
    f.imageText="";
    if (check || hint) f.reviewStatus="unverified";
    const changed=hint.length>=6 && !original?.words.some(s=>hint.includes(normalize(s)));
    // A reaction headline may name just the quote. Require its literal
    // occurrence and a scene match in the article before using a review slot.
    const response=responseTitle(page,original,words);
    const distinct=changed && expressionScore(text)>0;
    const priority=(words?2:0)+(response?3:0)+(changed?1:0)+(check?1:0)+
      (distinct?2:0)+(distinct && lines(text).length>=2?3:0);
    return {page,found,f,words,priority,changed,response,hint,multi,text};
  }).filter(Boolean).sort((a,b)=>b.priority-a.priority);
  for(const {page,found,f,words,changed,response,hint,multi,text} of candidates) {
    if (reserve && original && !response && !changed && f.surface==="article" &&
        original.words.some(word=>normalize(page.title).includes(normalize(word)))) continue;
    const rejected=f.relation==="unrelated" || ["topic_only","unrelated"].includes(f.matchKind);
    if (rejected && !words) continue;
    const before=selectPageImage(page,f);
    if (!multi) {
      if (rejected || !before.image || before.imageHash!==page.imageHash) continue;
      if (reserve && (mundane(text) || original && !changed)) continue;
      const verified=await verifyText(before,text,{tools,budget,deadlineMs,call});
      if (verified) Object.assign(f,verified);
      else bindPageImage(f,new Map());
      continue;
    }
    if (!tools.readPicture || !input.images?.length || budget.remaining<2 || deadlineMs-Date.now()<40000) continue;
    const entries=[page,...page.additionalImages].slice(0,Math.min(3,budget.remaining))
      .filter(p=>p.image && p.imageHash && p.imageUrl && !protectedMaterial(p.imageUrl));
    if(entries.length<2)continue;
    budget.remaining-=entries.length;
    const inspected=await Promise.all(entries.map(p=>call("readPicture",{image:p.image})));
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
      continue;
    }
    // A changed caption is a lead, never a new work. Only a complete
    // independently matching line may drive a same-run precision query.
    // Partial agreement never qualifies for reuse on a later turn.
    const chooseAlternate=(verified=false)=>words && valid.filter(pic=>{
      if (verified && !["agreement","partial"].includes(pic.reviewStatus)) return false;
      const text=normalize(pic.imageText);
      return text.length>=6 && !words.some(w=>text.includes(w)||w.includes(text)) &&
        ["redraw","caption","layout"].includes(pic.change);
    }).sort((a,b)=>expressionScore(b.imageText)-expressionScore(a.imageText) ||
      normalize(b.imageText).length-normalize(a.imageText).length)[0];
    // Spend the one independent reading on the strongest candidate first.
    // Re-evaluate the choice using only the text that survived verification.
    const proposed=chooseAlternate();
    const strong=valid.filter(pic=>!input.images.includes(pic.image) && expressionScore(pic.imageText)>0)
      .sort((a,b)=>expressionScore(b.imageText)-expressionScore(a.imageText))[0];
    const target=proposed || strong || valid[0];
    for (const pic of [target,...valid.filter(p=>p!==target)]) {
      const newCaption=pic===target && changed && normalize(pic.imageText).length>=6;
      if (pic!==proposed && !dense(pic.imageText) && !newCaption) continue;
      const verified=await verifyText(pic,pic.imageText,{tools,budget,deadlineMs,call});
      if (verified) Object.assign(pic,verified);
      else valid.splice(valid.indexOf(pic),1);
    }
    const alternate=chooseAlternate(true);
    if (!valid.length || rejected && !alternate) {
      if (target.reviewStatus) f.reviewStatus=target.reviewStatus;
      bindPageImage(f,new Map());
      continue;
    }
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
    if(main[verifiedReading]) f[verifiedReading]=main[verifiedReading];
    if (main.reviewStatus) f.reviewStatus=main.reviewStatus;
    else delete f.reviewStatus;
    f.extraPictures=valid.filter(pic=>pic!==main);
  }
}

module.exports={reviewPictures,responseTitle,confirmedReading,VERIFY_TIMEOUT_MS};
