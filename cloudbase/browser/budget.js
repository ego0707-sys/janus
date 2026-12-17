"use strict";

// These are local sampling ceilings, never a site quota or a hit count.
// All counters belong to a single task, including pauses and fallback terms.
const ceilings=Object.freeze({works:30,covers:100,comments:100});
const key=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const informative=s=>s.length>=8 && new Set(s).size>=6 &&
  !/关注我|一键三连|直播间|点击链接|领取福利|扫码|限时优惠|广告推广/u.test(s);
function related(value,term) {
  const q=key(term),s=key(value);
  if (!q || !s) return false;
  if (s.includes(q)) return true;
  if (q.length<5) return false;
  const pairs=[...new Set(Array.from(q.slice(1),(_,i)=>q.slice(i,i+2)))];
  return pairs.filter(pair=>s.includes(pair)).length>=Math.ceil(pairs.length*.5);
}

function createBudget() {
  const opened=new Set(),captured=new Set(),observations=new Set();
  let baseWorks=20,baseCovers=50;
  // Keep the remaining base slots available to other named works. Extra
  // visits require fresh evidence within this specific group, not another.
  function group(query,remaining=1) {
    const split=n=>Math.ceil(n/Math.max(1,remaining));
    const capacity=Math.max(0,split(ceilings.works-opened.size));
    const previews=Math.max(0,split(ceilings.covers-captured.size));
    const initial=Math.min(capacity,split(baseWorks)),firstCovers=Math.min(previews,split(baseCovers));
    const seen=new Set(),clues=new Set();
    let visited=0,images=0,cold=0,extensions=0;
    const useful=s=>{
      const k=key(s);
      if (!informative(k) || observations.has(k) || k===key(query)) return false;
      observations.add(k);
      return true;
    };
    return {
      capacity,previews,initial,
      get allowance(){return Math.min(capacity,initial+extensions);},
      get coverLimit(){return Math.min(previews,firstCovers+(clues.size>=2 ? previews : 0));},
      get stale(){return cold>=4;},
      get comments(){return extensions>0 ? ceilings.comments : 50;},
      get visits(){return visited;},
      get images(){return images;},
      enter(id,resume=false){
        if (resume && seen.has(id)) return true;
        if (opened.has(id) || visited>=this.allowance || this.stale || opened.size>=ceilings.works) return false;
        if (visited<initial) baseWorks--;
        opened.add(id);seen.add(id);visited++;return true;
      },
      preview(id){
        if (captured.has(id) || images>=this.coverLimit || captured.size>=ceilings.covers) return false;
        if (images<firstCovers) baseCovers--;
        captured.add(id);images++;return true;
      },
      cover(text) {
        if (related(text,query) && informative(key(text))) clues.add(key(text));
      },
      observe(work,caption) {
        const visuals=(work?.visuals||[]).map(v=>v.text);
        const body=[work?.title,work?.text,caption,...visuals];
        const matches=work && (!query || body.some(t=>related(t,query)));
        const fresh=matches && [...visuals,...(work.comments||[]).map(c=>c.text)]
          .some(s=>key(s)!==key(work.text) && useful(s));
        if (fresh) extensions=Math.min(capacity-initial,extensions+2);
        // A new caption alone is enough to continue the initial sample,
        // never enough to unlock more visits or to verify a new work.
        cold=fresh || (matches && useful(work.text)) ? 0 : cold+1;
      }
    };
  }
  return {group,opened,captured};
}

module.exports={createBudget,ceilings};
