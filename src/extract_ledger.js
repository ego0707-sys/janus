#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = process.argv[2] || "/workspace/radar-patrol/2026-11-28-r11/ledger-r11.canvas.tsx";
const OUT = process.argv[3] || path.join(__dirname, "clues-raw.json");

const text = fs.readFileSync(SRC, "utf8");

function grabConst(name) {
  const m = text.match(new RegExp(`const ${name} = ([^;]+);`));
  if (!m) return null;
  return vm.runInNewContext("(" + m[1] + ")");
}

const startTok = "const CLUES: Clue[] = [";
const start = text.indexOf(startTok);
if (start < 0) throw new Error("CLUES array not found");
// find the matching closing ]; at the top level after the array
let i = start + startTok.length - 1; // at '['
let depth = 0;
let end = -1;
for (; i < text.length; i++) {
  const ch = text[i];
  if (ch === "[") depth++;
  else if (ch === "]") {
    depth--;
    if (depth === 0) {
      end = i + 1;
      break;
    }
  } else if (ch === '"' || ch === "'" || ch === "`") {
    const q = ch;
    i++;
    while (i < text.length) {
      if (text[i] === "\\") { i += 2; continue; }
      if (text[i] === q) break;
      i++;
    }
  }
}
if (end < 0) throw new Error("CLUES array end not found");
const arraySrc = text.slice(start + startTok.length - 1, end);
const clues = vm.runInNewContext("(" + arraySrc + ")");

const meta = {
  source: SRC,
  updatedAt: grabConst("UPDATED_AT"),
  roundLabel: grabConst("ROUND_LABEL"),
  newClues: grabConst("NEW_CLUES"),
  newSamples: grabConst("NEW_SAMPLES"),
  pendingReview: grabConst("PENDING_REVIEW"),
};

const data = { meta, clues };
fs.writeFileSync(OUT, JSON.stringify(data, null, 2), "utf8");
console.log(`wrote ${OUT}: ${clues.length} clues, updated ${meta.updatedAt}`);
