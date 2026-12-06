#!/usr/bin/env node
// Automated checks for the premium website-design standard (Muse's design
// Prompt): file-size budgets, footer and demo label, alt text, viewport meta,
// Reduced-motion rule, no lorem ipsum. Usage:
//   Check: design-check.mjs check --dir site/ [--json]
//   Rules: design-check.mjs rules [--json]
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

const walk = (dir, out = []) => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};
const sizeOf = (files, exts) => files.filter((f) => exts.includes(extname(f))).reduce((n, f) => n + statSync(f).size, 0);

const RULES = [
  { id: "total-budget", ar: "Page under 1MB", test: (d) => sizeOf(d.files, [".html", ".css", ".js", ".webp", ".avif", ".png", ".jpg", ".svg"]) < 1024 * 1024 },
  { id: "css-budget", ar: "CSS under 60KB", test: (d) => sizeOf(d.files, [".css"]) < 60 * 1024 },
  { id: "js-budget", ar: "JS under 50KB", test: (d) => sizeOf(d.files, [".js"]) < 50 * 1024 },
  { id: "footer", ar: "Has a footer", test: (d) => /<footer[\s>]/i.test(d.html) },
  { id: "demo-label", ar: "Demo data labeled (Sample / 555)", test: (d) => /sample|555-01/i.test(d.html) },
  { id: "no-lorem", ar: "No lorem ipsum text", test: (d) => !/lorem ipsum/i.test(d.html) },
  { id: "img-alt", ar: "All images have alt", test: (d) => !(/<img(?![^>]*\balt=)[^>]*>/i.test(d.html)) },
  { id: "viewport", ar: "Has viewport meta", test: (d) => /<meta[^>]+name=["']viewport["']/i.test(d.html) },
  { id: "reduced-motion", ar: "Respects prefers-reduced-motion", test: (d) => /prefers-reduced-motion/i.test(d.css) },
];

if (cmd === "rules") {
  const list = RULES.map(({ id, ar }) => ({ id, ar }));
  if (argv.includes("--json")) { console.log(JSON.stringify(list, null, 2)); process.exit(0); }
  for (const r of list) console.log(`- ${r.ar}`);
} else if (cmd === "check") {
  const dir = opts["--dir"];
  if (!dir) { console.error('usage: check --dir site/ [--json]'); process.exit(1); }
  const files = walk(dir);
  const html = files.filter((f) => extname(f) === ".html").map((f) => readFileSync(f, "utf8")).join("\n");
  const css = files.filter((f) => extname(f) === ".css").map((f) => readFileSync(f, "utf8")).join("\n");
  const data = { files, html, css };
  const results = RULES.map((r) => ({ id: r.id, ar: r.ar, pass: r.test(data) }));
  const failed = results.filter((r) => !r.pass);
  if (argv.includes("--json")) { console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2)); process.exit(0); }
  if (failed.length === 0) { console.log("Site passed all design checks ✓"); process.exit(0); }
  console.log("Needs fixes:");
  for (const f of failed) console.log(`- ${f.ar}`);
  process.exit(1);
} else {
  console.error("commands: check | rules");
  process.exit(1);
}
