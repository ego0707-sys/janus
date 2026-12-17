"use strict";

const {candidate,expressionScore,usableExcerpt}=require("./precision");
const {verifiedFile}=require("./expression-leads");

const list=a=>Array.isArray(a)?a.filter(Boolean):[];
const key=s=>typeof s==="string"?s.normalize("NFKC").replace(/[\s\p{P}]/gu,"").toLowerCase():"";
const pictureClue=/配字|重新配文|改图|改绘|重绘|漫画|插画|二创|图集|组图|表情包|海报|配图|图文|字幕|梗图/;

// Titles are a scheduling hint only. Spend one existing slot on a likely
// illustration instead of waiting until the last batch of similar accounts.
function preferPicture(queue,original,eligible) {
  let index=-1, best=0;
  for (const [i,c] of queue.entries()) {
    if (!c.related || !eligible(c)) continue;
    const hint=pictureClue.test(c.title), repeats=original?.words.some(s=>key(c.title).includes(key(s)));
    const score=(hint?4:0)+(c.imageUrl?2:0)+(c.target==="visual"?1:0)-(repeats?1:0);
    if (score>best) {best=score;index=i;}
  }
  if (index>1) queue.splice(1,0,queue.splice(index,1)[0]);
}

// Several articles can quote the same line in the headline but carry
// different illustrations. Reuse the original search results, not just
// the subset that survived first-pass platform prioritisation.
function followupPictures(groups,original,skipComments,eligible,identity) {
  const words=list(original?.words).map(key).filter(w=>w.length>=5);
  const scene=key(original?.scene);
  const fresh=new Map();
  for (const c of groups.flat()) {
    if (!c.title || !eligible(c)) continue;
    const title=key(c.title);
    const quote=words.some(w=>title.includes(w));
    const event=scene.length>=4 && title.includes(scene);
    const response=!skipComments && /评论区?|热评|神评|留言|回复|回应|网友.{0,6}(?:说|问|热议|调侃)|跟帖|刷屏/.test(title);
    const visual=pictureClue.test(title);
    if (!(quote || event) || !(response || visual)) continue;
    const score=(quote?5:0)+(response?3:0)+(visual?3:0)+(event?1:0);
    const id=identity(c.url);
    if (!fresh.has(id) || fresh.get(id).score<score) fresh.set(id,{c,score});
  }
  return [...fresh.values()].sort((a,b)=>b.score-a.score).slice(0,2).map(row=>row.c);
}

// Extractive ranking is deliberately separate from classification. A clear
// quote can be useful before the publication or its author is established.
function createHighlights({input,history,known,scope}) {
  const prior=[input.text,input.continuation?.seedText,input.continuation?.sourceEvidence,
    ...list(input.browserEvidence).flatMap(p=>[p.text,p.coverText,...list(p.comments).map(c=>c.text),...list(p.visuals).map(c=>c.text)]),
    ...history.flatMap(r=>[r.text,...list(r.sources).flatMap(s=>[s.evidence,s.imageText,s.highlight,
      ...list(s.extraPictures).map(p=>p.imageText)]),...list(r.highlights).map(h=>h.text)])]
    .map(key).filter(Boolean);
  const oldImages=new Set(history.flatMap(r=>list(r.sources).flatMap(s=>[s,...list(s.extraPictures)]))
    .map(p=>p.imageHash).filter(Boolean));
  const knownText=text=>!!text && (known(text) || prior.some(t=>t.includes(text)));
  const entries=[];
  const imageScores=new Map();
  function add(source,{p,f,comment,evidence,report,attributed,context,images}) {
    if (source.kind==="duplicate" || source.kind==="topic" ||
        (report && (!scope.reposts || !scope.reports)) || !source.reason) return;
    function offer(kind,text,pic) {
      if (!text || !usableExcerpt(text) || knownText(key(text))) return;
      const specific=expressionScore(text);
      if (!specific && !(kind==="comment" && candidate(text))) return;
      const image=kind==="image";
      const score=(specific || 1)+(image?20:kind==="comment"?12:0)+
        (image && text.includes("\n")?10:0)+(pic?.reviewStatus==="agreement"?4:0)+
        (f.relation==="variant"?4:0)+(source.verified?3:0);
      if (pic) imageScores.set(pic.imageHash,score);
      entries.push({source,kind,text,score,hash:pic?.imageHash});
    }
    if (!report && comment && p.comments?.includes(comment) && (context || f.eventKey && evidence))
      offer("comment",comment);
    if (source.kind==="seed") return;
    if (evidence && p.text?.includes(evidence) && (context || f.eventKey)) {
      for (const phrase of attributed || []) if (evidence.includes(phrase)) offer("body",phrase);
      if (!report && ["variant","same_method"].includes(f.relation) && f.isOriginal && !comment)
        offer("body",evidence);
    }
    if (!context) return;
    for (const pic of images) {
      if (oldImages.has(pic.imageHash) || !verifiedFile(pic) ||
          list(input.images).includes(pic.image) || !["partial","agreement"].includes(pic.reviewStatus)) continue;
      offer("image",pic.imageText,pic);
    }
  }
  function finish(sources) {
    const highlights=[],used=new Set();
    for (const {source,kind,text,hash} of entries.sort((a,b)=>b.score-a.score)) {
      const sourceIndex=sources.indexOf(source);
      if (sourceIndex<0 || used.has(sourceIndex)) continue;
      const duplicate=highlights.some(h=>{
        const s=sources[h.sourceIndex], k=key(h.text);
        return k.includes(key(text)) || key(text).includes(k) ||
          !!(source.contentHash && s.contentHash===source.contentHash) ||
          (source.originUrl || source.url)===(s.originUrl || s.url);
      });
      if (duplicate) continue;
      const h={sourceIndex,text,kind};
      if (kind==="image") {
        const index=[source,...list(source.extraPictures)].findIndex((p,i)=>
          (i?p.image:p.evidenceImage) && p.imageHash===hash && p.imageText===text);
        if (index<0) continue;
        source.highlightPictureIndex=h.pictureIndex=index;
      }
      source.highlightKind=kind;
      source.highlight=text;
      highlights.push(h);
      used.add(sourceIndex);
      if (highlights.length===5) break;
    }
    return highlights;
  }
  return {knownText,add,finish,imageScores};
}

function summary(highlights,sources,plain) {
  const first=highlights[0],source=sources[first.sourceIndex];
  const pic=first.pictureIndex?source.extraPictures[first.pictureIndex-1]:source;
  const type=first.kind==="image"? "配图"+(pic.reviewStatus==="partial"?"（仅部分行一致）":"（两次核读一致）"):
    first.kind==="comment"?"评论":source.kind==="repost" || source.surface==="article"?"转述":"正文";
  const label=source.kind==="seed"?"已提供的原页":source.kind==="repost"?"转载页":
    source.surface==="article"?"报道":source.verified?"已核实的作品":"待复核的来源";
  const note=source.verified && first.kind!=="image"?"":first.kind==="image"?
    "图中文字仍需人工复核，不能据此认定原帖。":"这条表达不单独计为新增样本。";
  return label+"《"+plain(source.title)+"》的"+type+"中有这段话。"+note+"\n\n"+
    first.text.split("\n").map(line=>"> "+plain(line)).join("\n");
}

module.exports={createHighlights,preferPicture,followupPictures,summary};
