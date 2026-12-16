"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createHash } = require("node:crypto");
const { validWork, validQuery } = require("../functions/expandAgent/browser");

// Build from the bundled source once per process. No image, URL or account
// data is passed on the command line, written to disk or sent to an OCR service.
let executable;
async function build() {
  if (process.platform !== "darwin") throw Error("macOS Vision unavailable");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"janus-vision-"));
  const file = path.join(dir,"recognize");
  process.once("exit",()=>{
    try { fs.unlinkSync(file); } catch { /* compilation failed */ }
    try { fs.rmdirSync(dir); } catch { /* leave unknown files alone */ }
  });
  await promisify(execFile)("/usr/bin/clang",["-fobjc-arc","-framework","Foundation","-framework","Vision",path.join(__dirname,"recognize.m"),"-o",file],{timeout:45000});
  return file;
}
function prepare() { return executable ||= build(); }
async function recognize(bytes,signal) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 16*1024*1024) throw Error("invalid crop");
  const file = await prepare();
  signal?.throwIfAborted();
  const response = await new Promise((resolve,reject)=>{
    const task = execFile(file,[],{timeout:9000,signal,maxBuffer:64000},(error,out)=>error?reject(error):resolve(out));
    task.stdin.on("error",reject);
    task.stdin.end(bytes);
  });
  return JSON.parse(response).join(" ").replace(/\s+/gu," ").trim().slice(0,260);
}

function createVisualReader(ocr=recognize) {
  return async function readVisuals(page,{url,query,bodyOnly,targets,signal,validateTarget,coverHashes}) {
    const results=[];
    const search=validQuery(query) && url==="https://www.douyin.com/search/"+encodeURIComponent(query);
    if ((!validWork(url) && !search) || typeof validateTarget!=="function") return results;
    const matches=()=>{
      const u = new URL(page.url());
      return !u.username && !u.password && u.origin+u.pathname===url && !u.searchParams.has("modal_id") &&
        !["aweme_id","item_id"].some(k=>u.searchParams.getAll(k).some(id=>search || id!==url.split("/").pop()));
    };
    for (const target of targets.slice(0,5)) {
      const {kind,clip,position}=target;
      if (search ? kind!=="cover" || !validWork(target.url) :
          !(kind==="image" || kind==="frame" || (kind==="commentImage" && !bodyOnly))) continue;
      if (!clip || ![clip.x,clip.y,clip.width,clip.height].every(Number.isFinite) ||
          clip.x<0 || clip.y<0 || clip.width<1 || clip.height<1 || clip.width*clip.height>8000000) continue;
      signal?.throwIfAborted();
      if (!matches() || !await validateTarget(target)) break;
      const bytes=await page.screenshot({clip,type:"png",timeout:3500,scale:"device",caret:"initial"});
      try {
        signal?.throwIfAborted();
        if (!matches() || !await validateTarget(target)) break;
        // Deduplicate only identical rendered crops. Two distinct covers
        // with the same slogan are still useful as separate candidates.
        const digest=search && createHash("sha256").update(bytes).digest("hex");
        if (search && coverHashes?.has(digest)) {
          results.push({kind,position,duplicate:true});
          continue;
        }
        const text=await ocr(bytes,signal);
        signal?.throwIfAborted();
        if (!matches()) break;
        if (search) {
          if (!await validateTarget(target)) break;
          coverHashes?.add(digest);
          results.push({kind,position,text});
        } else if (text && !results.some(v=>v.kind===kind && v.text===text)) results.push({kind,position,text});
      } finally { bytes.fill(0); }
    }
    return results;
  };
}
module.exports={prepare,recognize,createVisualReader,readVisuals:createVisualReader()};
