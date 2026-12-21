"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { gzipSync, gunzipSync } = require("node:zlib");
const { spawnSync } = require("node:child_process");

// Synthetic full-space ranges. The broad rows deliberately assign codes to
// private and documentation addresses, which must still be rejected.
const rows = [
  "0.0.0.0,8.8.8.7,AU",
  "8.8.8.8,8.8.8.8,US",
  "8.8.8.9,8.8.8.255,ZZ",
  "8.8.9.0,255.255.255.255,CN",
  "::,2400:ffff:ffff:ffff:ffff:ffff:ffff:ffff,JP",
  "2401::,2401::ffff,SG",
  "2401::1:0,ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff,HK"
];
const month = new Date().toISOString().slice(0,7);
const released = Date.parse(month + "-01T00:00:00Z");

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),"janus-country-"));
  const src = join(dir,"dbip-country-lite-" + month + ".csv.gz");
  const out = join(dir,"ip-country.bin.gz");
  const script = join(dir,"ip-country.js");
  copyFileSync(require.resolve("../functions/expandAgent/ip-country"),script);
  t.after(() => { delete require.cache[script]; rmSync(dir,{recursive:true,force:true}); });
  function build(lines = rows, checksum) {
    const csv = lines.join("\n") + "\n";
    writeFileSync(src,gzipSync(csv));
    return spawnSync("python3",[join(__dirname,"../scripts/build-ip-country.py"),src,
      "--sha1",checksum || createHash("sha1").update(csv).digest("hex"),
      "--records",String(lines.length)],{encoding:"utf8"});
  }
  const result = build();
  assert.equal(result.status,0,result.stderr);
  function load() {
    delete require.cache[script];
    return require(script).countryOf;
  }
  return {build,load,out};
}

test("lookup includes both range boundaries, exact IPv6 low bits, IPv4-mapped forms and unknown rows", t => {
  const lookup = fixture(t).load();
  for (const [ip,code] of [
    ["8.8.8.7","AU"],["8.8.8.8","US"],["8.8.8.9",undefined],["8.8.8.255",undefined],["8.8.9.0","CN"],
    ["::ffff:8.8.8.8","US"],["0:0:0:0:0:FFFF:0808:0808","US"],
    ["2400:ffff:ffff:ffff:ffff:ffff:ffff:ffff","JP"],["2401::","SG"],
    ["2401::ffff","SG"],["2401:0:0:0:0:0:1:0","HK"]
  ]) assert.equal(lookup(ip),code,ip);
});

test("invalid, ambiguous and special-use addresses fail closed even when a source range covers them", t => {
  const lookup = fixture(t).load();
  for (const ip of [
    undefined,null,{},["8.8.8.8"],123,"8.8.8.8:443","8.8.8.8,9.9.9.9","8.8.8.8\n"," 8.8.8.8","08.8.8.8",
    "0.0.0.0","10.0.0.1","100.64.0.1","127.0.0.1","169.254.1.2","172.31.255.255","192.168.0.1",
    "198.18.1.2","198.51.100.1","203.0.113.1","224.0.0.1","255.255.255.255",
    "::","::1","::8.8.8.8","::ffff:10.0.0.1","::ffff:c000:0201","[2401::1]","2401::1%en0",
    "64:ff9b::808:808","2001::1","2001:db8::1","2002::1","3fff::1","fd00::1","fe80::1","ff02::1"
  ]) assert.equal(lookup(ip),undefined,String(ip));
});

test("warm lookups expire 120 days from release and reject future dates", t => {
  const {load} = fixture(t);
  let now = released - 1;
  t.mock.method(Date,"now",()=>now);
  const lookup = load();
  assert.equal(lookup("8.8.8.8"),undefined);
  now = released + 120 * 86400000 - 1;
  assert.equal(lookup("8.8.8.8"),"US");
  now++;
  assert.equal(lookup("8.8.8.8"),undefined);
});

test("missing, truncated or altered data and unknown formats are never used", t => {
  const {out,load} = fixture(t);
  const good = readFileSync(out), bytes = gunzipSync(good);
  bytes[bytes.length-33] ^= 1;
  for (const invalid of [good.subarray(0,-1),gzipSync(bytes),gzipSync('{"version":2}\n')]) {
    writeFileSync(out,invalid);
    assert.equal(load()("8.8.8.8"),undefined);
  }
  rmSync(out);
  assert.equal(load()("8.8.8.8"),undefined);
});

test("a bad checksum, missing interval or absent family cannot replace the previous release", t => {
  const {out,build} = fixture(t);
  const good = readFileSync(out);
  assert.notEqual(build(rows,"0".repeat(40)).status,0);
  assert.notEqual(build(rows.filter((_,i)=>i!==1)).status,0);
  assert.notEqual(build(rows.slice(0,4)).status,0);
  assert.deepEqual(readFileSync(out),good);
});
