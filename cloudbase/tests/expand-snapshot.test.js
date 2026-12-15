"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {stage} = require("../scripts/stage-expand");
const {loadCatalog} = require("../functions/expandAgent/materials");
const manifest = require("../../update.json");
const published = require("../../src/clues.json");
const site = path.resolve(__dirname, "../..");
const input = {clueIds:["RAD-075"], images:[]};
const json = value => new Response(JSON.stringify(value));

test("staged deployment serves matching clues and images after only a small manifest check", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "janus-stage-"));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const output = path.join(tmp, "expand");
  const info = stage(output, true);
  assert.equal(info.revision, manifest.revision);
  assert.equal(info.count, manifest.clueCount);
  assert.ok(info.images >= 3);
  const requests = [];
  const result = await loadCatalog(input,AbortSignal.timeout(3000),async url => {
    requests.push(url);
    return json(manifest);
  }, name => fs.promises.readFile(path.join(output,"snapshot",name)));
  assert.deepEqual(requests,["https://ego0707-sys.github.io/janus/update.json"]);
  assert.deepEqual(result.imageRefs,["RAD-075","RAD-075","RAD-075"]);
  assert.equal(result.catalog.length,manifest.clueCount);
  assert.deepEqual(result.warnings,[]);
  for (const [i,image] of result.images.entries()) {
    assert.deepEqual(Buffer.from(image.split(",")[1],"base64"),
      fs.readFileSync(path.join(site, "media", "rad-075-0" + (i+1) + ".jpg")));
  }
});

test("a stale package is bypassed for both text and pictures, with a single retry for transient failures", async () => {
  const seen = new Map(), bundled = [];
  const result = await loadCatalog(input,AbortSignal.timeout(3000),async url => {
    const file = new URL(url).pathname.slice("/janus/".length);
    seen.set(file,(seen.get(file) || 0)+1);
    if (seen.get(file) === 1) return new Response(null,{status:503});
    return new Response(fs.readFileSync(path.join(site,file)));
  }, async file => {
    bundled.push(file);
    return JSON.stringify({...published,meta:{...published.meta,revision:"stale"}});
  });
  assert.equal(seen.size,5);
  assert.ok([...seen.values()].every(count => count === 2));
  assert.deepEqual(bundled,["clues.json"]);
  assert.equal(result.revision,manifest.revision);
  assert.equal(result.images.length,3);
});

test("never trusts the packaged copy without the live manifest or after cancellation", async () => {
  const stop = new AbortController();
  let requests = 0, reads = 0;
  const get = () => loadCatalog(input,stop.signal,async () => {
    requests++;
    throw new Error("offline");
  },async () => { reads++; return JSON.stringify(published); });
  await assert.rejects(get(),/offline/);
  stop.abort();
  await assert.rejects(get(),{name:"AbortError"});
  assert.equal(requests,2);
  assert.equal(reads,0);
});
