"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {isSupportedCountry} = require("../functions/expandAgent/openai-countries");

test("OpenAI 名单仅接受明确支持的国家和地区，不继承属地或相邻地区资格", () => {
  for (const code of "SG JP US GB KR TW AX CG CD CI PS NR MF SH SS SD VA WF".split(" ")) {
    assert.equal(isSupportedCountry(code), true, code);
    assert.equal(isSupportedCountry(code.toLowerCase()), true, code);
  }
  // Unlisted ISO codes, plus UA because of the subnational exceptions.
  for (const code of "AI AQ AS BQ BV BY CC CK CN CU CW CX EH FK GG GI GS GU HK HM IM IO IR JE KP MO MP MS NF NU PN PR RU SX SY TC TK UA UM VE VG VI".split(" ")) {
    assert.equal(isSupportedCountry(code), false, code);
  }
});

test("OpenAI 2026-12-21 快照有 208 项，国家级可判定为支持的只有 207 项", () => {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let count = 0;
  for (const a of letters) {
    for (const b of letters) {
      const allowed = isSupportedCountry(a + b);
      assert.equal(isSupportedCountry(a + b.toLowerCase()), allowed);
      if (allowed) count++;
    }
  }
  assert.equal(count, 207);
});

test("空值、未知代码、非 ASCII 字符和复合输入一律不放行", () => {
  for (const code of [null, undefined, 1, true, ["US"], {toString: () => "US"}, "", "U", "USA",
    "UK", "AA", "ZZ", "XX", "XK", "EU", "AP", " US", "US ", "US\n", "US\0", "ＵＳ", "Uſ", "ıN",
    "SG,CN", "ap-singapore", "United States of America", "127.0.0.1"]) {
    assert.equal(isSupportedCountry(code), false);
  }
});
