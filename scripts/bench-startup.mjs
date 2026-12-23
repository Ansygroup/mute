#!/usr/bin/env node
// Cold-start benchmark: time a command over N runs. Usage:
//   Usage: bench-startup.mjs [--runs N] [--budget-ms M] -- cmd [args...]
// Exits 1 if the median exceeds the budget (default env MUTE_START_BUDGET_MS).
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
let runs = 5;
let budget = process.env.MUTE_START_BUDGET_MS ? Number(process.env.MUTE_START_BUDGET_MS) : null;
const sep = args.indexOf('--');
if (sep === -1) {
  console.error('usage: bench-startup.mjs [--runs N] [--budget-ms M] -- cmd [args...]');
  process.exit(2);
}
for (let i = 0; i < sep; i++) {
  if (args[i] === '--runs') runs = Number(args[++i]);
  if (args[i] === '--budget-ms') budget = Number(args[++i]);
}
const cmd = args.slice(sep + 1);
if (!cmd.length) {
  console.error('no command given');
  process.exit(2);
}

const times = [];
for (let i = 0; i < runs; i++) {
  const t0 = performance.now();
  const r = spawnSync(cmd[0], cmd.slice(1), { stdio: 'ignore' });
  times.push(performance.now() - t0);
  if (r.status !== 0) {
    console.error(`run ${i + 1}: exit ${r.status}`);
    process.exit(1);
  }
}
times.sort((a, b) => a - b);
const median = times[Math.floor(times.length / 2)];
console.log(
  `runs=${runs} min=${times[0].toFixed(0)}ms median=${median.toFixed(0)}ms max=${times[times.length - 1].toFixed(0)}ms cmd=${cmd.join(' ')}`,
);
if (budget !== null && median > budget) {
  console.error(`bench FAIL: median ${median.toFixed(0)}ms > budget ${budget}ms`);
  process.exit(1);
}
console.log('bench OK');
