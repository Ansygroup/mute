#!/usr/bin/env node
// One-command perf report for Mute: dependency weight, lazy-load violations,
// And server module-load time, checked against perf-budgets.json when present.
// Usage: perf-report.mjs [--runs N]
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const runs = process.argv.includes('--runs')
  ? Number(process.argv[process.argv.indexOf('--runs') + 1])
  : 2;
const budgets = existsSync(join(root, 'perf-budgets.json'))
  ? JSON.parse(readFileSync(join(root, 'perf-budgets.json'), 'utf8'))
  : {};

const run = (args) => {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
};

console.log('== dep-audit');
const depArgs = [join(root, 'scripts/dep-audit.mjs'), '--root', root];
if (budgets.depCount) depArgs.push('--count-budget', String(budgets.depCount));
if (budgets.depSizeMB) depArgs.push('--size-budget-mb', String(budgets.depSizeMB));
const dep = run(depArgs);
console.log(dep.out);

console.log('== lazy-load');
const lazy = run([join(root, 'scripts/lazy-load-check.mjs'), '--root', root]);
console.log(lazy.out);

console.log('== server load');
const probe = join(tmpdir(), `mute-perf-probe-${process.pid}.mts`);
writeFileSync(probe, `await import(${JSON.stringify(join(root, 'src/server/composition.ts'))});\n`);
const tsx = join(root, 'node_modules/tsx/dist/cli.mjs');
let bench = { code: 0, out: 'skipped (tsx not installed)' };
if (existsSync(tsx)) {
  const benchArgs = [join(root, 'scripts/bench-startup.mjs'), '--runs', String(runs)];
  if (budgets.serverLoadMs) benchArgs.push('--budget-ms', String(budgets.serverLoadMs));
  bench = run([...benchArgs, '--', tsx, probe]);
  console.log(bench.out);
}
rmSync(probe, { force: true });

let web = { code: 0, out: 'skipped (pass --web to include)' };
if (process.argv.includes('--web')) {
  console.log('== web bundle');
  const build = run([join(root, 'node_modules/vite/bin/vite.js'), 'build']);
  web = build.code ? build : run([join(root, 'scripts/web-budget.mjs')]);
  console.log(web.out);
}

const failed = dep.code || lazy.code || bench.code || web.code;
console.log(failed ? 'perf-report: FAIL' : 'perf-report: OK');
process.exit(failed ? 1 : 0);
