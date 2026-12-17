"use strict";
const test=require("node:test");
const a=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {stage}=require("../scripts/stage-expand");
const {run,compare,sha}=require("../experiments/expansion-benchmark/archive");
const cards=[{title:"海岸收音机展陈",summary:"旧材料写到蓝色铭牌。",terms:["海岸收音机"],topics:["设备"],
  id:"ref-record",group:"archive-1",kind:"report",evidence:["馆藏页"],limits:["仅对照"],reason:"样本",
  source:{title:"展陈清单",pages:"1"}}];
const corpus={version:"0123456789abcdef01234567",cards,allowedUids:["isolated-test"]};
const event={model:"deepseek",text:"请对照历史报告，同时联网搜索其他海岸收音机展陈。",searchWeb:"auto"};
const env={DEEPSEEK_API_KEY:"fake-key"};
const input={event,catalog:[],revision:"synthetic",env};
test("archive packaging is opt-in, private and checks the approved projection",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"archive-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const src=path.join(dir,"archive.json"),output=path.join(dir,"out");
  const save=data=>fs.writeFileSync(src,JSON.stringify(data),{mode:0o600});
  stage(output,false);
  for(const name of ["knowledge.js","history-reference.js"])a(fs.existsSync(path.join(output,name)));
  a(!fs.existsSync(path.join(output,"private-knowledge.json")));
  for (const data of [{...corpus,allowedUids:[]},{...corpus,cards:[{...cards[0],rawPages:["private"]}]}]){
    save(data);a.throws(()=>stage(output+"2",false,[],undefined,src),/archive/i);
  }
  save(corpus);
  a.throws(()=>stage(path.join(__dirname,"bad-archive-target"),false,[],undefined,src),/private/);
  stage(output+"2",false,[],undefined,src);
  const target=path.join(output+"2","private-knowledge.json");
  a.equal(fs.statSync(target).mode&0o077,0);
  a.deepEqual(require(target),corpus);
});
test("control, enabled and held-out archive run through the same independent investigation and history",async()=>{
  const base={event,catalog:[],revision:"synthetic",env};
  const {readInput}=require("../functions/expandAgent/materials");
  const {resolveProvider}=require("../functions/expandAgent/providers");
  const p=resolveProvider(event.model,env);
  const {images,...rest}=readInput(event);
  const raw={...rest,route:p.route,modelLabel:p.label,requestedVersion:p.model,...(p.displayModel?{displayModel:p.displayModel}:{})};
  const hash=sha({input:{...raw,images,discovery:true,lessons:[],catalogUnavailable:false,catalogSnapshotOnly:false,
    searchableImageIndexes:[],imageRefs:[]},skills:[],catalog:[],history:[]});
  const replay={hash,model:p.model,answer:{kind:"reply",text:"本轮未核实。",needsSearch:true,searchUsed:true,
    sources:[],checks:[{status:"restricted",query:"公开页"}],stats:{verified:0},decision:{status:"hold",ruleIds:["source"]}}};
  const args={...base,replay,corpus,excludeTopics:["设备"]};
  const {results}=await compare(args);
  for(const name of ["off","on","holdout"]){
    a.equal(results[name].metrics.references.length,name==="on"?1:0);
    a.equal(results[name].metrics.confirmed,0);
    a.equal(results[name].metrics.disposition,"hold");
    a.equal(results[name].metrics.checks.restricted,1);
  }
  await a.rejects(compare({...args,excludeTopics:[]}),/holdout/);
  await a.rejects(run({...input,replay:{...replay,hash:"mismatch"}}));
});
