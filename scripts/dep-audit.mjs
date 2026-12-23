#!/usr/bin/env node
// Dependency audit for a light Mute: count prod deps, size node_modules,
// Flag known heavy packages as lazy-load candidates. Usage:
//   Usage: dep-audit.mjs [--root DIR] [--count-budget N] [--size-budget-mb M]
// Defaults: root=. count budget=MUTE_DEP_COUNT_BUDGET size budget=MUTE_DEP_SIZE_MB_BUDGET
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
let root = '.';
let countBudget = process.env.MUTE_DEP_COUNT_BUDGET
  ? Number(process.env.MUTE_DEP_COUNT_BUDGET)
  : null;
let sizeBudget = process.env.MUTE_DEP_SIZE_MB_BUDGET
  ? Number(process.env.MUTE_DEP_SIZE_MB_BUDGET)
  : null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--root') root = args[++i];
  if (args[i] === '--count-budget') countBudget = Number(args[++i]);
  if (args[i] === '--size-budget-mb') sizeBudget = Number(args[++i]);
}
const HEAVY = [
  '@huggingface/transformers',
  'playwright',
  'playwright-core',
  'agent-browser',
  'puppeteer',
  'sharp',
  'electron',
  'ffmpeg-static',
  '@whiskeysockets/baileys',
  'onnxruntime-node',
  'onnxruntime-web',
  'typescript',
];

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies || {});
console.log(`dependencies=${deps.length}`);

let fail = 0;
if (countBudget !== null && deps.length > countBudget) {
  console.error(`dep-audit FAIL: ${deps.length} deps > budget ${countBudget}`);
  fail = 1;
}
const heavy = deps.filter((d) => HEAVY.includes(d));
if (heavy.length) console.log(`heavy deps (lazy-load candidates): ${heavy.join(', ')}`);

const nm = join(root, 'node_modules');
if (existsSync(nm)) {
  const sizeOf = (p) => {
    let s = 0;
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name);
      try {
        s += e.isDirectory() ? sizeOf(f) : statSync(f).size;
      } catch {}
    }
    return s;
  };
  const rows = [];
  for (const e of readdirSync(nm, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const base = join(nm, e.name);
    if (e.name.startsWith('@')) {
      for (const s of readdirSync(base)) rows.push([`${e.name}/${s}`, sizeOf(join(base, s))]);
    } else rows.push([e.name, sizeOf(base)]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((t, r) => t + r[1], 0);
  console.log(
    `node_modules=${(total / 1048576).toFixed(0)}MB top5: ${rows
      .slice(0, 5)
      .map((r) => `${r[0]} ${(r[1] / 1048576).toFixed(0)}MB`)
      .join(', ')}`,
  );
  if (sizeBudget !== null && total / 1048576 > sizeBudget) {
    console.error(`dep-audit FAIL: ${(total / 1048576).toFixed(0)}MB > budget ${sizeBudget}MB`);
    fail = 1;
  }
} else {
  console.log('node_modules absent; size check skipped');
}
if (fail) process.exit(1);
console.log('dep-audit OK');
