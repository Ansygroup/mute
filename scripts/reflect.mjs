#!/usr/bin/env node
// Self-critique for drafts: run mechanical checks on a text and list what to
// Fix, then revise and re-check. Idea adapted from the MIT-licensed Reflexion
// Project (https://github.com/noahshinn/reflexion, 3.4k+ stars); the checks
// Here are a small dependency-free implementation, not copied code.
// Usage:
//   Check:  reflect.mjs check --file draft.txt [--min-words N] [--json]
//   Rubric: reflect.mjs rubric [--json]
import { readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];

const RUBRIC = [
  { id: "has-heading", ar: "Has a clear heading", test: (t) => /^#{1,3}\s|\S.*\n=+|^【.+】/m.test(t) || t.split("\n")[0].trim().length > 0 && t.split("\n")[0].trim().length <= 80 },
  { id: "min-words", ar: "Length is sufficient", test: (t, o) => t.split(/\s+/).filter(Boolean).length >= (Number(o["--min-words"]) || 50) },
  { id: "has-sources", ar: "Has at least one source or reference", test: (t) => /https?:\/\/|المصدر|source:/i.test(t) },
  { id: "no-filler", ar: "No filler", test: (t) => !/بشكل كبير|في الحقيقة،|جدًا جدًا|very very|basically/i.test(t) },
  { id: "short-paragraphs", ar: "Paragraphs are short", test: (t) => Math.max(...t.split(/\n{2,}/).map((p) => p.length)) <= 1200 },
];

if (cmd === "rubric") {
  const list = RUBRIC.map(({ id, ar }) => ({ id, ar }));
  if (argv.includes("--json")) { console.log(JSON.stringify(list, null, 2)); process.exit(0); }
  for (const r of list) console.log(`- ${r.ar}`);
} else if (cmd === "check") {
  const file = opts["--file"];
  if (!file) { console.error('usage: check --file draft.txt [--min-words N] [--json]'); process.exit(1); }
  const text = readFileSync(file, "utf8");
  const results = RUBRIC.map((r) => ({ id: r.id, ar: r.ar, pass: r.test(text, opts) }));
  const failed = results.filter((r) => !r.pass);
  if (argv.includes("--json")) { console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2)); process.exit(0); }
  if (failed.length === 0) { console.log("Draft passed all checks ✓"); process.exit(0); }
  console.log("Needs edits:");
  for (const f of failed) console.log(`- ${f.ar}`);
  process.exit(1);
} else {
  console.error("commands: check | rubric");
  process.exit(1);
}
