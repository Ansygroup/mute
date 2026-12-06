#!/usr/bin/env node
// Ranked keyword search over local text/markdown files (TF-IDF scoring).
// Idea adapted from lunr.js (MIT, https://github.com/olivernn/lunr.js, 9k+
// Stars); the indexer here is a small dependency-free implementation.
// Usage: doc-search.mjs --dir DIR "query" [--json]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const dir = opts["--dir"];
const query = args[0];
if (!dir || !query) { console.error('usage: doc-search.mjs --dir DIR "query" [--json]'); process.exit(1); }

const files = readdirSync(dir).filter((f) => [".md", ".txt"].includes(extname(f)));
if (files.length === 0) { console.error("no .md/.txt files in dir"); process.exit(1); }
const norm = (t) => t.replace(/^[\u0644\u0648\u0628]?\u0627\u0644/u, "");
const tokenize = (t) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).map(norm).filter((t) => t.length > 0);
const docs = files.map((f) => ({ file: f, text: readFileSync(join(dir, f), "utf8") }));
for (const d of docs) d.tokens = tokenize(d.text);
const df = {};
for (const d of docs) for (const t of new Set(d.tokens)) df[t] = (df[t] || 0) + 1;
const qTokens = tokenize(query);
const scored = docs.map((d) => {
  let score = 0;
  for (const q of qTokens) {
    const tf = d.tokens.filter((t) => t === q).length;
    if (tf > 0) score += tf * Math.log(1 + docs.length / (df[q] || 1));
  }
  return { file: d.file, score, text: d.text };
}).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);

if (argv.includes("--json")) { console.log(JSON.stringify(scored.map(({ file, score }) => ({ file, score: Number(score.toFixed(2)) })), null, 2)); process.exit(0); }
if (scored.length === 0) { console.log("No results"); process.exit(0); }
for (const r of scored) {
  const i = r.text.toLowerCase().indexOf(qTokens[0]);
  const snippet = r.text.slice(Math.max(0, i - 30), i + 50).replace(/\n/g, " ");
  console.log(`${r.file} (${r.score.toFixed(1)}): …${snippet}…`);
}
