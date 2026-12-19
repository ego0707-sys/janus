"use strict";

const {systemCards}=require("./approved-methods");
const key="system_method_manifest_v1", prefix="system_method_";

// Run only from scheduled maintenance or a trusted deployment. The manifest
// remembers withdrawn IDs so rollback never requires scanning members' posts.
async function syncSystemCards(db,read,now=Date.now) {
  const cards=systemCards();
  const ids=cards.map(card=>card.id);
  const stamp=now();
  return db.runTransaction(async tx=>{
    const meta=tx.collection("expand_quota").doc(key);
    const previous=await read(meta);
    const old=Array.isArray(previous?.ids) ? previous.ids.filter(id=>typeof id==="string" &&
      id.startsWith(prefix) && /^[a-z0-9-]+-v\d+$/.test(id.slice(prefix.length))) : [];
    const refs=[];
    for (const id of new Set(ids.concat(old))) {
      const ref=tx.collection("experience_skills").doc(id), row=await read(ref);
      // A conflicting ID must not reassign authorship or remove another
      // publisher's card. Stop the entire sync on a collision.
      if (row && (row.origin!=="expand-package" || row.postId || row.authorUid)) throw Error("reserved skill ID occupied");
      refs.push({id,ref,row});
    }
    let updated=0,archived=0;
    for (const {id,ref,row} of refs) {
      const card=cards.find(c=>c.id===id);
      if (!card) {
        if (row?.status==="published") {
          await ref.update({status:"archived",archivedAtMs:stamp});
          archived++;
        }
        continue;
      }
      if (row && !["published","archived"].includes(row.status)) continue;
      const {id:ignored,...body}=card;
      if (row && Object.keys(body).every(k=>body[k]===row[k])) continue;
      await ref.set({...body,confirmedAtMs:stamp});
      updated++;
    }
    if (JSON.stringify(previous?.ids)!==JSON.stringify(ids)) await meta.set({ids,changedAtMs:stamp});
    return {updated,archived};
  });
}
module.exports={syncSystemCards};
