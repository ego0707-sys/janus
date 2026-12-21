"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {stage} = require("../scripts/stage-expand");
const {loadCatalog,readInput} = require("../functions/expandAgent/materials");
const manifest = require("../../update.json");
const published = require("../../src/clues.json");
const site = path.resolve(__dirname, "../..");
const input = {clueIds:["RAD-075"], images:[]};
const json = value => new Response(JSON.stringify(value));

test("release procedure list accepts only reviewed identifiers and never packages external instructions", t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"janus-release-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const output=path.join(tmp,"release");
  for (const input of [["cross-source-v1","unknown"],["cross-source-v1","cross-source-v1"],[{instructions:"unreviewed"}]])
    assert.throws(()=>stage(output,false,input),/approved procedure IDs/);
  const ids=["cross-source-v1","cross-visual-v1","sample-comments-v1","exact-covers-v1"];
  stage(output,false,ids);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output,"approved-methods.json"))),ids);
  for (const file of ["adaptive.js","visual-evidence.js","approved-methods.js","visual-review.js","caption-region.js","expression-leads.js","execution.js",
    "related.js","work-context.js","work-links.js","highlights.js","precision.js","kimi.js"])
    assert.ok(fs.existsSync(path.join(output,file)));
});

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
  assert.equal(result.catalogSnapshotOnly,false);
  assert.deepEqual(result.warnings,[]);
  for (const [i,image] of result.images.entries()) {
    assert.deepEqual(Buffer.from(image.split(",")[1],"base64"),
      fs.readFileSync(path.join(site, "media", "rad-075-0" + (i+1) + ".jpg")));
  }
  const offline = await loadCatalog(input,AbortSignal.timeout(3000),async () => {
    throw new Error("offline");
  }, name => fs.promises.readFile(path.join(output,"snapshot",name)));
  assert.equal(offline.catalogSnapshotOnly,true);
  assert.deepEqual(offline.images,result.images);
  assert.match(offline.warnings[0].reason,/不计新增/);
  const mismatch = async url => new URL(url).pathname.endsWith("update.json")
    ? json({...manifest,revision:"new-release"}) : new Response(null,{status:503});
  await assert.rejects(loadCatalog(input,AbortSignal.timeout(3000),mismatch,
    name => fs.promises.readFile(path.join(output,"snapshot",name))), /catalog unavailable/);
});

test("after a manifest failure the whole release comes from the verified backup, including pictures", async () => {
  const seen = new Map(), bundled = [];
  const result = await loadCatalog(input,AbortSignal.timeout(3000),async (url,options) => {
    const parsed = new URL(url);
    const backup = parsed.hostname === "api.github.com";
    const prefix = backup ? "/repos/ego0707-sys/janus/contents/" : "/janus/";
    assert.ok(parsed.pathname.startsWith(prefix));
    if (backup) {
      assert.equal(parsed.search,"?ref=main");
      assert.equal(options.headers.Accept,"application/vnd.github.raw+json");
      assert.equal(options.headers.Authorization,undefined);
      assert.equal(options.redirect,"error");
    } else assert.equal(parsed.origin,"https://ego0707-sys.github.io");
    const file = parsed.pathname.slice(prefix.length);
    seen.set(file,(seen.get(file) || 0)+1);
    if (!backup) return new Response(null,{status:503});
    return new Response(fs.readFileSync(path.join(site,file)));
  }, async file => {
    bundled.push(file);
    return JSON.stringify({...published,meta:{...published.meta,revision:"stale"}});
  });
  assert.equal(seen.size,5);
  assert.equal(seen.get("update.json"),2);
  assert.ok([...seen].every(([file,count]) => file==="update.json" || count===1));
  assert.deepEqual(bundled,["clues.json"]);
  assert.equal(result.revision,manifest.revision);
  assert.equal(result.catalogSnapshotOnly,false);
  assert.equal(result.images.length,3);
});

test("never trusts a corrupt package or keeps reading after cancellation", async () => {
  const stop = new AbortController();
  let requests = 0, reads = 0;
  const get = () => loadCatalog(input,stop.signal,async () => {
    requests++;
    throw new Error("offline");
  },async () => { reads++; return JSON.stringify(published); });
  await assert.rejects(get(),/offline/);
  assert.equal(reads,2);
  stop.abort();
  await assert.rejects(get(),{name:"AbortError"});
  assert.equal(requests,2);
  assert.equal(reads,2);
});

const older={revision:"1111111111111111",clueCount:2,topId:"RAD-912",updatedAt:"2026-01-01 12:00 北京时间"};
const newer={revision:"2222222222222222",clueCount:1,topId:"RAD-911",updatedAt:"2026-01-02 12:00 北京时间"};
const currentClue={id:"RAD-911",title:"滨河夜市",links:[{href:"https://site.test/1"}],images:["key"]};
const book=m=>({meta:m,clues:m===older ? [{id:"RAD-912",title:"庙会"},{...currentClue,title:"旧书摊"}] : [currentClue]});
const question={text:"查找类似样本",images:[],clueIds:["RAD-911"],vision:false};
const signal=()=>AbortSignal.timeout(3000);
const bundled=m=>async name=>JSON.stringify(name==="clues.json" ? book(m) : m);
const isBackup=url=>new URL(url).hostname==="api.github.com";
const isManifest=url=>new URL(url).pathname.endsWith("/update.json");
const rejected={code:"CATALOG_REVISION_MISMATCH"};

test("目录版本只接受可选的十六位小写十六进制，选中、文中引用和接续的编号都要核对",async()=>{
  assert.equal(readInput({...question,catalogRevision:newer.revision}).catalogRevision,newer.revision);
  assert.equal(Object.hasOwn(readInput(question),"catalogRevision"),false);
  for(const catalogRevision of ["","a","A".repeat(16),"a".repeat(17),"1".repeat(15)+"g",[],123,null])
    assert.equal(readInput({...question,catalogRevision}),null);
  for(const args of [{},{clueIds:[],text:"看看 RAD-911"},{clueIds:[],continuation:{clueIds:["RAD-911"]}}]) {
    const seen=[];
    await assert.rejects(loadCatalog({...question,...args,catalogRevision:older.revision},signal(),
      async url=>{seen.push(url);return json(newer);},bundled(older)),rejected);
    assert.ok(seen.every(isManifest));
    assert.ok(!seen.some(url=>url.includes(older.revision)));
  }
  await assert.rejects(loadCatalog({...question,catalogRevision:newer.revision},signal(),
    async()=>{throw Error("offline");},bundled(older)),rejected);
  const snapshot=await loadCatalog({...question,catalogRevision:newer.revision},signal(),
    async()=>{throw Error("offline");},bundled(newer));
  assert.equal(snapshot.catalogSnapshotOnly,true);
});

test("不按条数判断新旧，清单与正文跨发布时可切换完整版本，不能误取改号前的同一编号",async()=>{
  const calls=[];
  const fetcher=async url=>{
    calls.push(url);
    return json(isManifest(url) ? isBackup(url)?newer:older : book(newer));
  };
  const data=await loadCatalog({...question,catalogRevision:newer.revision},signal(),fetcher,bundled(older));
  assert.equal(data.catalog[0].title,currentClue.title);
  assert.equal(data.catalogSnapshotOnly,false);
  assert.equal(data.revision,newer.revision);
  assert.deepEqual(calls.map(url=>[isManifest(url),isBackup(url)]),[[true,false],[true,true],[false,true]]);
  const mixed=await loadCatalog(question,signal(),async url=>fetcher(url),async()=>{throw Error("absent");});
  assert.equal(mixed.revision,newer.revision);
  assert.equal(mixed.catalog[0].title,currentClue.title);
  for (const patch of [{},{catalogRevision:older.revision}]) {
    await assert.rejects(loadCatalog({...question,...patch},signal(),async url=>
      isManifest(url) ? json(isBackup(url)?older:newer) : json(book(older)),bundled(older)),
      patch.catalogRevision ? rejected : /invalid catalog/);
  }
});

test("同一热实例逐次核清单，复用完整目录字节，不共享成员引用或跨版本正文",async()=>{
  let m=older,headers=0,documents=0;
  const fetcher=async url=>{
    if (isManifest(url)) {headers++;return json(m);}
    documents++;
    return json(book(m));
  };
  const read=()=>loadCatalog(question,signal(),fetcher,async()=>{throw Error("absent");});
  const first=await read();
  first.catalog[1].links[0].href="modified";
  const again=await read();
  assert.equal(again.catalog[1].links[0].href,currentClue.links[0].href);
  assert.deepEqual([headers,documents],[2,1]);
  m=newer;
  assert.equal((await read()).catalog[0].title,currentClue.title);
  assert.deepEqual([headers,documents],[3,2]);
  for(const patch of [{topId:"RAD-988"},{clueCount:2}]) {
    m={...newer,...patch};
    await assert.rejects(read(),/invalid catalog/);
  }
  m=older;
  await assert.rejects(read(),/invalid catalog/);
});

test("残缺或重复目录不写热缓存，备用图片的清单与使用中目录不一致时不读取",async()=>{
  let corrupt=true,pictures=0;
  const fetcher=async url=>{
    if(isManifest(url)) return json(isBackup(url)?older:newer);
    if(url.includes("/media/")) {
      pictures++;
      return new Response(null,{status:503});
    }
    return json(corrupt ? {meta:newer,clues:[]} : book(newer));
  };
  await assert.rejects(loadCatalog(question,signal(),fetcher,bundled(older)),/invalid catalog/);
  corrupt=false;
  const data=await loadCatalog({...question,vision:true},signal(),fetcher,bundled(older));
  assert.equal(pictures,1);
  assert.equal(data.images.length,0);
  assert.equal(data.warnings[0].status,"failed");
  await assert.rejects(loadCatalog(question,signal(),async url=>json(isManifest(url)?older:
    {meta:older,clues:[{id:older.topId,title:"甲"},{id:older.topId,title:"乙"}]}),bundled(newer)),/invalid catalog/);
});

test("见过新清单但未取全新版正文，后续断网不能用热缓存或随包的旧编号",async()=>{
  let mode="old";
  const fetcher=async url=>{
    if (mode==="offline") throw Error("offline");
    if (isManifest(url)) return json(mode==="old"?older:newer);
    return mode==="old" ? json(book(older)) : new Response(null,{status:503});
  };
  const first=await loadCatalog(question,signal(),fetcher,async()=>{throw Error("absent");});
  assert.equal(first.revision,older.revision);
  mode="updating";
  await assert.rejects(loadCatalog(question,signal(),fetcher,bundled(older)),/catalog unavailable/);
  mode="offline";
  await assert.rejects(loadCatalog(question,signal(),fetcher,bundled(older)),/invalid catalog/);
  await assert.rejects(loadCatalog({...question,catalogRevision:older.revision},signal(),fetcher,bundled(older)),rejected);
  const safe=await loadCatalog(question,signal(),fetcher,bundled(newer));
  assert.equal(safe.catalogSnapshotOnly,true);
  assert.equal(safe.revision,newer.revision);
});

test("补取配图才看到新清单也必须停在旧编号之前，不拼入新版同名图片",async()=>{
  let media=0;
  const fetcher=async url=>{
    if (isManifest(url)) return json(isBackup(url)?newer:older);
    if (!url.includes("/media/")) return json(book(older));
    media++;
    return new Response(null,{status:503});
  };
  await assert.rejects(loadCatalog({...question,vision:true,catalogRevision:older.revision},
    signal(),fetcher,async()=>{throw Error("absent");}),rejected);
  assert.equal(media,1);
});

test("目录和配图分配独立有界读取时间，仍受整轮取消信号约束",async t=>{
  const times=[];
  t.mock.method(AbortSignal,"timeout",ms=>{times.push(ms);return new AbortController().signal;});
  const stop=new AbortController();
  const fetcher=async url=>{
    if (isManifest(url)) return json(newer);
    if (url.includes("/media/")) return new Response(fs.readFileSync(path.join(site,"media/rad-075-01.jpg")));
    return json(book(newer));
  };
  const result=await loadCatalog({...question,vision:true},stop.signal,fetcher,bundled(older));
  assert.equal(result.images.length,1);
  assert.deepEqual(times,[5500,35000,15000]);
});
