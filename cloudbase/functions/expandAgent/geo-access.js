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

// CloudBase supplies TCB_SOURCE_IP via the invocation context and getClientIP().
// Both can be absent. Never infer location from an event, header or SCF region.
function callerAddress(runtime,auth) {
  const sdk=auth.getClientIP?.();
  const ips=[runtime.TCB_SOURCE_IP,sdk].filter(ip=>ip!=null && ip!=="").map(publicAddress);
  return ips.length && ips.every(ip=>ip && ip===ips[0]) ? ips[0] : undefined;
}

function supportedCaller(getClientIP,countryOf) {
  try {
    const ip=publicAddress(getClientIP?.());
    if (!ip) return false;
    const code=(countryOf || require("./ip-country").countryOf)(ip);
    return require("./openai-countries").isSupportedCountry(code);
  } catch {
    // A missing database, invalid address or SDK failure disables GPT only.
    return false;
  }
}

module.exports={callerAddress,supportedCaller};
