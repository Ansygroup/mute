#!/usr/bin/env node
// Count lines of code by language in a directory, fully offline.
// Idea adapted from XAMPPRocky/tokei (MIT/Apache-2.0, https://github.com/XAMPPRocky/tokei,
// 15k stars): language-aware line counting. This is a small dependency-free implementation.
// Usage:
//   Run: code-stats.mjs [DIR] [--json]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const argv = process.argv.slice(2);
const root = argv.find((a) => !a.startsWith("--")) ?? ".";
const SKIP = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next", "out"]);
const LANGS = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript",
  ".mjs": "JavaScript", ".cjs": "JavaScript", ".py": "Python", ".sh": "Shell",
  ".md": "Markdown", ".json": "JSON", ".css": "CSS", ".html": "HTML",
  ".yml": "YAML", ".yaml": "YAML", ".go": "Go", ".rs": "Rust",
};

const stats = new Map();
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else {
      const lang = LANGS[extname(entry.name).toLowerCase()];
      if (!lang) continue;
      const lines = readFileSync(path, "utf8").split("\n");
      const blank = lines.filter((l) => l.trim() === "").length;
      const comment = lines.filter((l) => /^\s*(\/\/|#|\/\*|\*)/.test(l)).length;
      const cur = stats.get(lang) ?? { files: 0, lines: 0, blank: 0, comment: 0 };
      cur.files += 1;
      cur.lines += lines.length;
      cur.blank += blank;
      cur.comment += comment;
      stats.set(lang, cur);
    }
  }
}
try {
  if (!statSync(root).isDirectory()) throw new Error("not a directory");
  walk(root);
} catch {
  console.error(`Cannot read directory: ${root}`);
  process.exit(1);
}

const rows = [...stats.entries()].sort((a, b) => b[1].lines - a[1].lines);
const total = rows.reduce((acc, [, s]) => ({ files: acc.files + s.files, lines: acc.lines + s.lines }), { files: 0, lines: 0 });
if (argv.includes("--json")) {
  console.log(JSON.stringify({ total, languages: Object.fromEntries(rows) }, null, 2));
  process.exit(0);
}
console.log(`## Code stats for ${root}`);
for (const [lang, s] of rows)
  console.log(`- ${lang}: ${s.files} files, ${s.lines} lines (${s.comment} comments, ${s.blank} blank)`);
console.log(`- Total: ${total.files} files, ${total.lines} lines`);
