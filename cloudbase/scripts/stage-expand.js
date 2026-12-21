"use strict";

// The optional member-scoped archive is never inferred from the source tree.
// Only an explicit offline build may add it, outside the public site.
const fs = require("node:fs");
const path = require("node:path");
const { validateCatalog } = require("../functions/expandAgent/materials");
const {approvedIds} = require("../functions/expandAgent/approved-methods");
const {validateDomains} = require("../functions/expandAgent/intake-policy");
const root = path.resolve(__dirname, "../..");
const fn = path.resolve(__dirname, "../functions/expandAgent");
const json = file => JSON.parse(fs.readFileSync(path.resolve(root, file)));

function archiveBytes(file,dir) {
  const source=fs.realpathSync(file);
  const dest=path.resolve(fs.realpathSync(path.dirname(dir)),path.basename(dir));
  if ([source,dest].some(p=>p===root || p.startsWith(root+path.sep)) ||
      fs.statSync(source).size > 8*1024*1024 || fs.statSync(source).mode & 0o077)
    throw Error("Archive must be private and staged outside the public tree");
  const content=fs.readFileSync(source),data=JSON.parse(content);
  const only=(o,keys)=>o && typeof o==="object" && Object.keys(o).every(k=>keys.includes(k));
  if (!only(data,["version","allowedUids","cards"]) || !/^[0-9a-f]{24}$/.test(data.version) ||
      !Array.isArray(data.allowedUids) || !data.allowedUids.length ||
      data.allowedUids.some(uid=>typeof uid!=="string" || !/^[\w.-]{3,128}$/.test(uid)) ||
      !Array.isArray(data.cards) || !data.cards.length || data.cards.length>5000 ||
      data.cards.some(c=>!only(c,["id","kind","group","title","summary","terms","topics","limits","evidence","reason","source","risk","riskPage","publicWorks"]) ||
        (c.publicWorks!==undefined && (c.kind!=="report" || !Array.isArray(c.publicWorks) || c.publicWorks.length>12 ||
          c.publicWorks.some(n=>typeof n!=="string" || !/^[\u3400-\u9fff]{2,18}$/u.test(n) ||
            !c.terms?.includes(n) || !c.summary?.includes("《"+n+"》")))) ||
        (c.risk!==undefined && (typeof c.risk!=="string" || c.risk.length>240 || c.kind!=="report")) ||
        (c.riskPage!==undefined && (typeof c.riskPage!=="string" || c.riskPage.length>60)) ||
        !["report","reject","pending"].includes(c.kind) || !c.id || !c.group || !c.title || !c.summary ||
        !only(c.source,["title","date","pages","url"]) ||
        (c.source.url && !/^https:\/\/(?:drive\.google\.com\/file\/d\/[\w-]+\/view|docs\.google\.com\/document\/d\/[\w-]+\/edit)(?:\?usp=drivesdk)?$/.test(c.source.url))))
    throw Error("Invalid private archive");
  return content;
}

function stage(dir, media, methods=json(path.join(fn,"approved-methods.json")), domains, knowledgePath, catalogRoot=root) {
  const archive=knowledgePath && archiveBytes(knowledgePath,dir);
  // The product catalog may ship independently of this function branch.
  // Stage the manifest, validated rows and media from one pinned checkout.
  const manifest=fs.readFileSync(path.resolve(catalogRoot,"update.json"));
  const {meta, clues} = validateCatalog(json(path.resolve(catalogRoot,"src/clues.json")),JSON.parse(manifest));
  const ids=approvedIds(methods);
  if (!Array.isArray(methods) || ids.length!==methods.length)
    throw Error("Expected an array of distinct, approved procedure IDs");
  if (domains!==undefined) validateDomains(domains);
  fs.mkdirSync(dir, {mode:0o700});
  if (archive) fs.writeFileSync(path.join(dir,"private-knowledge.json"),archive,{mode:0o600,flag:"wx"});
  if (domains!==undefined) fs.writeFileSync(path.join(dir,"approved-domains.json"),JSON.stringify(domains)+"\n");
  fs.writeFileSync(path.join(dir,"approved-methods.json"),JSON.stringify(ids)+"\n");
  for (const file of runtimeFiles()) fs.copyFileSync(path.join(fn, file), path.join(dir, file));
  const target = path.join(dir, "snapshot");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target,"update.json"),manifest);
  const keys = new Set();
  const rows = clues.map(({id,title,summary,quote,lookupPlatform,foundPlatform,postUrl,links,signal,images}) => {
    const selected = (images || []).slice(0, 3);
    selected.forEach(key => keys.add(key));
    return {id,title,summary,quote,lookupPlatform,foundPlatform,postUrl,links,signal,images:selected,imageCount:images?.length || 0};
  });
  fs.writeFileSync(path.join(target,"clues.json"),JSON.stringify({meta,clues:rows}));
  if (media) {
    fs.mkdirSync(path.join(target, "media"));
    for (const key of keys) {
      if (!/^[\w-]+$/.test(key)) throw Error("invalid image key");
      const file = path.join("media", key + ".jpg");
      fs.copyFileSync(path.join(catalogRoot, file), path.join(target, file));
    }
  }
  return {revision:meta.revision, count:rows.length, images:media ? keys.size : 0};
}

if (require.main === module) {
  const [dir,...options]=process.argv.slice(2);
  const media=options[0]==="--media";
  if (media) options.shift();
  const methods=options[0]==="--methods" && options[1] ? json(options.splice(0,2)[1]) : undefined;
  const domains=options[0]==="--domains" && options[1] ? json(options.splice(0,2)[1]) : undefined;
  const knowledge=options[0]==="--knowledge" && options[1] ? options.splice(0,2)[1] : undefined;
  const catalog=options[0]==="--catalog-root" && options[1] ? options.splice(0,2)[1] : undefined;
  if (!dir || options.length)
    throw Error("usage: node stage-expand.js NEW_DIRECTORY [--media] [--methods FILE] [--domains FILE] [--knowledge FILE] [--catalog-root CHECKOUT]");
  console.log(stage(dir,media,methods,domains,knowledge,catalog));
}
function runtimeFiles() {
  const files = ["adaptive.js","approved-methods.js","caption-region.js","expression-leads.js","visual-evidence.js","visual-review.js","browser.js","conversation.js","deepseek.js","discovery.js","handoff.js","push.js","index.js","inspect.js","investigate.js","learning.js","materials.js","models.js",
    "kimi.js","legacyHistory.js","native-search.js","planning.js","protocols.js","providers.js","store.js","strategies.js","stream.js","package.json","package-lock.json",
    "intake-policy.js","conclusion.js","execution.js","related.js","work-context.js","work-links.js","work-routes.js","public-comments.js","music-pivot.js",
    "highlights.js","precision.js","browser-review.js","station.js","knowledge.js","history-reference.js",
    "geo-access.js","openai-countries.js","ip-country.js","gpt-scf.js","scf-invoke.js","gpt-budget.js",
    "evidence-guidance.js","skill-loop.js","system-cards.js","tool-router.js","deepseek-web.js","debrief.js","method-validation.js","event-links.js"];
  return files;
}
module.exports = { stage, runtimeFiles };
