#!/usr/bin/env node
// Runs the behaviour checks that live outside the blocking glob, and holds them to the register.
//
// These checks ask whether Mute still behaves the way it is supposed to, and one of them can be
// red on purpose: a behaviour that has no honest check yet is written as a failing check plus the
// change it needs, not as a passing check that looks at nothing. The register in
// tests/behaviour/KNOWN-RED.md is what makes that safe, and this script fails when the register and
// the checks disagree in either direction - a red check nobody wrote down, or a green one still
// sitting here instead of in the blocking suite.
//
//   node scripts/behaviour-check.mjs
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'tests/behaviour';
const register = readFileSync(join(dir, 'KNOWN-RED.md'), 'utf8');
const checks = readdirSync(dir)
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => join(dir, name))
  .sort();

let bad = 0;
for (const check of checks) {
  const run = spawnSync(process.execPath, ['--test', check], { encoding: 'utf8' });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const failed = Number(/# fail (\d+)/.exec(output)?.[1] ?? 0);
  const passed = Number(/# pass (\d+)/.exec(output)?.[1] ?? 0);
  const listed = register.includes(`\`${check}\``);
  const green = run.status === 0 && failed === 0;
  if (green && listed) {
    console.error(
      `GREEN but registered red: ${check} (${passed} passed). Move it into tests/*.test.ts and delete its row.`,
    );
    bad += 1;
  } else if (!green && !listed) {
    console.error(
      `RED with no row in ${dir}/KNOWN-RED.md: ${check} (${failed} of ${failed + passed} failed).`,
    );
    bad += 1;
  } else {
    console.log(
      `${green ? 'green' : 'red (registered)'}: ${check} (${passed} passed, ${failed} failed)`,
    );
  }
}
const blocking = readdirSync('tests')
  .filter((name) => name.startsWith('behaviour-') && name.endsWith('.test.ts'))
  .map((name) => join('tests', name));
if (!checks.length && !blocking.length) {
  console.error(`no behaviour checks in ${dir} or in tests/`);
  bad += 1;
}
if (!checks.length)
  console.log(`nothing red: ${blocking.length} behaviour checks run in the blocking suite`);
process.exit(bad === 0 ? 0 : 1);
