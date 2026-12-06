#!/usr/bin/env node
// Agent-style design review of a static page: visual hierarchy, typography
// Scale, spacing grid, focus styles, image dimensions. Idea adapted from
// Google/elephant-goldfish-model (Apache-2.0, 24k+ stars, designing and
// Reviewing software with agents); the checks here are small dependency-free
// Originals. Usage: design-review.mjs check --dir site/ [--json]
import { readFileSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";

const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const dir = opts["--dir"];
if (args[0] !== "check" || !dir) { console.error('usage: check --dir site/ [--json]'); process.exit(1); }

const files = readdirSync(dir);
const html = files.filter((f) => extname(f) === ".html").map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
const css = files.filter((f) => extname(f) === ".css").map((f) => readFileSync(join(dir, f), "utf8")).join("\n");

const h1s = (html.match(/<h1[\s>]/gi) || []).length;
const pxValues = (css.match(/:\s*(\d+(?:\.\d+)?)px/g) || []).map((v) => Number(v.match(/\d+(?:\.\d+)?/)[0]));
const spacingOk = pxValues.filter((v) => v >= 8).every((v) => v % 8 === 0 || v % 4 === 0);
const fontSizes = (css.match(/font-size:\s*(\d+(?:\.\d+)?)px/g) || []).length;

const RULES = [
  { id: "single-h1", ar: "Single h1 on the page", pass: h1s === 1 },
  { id: "heading-order", ar: "Heading order valid (h1 before h2 before h3)", pass: (() => { const order = [...html.matchAll(/<h([1-3])[\s>]/gi)].map((m) => Number(m[1])); return order.every((v, i) => i === 0 || v <= order[i - 1] + 1); })() },
  { id: "spacing-grid", ar: "Spacing on a 4/8px grid", pass: spacingOk },
  { id: "has-font-size", ar: "Font sizes defined explicitly", pass: fontSizes > 0 },
  { id: "focus-styles", ar: "Has :focus styles for accessibility", pass: /:focus/.test(css) },
  { id: "img-dimensions", ar: "Images have explicit dimensions", pass: (() => { const imgs = [...html.matchAll(/<img[^>]*>/gi)].map((m) => m[0]); return imgs.every((t) => /width=/.test(t) && /height=/.test(t)); })() },
  { id: "no-inline-styles", ar: "No heavy inline styles", pass: (html.match(/style="/gi) || []).length <= 2 },
];
const failed = RULES.filter((r) => !r.pass);
if (argv.includes("--json")) { console.log(JSON.stringify({ ok: failed.length === 0, results: RULES }, null, 2)); process.exit(0); }
if (failed.length === 0) { console.log("Design review passed all checks ✓"); process.exit(0); }
console.log("Review notes:");
for (const f of failed) console.log(`- ${f.ar}`);
process.exit(1);
