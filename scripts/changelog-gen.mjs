#!/usr/bin/env node
// Generate a changelog from git history, grouped by change type. Idea adapted
// From conventional-changelog (ISC, https://github.com/conventional-changelog/conventional-changelog,
// 8k+ stars); the parser here is a small dependency-free implementation.
// Usage:
//   Git:   changelog-gen.mjs [--since REF] [--json]
//   File:  changelog-gen.mjs --file LOGFILE [--json]   (offline: one "hash subject" per line)
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
}

let lines;
if (opts["--file"]) {
  lines = readFileSync(opts["--file"], "utf8").trim().split("\n");
} else {
  const since = opts["--since"];
  if (since && !/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(since)) throw new Error("Invalid --since ref.");
  const range = since ? `${since}..HEAD` : "HEAD";
  lines = execFileSync("git", ["log", "--oneline", range], { encoding: "utf8" }).trim().split("\n");
}
const GROUPS = [["feat", "Features"], ["fix", "Fixes"], ["docs", "Docs"], ["test", "Tests"], ["perf", "Performance"], ["chore", "Chore"]];
const groups = Object.fromEntries(GROUPS.map(([k]) => [k, []]));
groups.other = [];
for (const line of lines) {
  const m = line.match(/^[0-9a-f]+ (\w+)(?:\(.+?\))?!?: (.+)$/i);
  if (m && groups[m[1].toLowerCase()]) groups[m[1].toLowerCase()].push(m[2]);
  else groups.other.push(line.replace(/^[0-9a-f]+ /, ""));
}
const out = [];
if (argv.includes("--json")) { console.log(JSON.stringify(groups, null, 2)); process.exit(0); }
for (const [key, ar] of GROUPS) {
  if (groups[key].length === 0) continue;
  out.push(`## ${ar}`);
  for (const item of groups[key]) out.push(`- ${item}`);
}
if (groups.other.length > 0) {
  out.push("## Other");
  for (const item of groups.other) out.push(`- ${item}`);
}
console.log(out.join("\n") || "No changes");
