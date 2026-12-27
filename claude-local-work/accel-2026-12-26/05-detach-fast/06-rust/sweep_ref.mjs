#!/usr/bin/env node
// Reference implementation of the mute-sweep semantics in Node (the repo
// tooling language), written for comparison/benchmarking only. Same
// contract as sweep_ref.py / the Rust CLI.
import { readdirSync, readFileSync, lstatSync } from "node:fs";
import { join, relative, sep } from "node:path";

const args = process.argv.slice(2);
let root = null;
const patterns = [];
const excludeDirs = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--root") root = args[++i];
  else if (a === "--pattern") patterns.push({ text: args[++i], word: false });
  else if (a === "--word-pattern") patterns.push({ text: args[++i], word: true });
  else if (a === "--exclude-dir") excludeDirs.push(args[++i]);
  else throw new Error(`unknown argument: ${a}`);
}
const isWord = (b) =>
  (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 95;
for (const p of patterns) p.buf = Buffer.from(p.text.toLowerCase(), "ascii");

function countIn(data) {
  const lower = Buffer.from(data.toString("latin1").toLowerCase(), "latin1");
  return patterns.map((p) => {
    let n = 0;
    let i = 0;
    for (;;) {
      const j = lower.indexOf(p.buf, i);
      if (j < 0) break;
      if (p.word) {
        const beforeOk = j === 0 || !isWord(data[j - 1]);
        const after = j + p.buf.length;
        const afterOk = after === data.length || !isWord(data[after]);
        if (!beforeOk || !afterOk) {
          i = j + 1;
          continue;
        }
      }
      n++;
      i = j + p.buf.length;
    }
    return n;
  });
}

const hits = [];
let scanned = 0,
  binary = 0,
  symlinks = 0;
function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const meta = lstatSync(path);
    if (meta.isSymbolicLink()) {
      symlinks++;
      continue;
    }
    if (meta.isDirectory()) {
      if (!excludeDirs.includes(name)) walk(path);
    } else if (meta.isFile()) {
      const data = readFileSync(path);
      if (data.subarray(0, 8000).includes(0)) {
        binary++;
        continue;
      }
      scanned++;
      const counts = countIn(data);
      if (counts.some((c) => c > 0)) {
        hits.push({ path: relative(root, path).split(sep).join("/"), counts });
      }
    }
  }
}
walk(root);
hits.sort((a, b) => (a.path < b.path ? -1 : 1));
const totals = patterns.map((_, i) => hits.reduce((s, h) => s + h.counts[i], 0));
process.stdout.write(
  JSON.stringify({
    patterns: patterns.map((p, i) => ({ text: p.text, word: p.word, total: totals[i] })),
    files_scanned: scanned,
    binary_skipped: binary,
    symlinks_skipped: symlinks,
    files: hits,
  }) + "\n",
);
