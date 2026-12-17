import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/soak.yml', import.meta.url), 'utf8');

test('a merge to main does not start a soak', () => {
  // The merge of #853 started a 24-hour measurement on main: it spends the shared provider quota and
  // Leaves a job pending on every merge commit, so "green on main" stops meaning one thing.
  assert.match(workflow, /branches-ignore:\s*\n\s*-\s*main/, 'push excludes main');
});

test('editing this workflow is not itself a trigger', () => {
  // The workflow file used to be one of the trigger paths, so a change to the trigger started the
  // Very measurement the change was about.
  const paths = workflow.split('paths:')[1]?.split('\n\n')[0] ?? '';
  assert.ok(
    !paths.includes('.github/workflows/soak.yml'),
    'the workflow file is not a trigger path',
  );
  assert.ok(paths.includes('scripts/soak.mjs'), 'the leg script is');
});

test('a measurement can still be started by hand', () => {
  assert.match(workflow, /workflow_dispatch:/);
});

test('two legs never share the provider budget at the same time', () => {
  // The anonymous tier allows one reply every 45 seconds per network. A per-run group let four legs
  // Run at once on 2026-12-17 and each read the others' refusals as congestion, so the group is
  // Shared and a later run waits instead of measuring something else's traffic.
  assert.match(workflow, /concurrency:\s*\n\s*group: soak-provider-budget/);
  assert.doesNotMatch(workflow, /group: soak-\$\{\{ github\.run_id \}\}/);
});
