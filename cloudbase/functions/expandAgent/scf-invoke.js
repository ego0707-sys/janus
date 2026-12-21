"use strict";
const {createHmac,createHash}=require("node:crypto");
const h=(k,v)=>createHmac("sha256",k).update(v).digest();
const hash=v=>createHash("sha256").update(v).digest("hex");
async function invoke(name,event,credentials,signal,send=fetch) {
 const {TENCENTCLOUD_SECRETID:id,TENCENTCLOUD_SECRETKEY:key,TENCENTCLOUD_SESSIONTOKEN:token}=credentials||{};
 if(![id,key,token,name].every(v=>typeof v==="string" && v.trim()) ||
   !/^janusGptService[a-f0-9]{12}$/.test(name))return {failure:"noRole"};
 const ts=Math.floor(Date.now()/1000),date=new Date(ts*1000).toISOString().slice(0,10);
 const host="scf.tencentcloudapi.com",ct="application/json; charset=utf-8";
 const body=JSON.stringify({FunctionName:name,Namespace:"default",InvocationType:"RequestResponse",ClientContext:JSON.stringify(event),LogType:"None"});
 const headers="content-type;host;x-tc-action";
 const canonical=["POST","/","",`content-type:${ct}\nhost:${host}\nx-tc-action:invoke\n`,headers,hash(body)].join("\n");
 const scope=date+"/scf/tc3_request";
 const signature=h(h(h(h("TC3"+key,date),"scf"),"tc3_request"),["TC3-HMAC-SHA256",ts,scope,hash(canonical)].join("\n")).toString("hex");
 const auth=`TC3-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${headers}, Signature=${signature}`;
 try {
   signal?.throwIfAborted();
   const r=await send("https://"+host+"/",{method:"POST",redirect:"error",signal,body,headers:{
     "Content-Type":ct,"X-TC-Action":"Invoke","X-TC-Version":"2018-04-16","X-TC-Region":"ap-singapore",
     "X-TC-Timestamp":String(ts),"X-TC-Token":token,Authorization:auth}});
   const {Response:res}=await r.json();
   if(!r.ok||res?.Error||!res?.Result||res.Result.InvokeResult||res.Result.ErrMsg)return {failure:"call"};
   const result=JSON.parse(res.Result.RetMsg);
   if(result?.ok===true && result.data)return {ok:true,data:result.data};
   if(result?.ok===false)return {ok:false,status:result.status,code:result.code};
 } catch {
   // Transport exceptions and JSON syntax errors can contain request or
   // response fragments. Do not propagate them into logs or user errors.
 }
 return {failure:"call"};
}
module.exports={invoke};
