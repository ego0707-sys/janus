"use strict";

// IP Geolocation by DB-IP https://db-ip.com (CC BY 4.0). Converted offline
// by scripts/build-ip-country.py. No network access, IP logging or IP cache.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { gunzipSync } = require("node:zlib");
const { createHash } = require("node:crypto");
const { isIP, BlockList } = require("node:net");

// Conservative exclusions from IANA's IPv4 and IPv6 special-purpose registries.
// Some non-routable blocks have country codes in geolocation databases.
const reserved = new BlockList();
for (const cidr of [
  "0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16","172.16.0.0/12",
  "192.0.0.0/24","192.0.2.0/24","192.31.196.0/24","192.52.193.0/24","192.88.99.0/24",
  "192.168.0.0/16","192.175.48.0/24","198.18.0.0/15","198.51.100.0/24","203.0.113.0/24",
  "224.0.0.0/3","2001::/23","2001:db8::/32","2002::/16","2620:4f:8000::/48","3fff::/20"
]) {
  const [address,bits] = cidr.split("/");
  reserved.addSubnet(address, Number(bits), address.includes(":") ? "ipv6" : "ipv4");
}

const mapped = Buffer.from("00000000000000000000ffff","hex");
function addressBytes(ip) {
  if (typeof ip !== "string" || ip.length > 45 || ip.includes("%")) return;
  const version = isIP(ip);
  if (!version) return;
  if (version === 4) return reserved.check(ip) ? undefined : Buffer.from(ip.split(".").map(Number));

  // WHATWG parsing canonicalizes dotted tails to hex words. The input has
  // already passed isIP, excluding hostnames, ports and forwarded lists.
  const hex = new URL("http://[" + ip + "]/").hostname.slice(1,-1);
  const [head,tail] = hex.split("::").map(s => s ? s.split(":") : []);
  const bytes = Buffer.alloc(16);
  head.forEach((word,i) => bytes.writeUInt16BE(parseInt(word,16),2*i));
  tail?.forEach((word,i) => bytes.writeUInt16BE(parseInt(word,16),16-2*(tail.length-i)));
  if (bytes.subarray(0,12).equals(mapped)) {
    const v4 = bytes.subarray(12);
    return reserved.check(v4.join(".")) ? undefined : v4;
  }
  // IANA currently allocates IPv6 global unicast addresses from 2000::/3.
  if ((bytes[0] & 0xe0) !== 0x20 || reserved.check(ip,"ipv6")) return;
  return bytes;
}

const maxAge = 120 * 86400000;
let table;
function readTable() {
  const data = gunzipSync(readFileSync(join(__dirname,"ip-country.bin.gz")), {maxOutputLength:24*1024*1024});
  const start = data.indexOf(10) + 1;
  if (start < 2 || start > 2048) return;
  const {version,release,v4,v6} = JSON.parse(data.toString("utf8",0,start));
  if (version !== 1 || typeof release !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(release) ||
      !Number.isSafeInteger(v4) || v4 < 1 || !Number.isSafeInteger(v6) || v6 < 1 ||
      start + 6*v4 + 18*v6 + 32 !== data.length) return;
  const digest = createHash("sha256").update(data.subarray(0,-32)).digest();
  if (!digest.equals(data.subarray(-32))) return;
  return {data,start,v4,v6,released:Date.parse(release + "-01T00:00:00Z")};
}

// The worker's deployed bundle is immutable. Validate once per instance, but
// check the release age on every request, including warm instances.
function countryOf(ip) {
  try {
    const key = addressBytes(ip);
    if (!key || table === null) return;
    if (!table) {
      table = null;
      table = readTable() || null;
    }
    if (!table) return;
    const age = Date.now() - table.released;
    if (!(age >= 0 && age < maxAge)) return;
    const {data,v4,v6,start} = table;
    const base = key.length === 4 ? start : start + v4*6;
    const stride = key.length + 2;
    let lo = 0, hi = key.length === 4 ? v4 : v6;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, off = base + mid*stride;
      if (key.compare(data,off,off+key.length) < 0) hi = mid;
      else lo = mid + 1;
    }
    if (!lo) return;
    const end = base + lo*stride;
    const code = data.toString("latin1",end-2,end);
    if (/^[A-Z]{2}$/.test(code) && code !== "ZZ" && code !== "XK") return code;
  } catch {
    // Corrupt, unreadable or absent bundle. No provider is authorized here.
    return undefined;
  }
}

module.exports = {countryOf};
