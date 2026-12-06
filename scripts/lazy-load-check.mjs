#!/usr/bin/env node
// Lazy-load check: heavy deps must not be statically imported in src/ entry code.
// Usage: lazy-load-check.mjs [--root DIR] [--src DIR]
// Exits 1 if a heavy dep is imported with a static `import ... from "<dep>"`.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const args = process.argv.slice(2);
let root = ".";
let srcDir = "src";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--root") root = args[++i];
  if (args[i] === "--src") srcDir = args[++i];
}
const HEAVY = ["@huggingface/transformers", "playwright", "playwright-core", "puppeteer", "sharp", "electron", "ffmpeg-static", "@whiskeysockets/baileys", "onnxruntime-node", "onnxruntime-web", "agent-browser", "typescript"];

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const heavy = Object.keys(pkg.dependencies || {}).filter((d) => HEAVY.includes(d));
if (!heavy.length) { console.log("lazy-load OK (no heavy deps declared)"); process.exit(0); }

const files = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if ([".ts", ".tsx", ".js", ".mjs"].includes(extname(e.name))) files.push(f);
  }
};
const base = join(root, srcDir);
if (existsSync(base)) walk(base);

let fail = 0;
for (const f of files) {
  const lines = readFileSync(f, "utf8").split("\n");
  for (const dep of heavy) {
    const re = new RegExp(`^\\s*import\\s+(?!\\()[^'"]*["']${dep.replace(/[/@]/g, "\\$&")}(/[^"']*)?["']`);
    lines.forEach((line, idx) => {
      if (!re.test(line)) return;
      // A `lazy-load-ok: <reason>` comment on the import line or just above waives it.
      const context = lines.slice(Math.max(0, idx - 2), idx + 1).join("\n");
      if (context.includes("lazy-load-ok")) return;
      console.error(`lazy-load FAIL: ${f}:${idx + 1} statically imports ${dep}`);
      fail = 1;
    });
  }
}
if (fail) process.exit(1);
console.log(`lazy-load OK (${files.length} files scanned, ${heavy.length} heavy deps must stay dynamic)`);
