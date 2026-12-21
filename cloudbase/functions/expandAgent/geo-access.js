"use strict";

const net=require("node:net");

// Only public unicast addresses can be geolocated. Reject lists, port
// suffixes, zone IDs and reserved/test ranges before consulting the database.
const blocked=new net.BlockList(), globalV6=new net.BlockList();
globalV6.addSubnet("2000::",3,"ipv6");
for (const range of [
  "0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16",
  "168.63.129.16/32","172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.31.196.0/24",
  "192.52.193.0/24","192.88.99.0/24","192.168.0.0/16","192.175.48.0/24",
  "198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","224.0.0.0/4","240.0.0.0/4",
  "2001::/23","2001:db8::/32","2002::/16","2620:4f:8000::/48","3fff::/20"
]) {
  const [address,bits]=range.split("/");
  blocked.addSubnet(address,Number(bits),net.isIPv6(address)?"ipv6":"ipv4");
}

function publicAddress(value) {
  if (typeof value!=="string" || value.length>45 || value.includes("%")) return;
  let ip=value.trim();
  if (net.isIPv6(ip)) {
    ip=new URL("http://["+ip+"]").hostname.slice(1,-1);
    const mapped=/^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip);
    if (!mapped) return globalV6.check(ip,"ipv6") && !blocked.check(ip,"ipv6") ? ip : undefined;
    ip=mapped.slice(1).flatMap(x=>[parseInt(x,16)>>8,parseInt(x,16)&255]).join(".");
  }
  if (net.isIPv4(ip) && !blocked.check(ip,"ipv4")) return ip;
}

// getClientIP() reads TCB_SOURCE_IP synchronously. The 4.2.2 SDK calls
// getCloudbaseContext() without this invocation's context, and can omit the
// variable if TCB_CONTEXT_KEYS does not list it. Compare the official field
// in both trusted environments. Never accept forwarded headers or event data.
function callerAddress(runtime,auth,env) {
  try {
    const ips=[runtime?.TCB_SOURCE_IP,env?.TCB_SOURCE_IP,auth.getClientIP?.()]
      .filter(ip=>ip!=null && ip!=="").map(publicAddress);
    return ips.length && ips.every(ip=>ip && ip===ips[0]) ? ips[0] : undefined;
  } catch { return undefined; }
}

// ISO alpha-2 entries outside the current country-level support list,
// cross-checked against https://unstats.un.org/unsd/methodology/m49/overview/
// These codes only qualify the diagnostic. They never determine eligibility.
const identifiable=new Set(("AI AQ AS BQ BV BY CC CK CN CU CW CX EH FK GG GI GS GU HK HM IM IO IR "+
  "JE KP MO MP MS NF NU PN PR RU SX SY TC TK UA UM VE VG VI").split(" "));
const unknown=Object.freeze({reason:"region_unknown"});

function regionIssue(getClientIP,countryOf) {
  try {
    const ip=publicAddress(getClientIP?.());
    if (!ip) return unknown;
    const code=(countryOf || require("./ip-country").countryOf)(ip);
    if (require("./openai-countries").isSupportedCountry(code)) return null;
    const region=typeof code==="string" && /^[A-Za-z]{2}$/.test(code) && code.toUpperCase();
    return identifiable.has(region) ? {reason:"region_unsupported",region} : unknown;
  } catch {
    // A missing database, invalid address or SDK failure disables GPT only.
    return unknown;
  }
}

const supportedCaller=(getClientIP,countryOf)=>regionIssue(getClientIP,countryOf)===null;
module.exports={callerAddress,supportedCaller,regionIssue};
