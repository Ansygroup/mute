#!/usr/bin/env node
// Check links in markdown/HTML files: extract URLs and report broken ones.
// Idea adapted from lychee (Apache-2.0, https://github.com/lycheeverse/lychee,
// 4k+ stars); the scanner here is a small dependency-free implementation.
// Usage:
//   Scan:  link-check.mjs scan --dir DIR [--json]
//   Check: link-check.mjs check --dir DIR [--status-map FILE] [--json]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];
const dir = opts["--dir"];
if (!dir) { console.error("usage: scan|check --dir DIR [--status-map FILE] [--json]"); process.exit(1); }

const walk = (d, out = []) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if ([".md", ".html"].includes(extname(p))) out.push(p);
  }
  return out;
};
const links = new Map();
for (const f of walk(dir)) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/https?:\/\/[^\s)"'\]]+/g)) {
    const url = m[0].replace(/[.,;]+$/, "");
    if (!links.has(url)) links.set(url, []);
    links.get(url).push(f);
  }
}

if (cmd === "scan") {
  if (argv.includes("--json")) { console.log(JSON.stringify(Object.fromEntries(links), null, 2)); process.exit(0); }
  console.log(`${links.size} links`);
  for (const [url, files] of links) console.log(`${url} (${files.length})`);
} else if (cmd === "check") {
  let statusMap = null;
  if (opts["--status-map"]) statusMap = JSON.parse(readFileSync(opts["--status-map"], "utf8"));
  const results = [];
  for (const [url, files] of links) {
    let status;
    if (statusMap) {
      status = statusMap[url] ?? 0;
    } else {
      try {
        const res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10000) });
        status = res.status;
      } catch {
        status = 0;
      }
    }
    results.push({ url, status, ok: status >= 200 && status < 400, files: files.length });
  }
  const broken = results.filter((r) => !r.ok);
  if (argv.includes("--json")) { console.log(JSON.stringify({ total: results.length, broken }, null, 2)); process.exit(0); }
  if (broken.length === 0) { console.log(`All links OK (${results.length}) ✓`); process.exit(0); }
  console.log(`Broken links (${broken.length}/${results.length}):`);
  for (const b of broken) console.log(`- ${b.url} (HTTP ${b.status})`);
  process.exit(1);
} else {
  console.error("commands: scan | check");
  process.exit(1);
}
