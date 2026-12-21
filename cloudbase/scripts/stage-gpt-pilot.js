"use strict";

// Build a small private event function, never a copy of a CloudBase deployment.
// Use a clean npm ci from the checked-in lockfile before staging.
const fs=require("node:fs");
const path=require("node:path");
const {runtimeFiles}=require("./stage-expand");
const root=path.resolve(__dirname,".."),base="functions/expandAgent";
const lock=require("../functions/expandAgent/package-lock.json").packages;

function stagePilot(dir) {
  fs.mkdirSync(dir,{mode:0o700});
  const files=["experiments/gpt-pilot/index.js","tests/memory-db.js",
    ...runtimeFiles().filter(name=>name.endsWith(".js")).map(name=>base+"/"+name)];
  for (const file of files) {
    const src=path.join(root,file),dest=path.join(dir,file);
    if (!fs.lstatSync(src).isFile()) throw Error("Expected a regular runtime file");
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
  }
  fs.writeFileSync(path.join(dir,"index.js"),'"use strict";\nexports.main=require("./experiments/gpt-pilot").main;\n');
  // CloudBase's live SDK and all private datasets are unnecessary for the
  // in-memory test. Keep nested npm dependencies with their locked parent.
  const copied=new Set();
  function dependency(name) {
    if(copied.has(name))return;
    const id="node_modules/"+name;
    const src=path.join(root,base,id);
    if(!/^[a-z0-9._-]+$/.test(name) || !lock[id] || !fs.lstatSync(src).isDirectory() ||
        JSON.parse(fs.readFileSync(path.join(src,"package.json"),"utf8")).version!==lock[id].version)
      throw Error("Run npm ci in expandAgent before staging");
    copied.add(name);
    fs.cpSync(src,path.join(dir,id),{recursive:true,filter:file=>{
      if(path.basename(file).startsWith(".")) return false;
      if(fs.lstatSync(file).isSymbolicLink() || /\.(pem|p12|key)$/i.test(file))throw Error("Unexpected dependency file");
      return true;
    }});
    for(const child of Object.keys(lock[id].dependencies || {}))
      if(!lock[id+"/node_modules/"+child])dependency(child);
  }
  for(const dep of ["htmlparser2","image-size","jpeg-js","web-push"])dependency(dep);
}

if(require.main===module){
  if(process.argv.length!==3)throw Error("usage: node stage-gpt-pilot.js NEW_OUTPUT_DIRECTORY");
  stagePilot(path.resolve(process.argv[2]));
}
module.exports={stagePilot};
