#!/usr/bin/env node
// Web bundle budget: size the built web bundle (dist/) and fail over budget.
// Usage: web-budget.mjs [--root DIR] [--dist DIR] [--budget-mb M]
// Default budget: MUTE_WEB_BUDGET_MB env or perf-budgets.json webDistMB or 15.
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let dir = join(root, 'dist');
let budget = process.env.MUTE_WEB_BUDGET_MB ? Number(process.env.MUTE_WEB_BUDGET_MB) : null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--root') dir = join(args[++i], 'dist');
  if (args[i] === '--dist') dir = args[++i];
  if (args[i] === '--budget-mb') budget = Number(args[++i]);
}
if (budget === null && existsSync(join(root, 'perf-budgets.json'))) {
  const b = JSON.parse(readFileSync(join(root, 'perf-budgets.json'), 'utf8'));
  if (b.webDistMB) budget = b.webDistMB;
}
if (budget === null) budget = 15;
if (!existsSync(dir)) {
  console.error(`web-budget: ${dir} missing; run the web build first`);
  process.exit(2);
}

const sizeOf = (p) => {
  const st = statSync(p);
  if (!st.isDirectory()) return st.size;
  let s = 0;
  for (const e of readdirSync(p, { withFileTypes: true })) s += sizeOf(join(p, e.name));
  return s;
};
// The build writes into dist/web, so listing dist/assets named nothing and the report's most useful
// line, the biggest files, came out empty on every real build. Walk whatever the build produced.
const rows = [];
const walk = (path) => {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) walk(child);
    else rows.push([relative(dir, child), statSync(child).size]);
  }
};
walk(dir);
rows.sort((a, b) => b[1] - a[1]);
const total = sizeOf(dir);
console.log(
  `web dist=${(total / 1048576).toFixed(1)}MB top3: ${rows
    .slice(0, 3)
    .map((r) => `${r[0]} ${(r[1] / 1048576).toFixed(1)}MB`)
    .join(', ')}`,
);
if (total / 1048576 > budget) {
  console.error(`web-budget FAIL: ${(total / 1048576).toFixed(1)}MB > budget ${budget}MB`);
  process.exit(1);
}
console.log('web-budget OK');
