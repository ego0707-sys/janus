"use strict";

// Generate a code-only deployment directory outside the site. No member data,
// environment files or credentials belong in this directory.
const fs = require("node:fs");
const path = require("node:path");
const { validateCatalog } = require("../functions/expandAgent/materials");
const {approvedIds} = require("../functions/expandAgent/approved-methods");
const {validateDomains} = require("../functions/expandAgent/intake-policy");
const root = path.resolve(__dirname, "../..");
const fn = path.resolve(__dirname, "../functions/expandAgent");
const json = file => JSON.parse(fs.readFileSync(path.resolve(root, file)));

function stage(dir, media, methods=json(path.join(fn,"approved-methods.json")), domains) {
  const {meta, clues} = validateCatalog(json("src/clues.json"), json("update.json"));
  const ids=approvedIds(methods);
  if (!Array.isArray(methods) || ids.length!==methods.length)
    throw Error("Expected an array of distinct, approved procedure IDs");
  if (domains!==undefined) validateDomains(domains);
  fs.mkdirSync(dir, {mode:0o700});
  if (domains!==undefined) fs.writeFileSync(path.join(dir,"approved-domains.json"),JSON.stringify(domains)+"\n");
  fs.writeFileSync(path.join(dir,"approved-methods.json"),JSON.stringify(ids)+"\n");
  const files = ["adaptive.js","approved-methods.js","caption-region.js","expression-leads.js","visual-evidence.js","visual-review.js","browser.js","deepseek.js","discovery.js","handoff.js","push.js","index.js","inspect.js","investigate.js","learning.js","materials.js","models.js",
    "legacyHistory.js","native-search.js","planning.js","protocols.js","providers.js","store.js","strategies.js","stream.js","package.json","package-lock.json",
    "intake-policy.js","conclusion.js","execution.js","related.js","work-context.js","work-links.js",
    "highlights.js","precision.js","browser-review.js","station.js"];
  for (const file of files) fs.copyFileSync(path.join(fn, file), path.join(dir, file));
  const target = path.join(dir, "snapshot");
  fs.mkdirSync(target);
  fs.copyFileSync(path.join(root,"update.json"), path.join(target,"update.json"));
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
      fs.copyFileSync(path.join(root, file), path.join(target, file));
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
  if (!dir || options.length)
    throw Error("usage: node stage-expand.js NEW_DIRECTORY [--media] [--methods FILE] [--domains FILE]");
  console.log(stage(dir,media,methods,domains));
}
module.exports = { stage };
