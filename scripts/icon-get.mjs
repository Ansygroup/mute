#!/usr/bin/env node
// Fetch lucide icons (ISC license, https://github.com/lucide-icons/lucide,
// 26k+ stars) as SVG files for landing pages built to the design standard.
// Usage:
//   Get:   icon-get.mjs get heart star --dir assets/icons
//   Local: icon-get.mjs get heart --from-dir DIR --dir OUT (copy instead of fetch)
//   Check: icon-get.mjs check --dir assets/icons [--json]
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];
const NAMES = /^[a-z0-9-]+$/;

if (cmd === "get") {
  const names = args.slice(1);
  const dir = opts["--dir"] || "assets/icons";
  const fromDir = opts["--from-dir"];
  if (names.length === 0) { console.error('usage: get <icon>... [--dir DIR] [--from-dir DIR]'); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  for (const name of names) {
    if (!NAMES.test(name)) { console.error(`bad icon name: ${name}`); process.exit(1); }
    let svg;
    if (fromDir) {
      svg = readFileSync(join(fromDir, `${name}.svg`), "utf8");
    } else {
      const res = await fetch(`https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/${name}.svg`);
      if (!res.ok) { console.error(`icon not found: ${name} (HTTP ${res.status})`); process.exit(1); }
      svg = await res.text();
    }
    if (!svg.trimStart().startsWith("<svg")) { console.error(`not an SVG: ${name}`); process.exit(1); }
    writeFileSync(join(dir, `${name}.svg`), svg);
    console.log(`Downloaded ${name}.svg to ${dir}`);
  }
  console.log("Icons from lucide, ISC license (lucide.dev) — credit them in LICENSES.md");
} else if (cmd === "check") {
  const dir = opts["--dir"] || "assets/icons";
  const files = readdirSync(dir).filter((f) => f.endsWith(".svg"));
  if (argv.includes("--json")) { console.log(JSON.stringify({ count: files.length, icons: files }, null, 2)); process.exit(0); }
  console.log(`${files.length} icons in ${dir}`);
  for (const f of files) console.log(`- ${f}`);
} else {
  console.error("commands: get | check");
  process.exit(1);
}
