#!/usr/bin/env node
// Lead Opportunity Score (0-100) for prospect businesses, with classification.
// Scoring model from the owner's NEXORA spec; outreach idea inspired by
// Sellbird (AGPL-3.0, ideas only — no code copied). Dependency-free.
// Usage:
//   Score: lead-score.mjs score --outdated 1 --mobile 0.5 --seo 1 --services 1 --conversion 0.8 --contact 1 [--json]
//   Each factor is 0..1; weights: outdated 20, mobile 15, seo 20, services 15, conversion 20, contact 10.
const argv = process.argv.slice(2);
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}

const WEIGHTS = [
  ["outdated", 20, "Outdated website or weak design"],
  ["mobile", 15, "Poor mobile experience"],
  ["seo", 20, "Weak SEO and local visibility"],
  ["services", 15, "Profitable, sellable services"],
  ["conversion", 20, "Missing site or weak conversion"],
  ["contact", 10, "Contact info available"],
];
const classify = (s) => s >= 80 ? "High-potential lead" : s >= 60 ? "Medium-potential lead" : s >= 40 ? "Needs nurturing" : "Low priority";

if (args[0] !== "score") { console.error("usage: score --outdated 0..1 --mobile 0..1 --seo 0..1 --services 0..1 --conversion 0..1 --contact 0..1 [--json]"); process.exit(1); }
const breakdown = WEIGHTS.map(([key, weight, ar]) => {
  const v = Math.max(0, Math.min(1, Number(opts[`--${key}`]) || 0));
  return { factor: key, ar, weight, value: v, points: Math.round(v * weight) };
});
const total = breakdown.reduce((n, b) => n + b.points, 0);
const result = { score: total, class: classify(total), breakdown };
if (argv.includes("--json")) { console.log(JSON.stringify(result, null, 2)); process.exit(0); }
console.log(`Score: ${total}/100 — ${result.class}`);
for (const b of breakdown) console.log(`- ${b.ar}: ${b.points}/${b.weight}`);
console.log("Note: a weak website does not mean readiness to buy — the score is for ranking only.");
