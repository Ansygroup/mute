import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

/*
 * The rollup may not fail a run for a cancellation that decided nothing, and may not pass one for a
 * cancellation nobody measured (#1624, applied one level up).
 *
 * #1624 stopped a cancelled heavy job from counting as a pass when a newer run of this workflow
 * exists for the commit. That exemption lives inside `judge`, and the line above it -
 * `[ "$SCOPE" = "success" ] || fail ...` - knew nothing about it, so a run whose jobs were cancelled
 * by a newer push was exempted job by job and then failed at the top on the scope line. The two
 * sentences a reader sees are different facts and this keeps them apart: "a newer run decides this
 * commit" is not "nobody decided anything".
 *
 * The block is a shell script inside the workflow, so the cases run it rather than reason about it:
 * the `run:` body is extracted from check.yml, and both API reads are answered by a `curl` on PATH
 * that the case controls. Nothing here reads the network.
 */

const workflow = readFileSync(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8');

/** The `run:` body of the rollup step, by the step's name, dedented. */
function rollupScript(yaml: string): string {
  const lines = yaml.split('\n');
  const start = lines.findIndex((line) =>
    line.includes('Every heavy job is either run or skipped on a verdict that names it'),
  );
  assert.ok(start >= 0, 'the rollup step is not in check.yml under the name these cases assume');
  let at = start;
  while (at < lines.length && !/^\s*run: \|\s*$/.test(lines[at]!)) at += 1;
  assert.ok(at < lines.length, 'the rollup step has no `run: |` block');
  const indent = (lines[at]!.match(/^\s*/) ?? [''])[0].length;
  const body: string[] = [];
  for (at += 1; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.trim() === '') {
      body.push('');
      continue;
    }
    if ((line.match(/^\s*/) ?? [''])[0].length <= indent) break;
    body.push(line.slice(indent + 2));
  }
  return body.join('\n');
}

const stub = `#!/usr/bin/env bash
url=''
for arg in "$@"; do case "$arg" in http*) url="$arg" ;; esac; done
case "$url" in
  */actions/runs/*) [ -n "\${STUB_WORKFLOW-}" ] || exit 22; printf '{"workflow_id":%s}\\n' "$STUB_WORKFLOW" ;;
  */workflows/*/runs*) [ -n "\${STUB_NEWEST-}" ] || exit 22; printf '{"workflow_runs":[{"id":%s}]}\\n' "$STUB_NEWEST" ;;
  *) exit 22 ;;
esac
`;

/*
 * The rollup block is a bash script and check.yml runs it on ubuntu-latest. A Windows runner
 * resolves `curl` through PATHEXT, so a stub on PATH would be walked past for curl.exe and the
 * cases would fail for a reason that is not the change. Nothing runs these shards on Windows today
 * - every job that invokes `tsx --test` or `test-shard` in this repository is `ubuntu-latest` -
 * and this keeps a future Windows job from turning that into a red on someone else's PR.
 */
const gate =
  process.platform === 'win32' ? { skip: 'the rollup block runs on Linux runners only' } : {};

const base = {
  GH_TOKEN: 'stub',
  RUN_ID: '100',
  SHA: 'a'.repeat(40),
  REPO: 'Ansygroup/mute',
  REASON:
    'not code: docs and Markdown only, so only the docs, format and gates jobs have anything to check',
};

function runRollup(env: Record<string, string>): { status: number; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rollup-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'curl'), stub);
  chmodSync(join(bin, 'curl'), 0o755);
  const script = join(dir, 'rollup.sh');
  writeFileSync(script, `set -u\n${rollupScript(workflow)}\n`);
  try {
    const output = execFileSync('bash', [script], {
      encoding: 'utf8',
      env: { ...process.env, ...base, ...env, PATH: `${bin}:${process.env.PATH ?? ''}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failed.status ?? 1, output: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
  }
}

const cancelledJobs = {
  FAST: 'cancelled',
  SHARDS: 'cancelled',
  EXTRAS: 'cancelled',
  SUITE: 'cancelled',
  LIVE: 'cancelled',
  VOICE: 'cancelled',
};
const skippedJobs = {
  FAST: 'skipped',
  SHARDS: 'skipped',
  EXTRAS: 'skipped',
  SUITE: 'skipped',
  LIVE: 'skipped',
  VOICE: 'skipped',
};
const skipVerdicts = {
  SHARD: 'skip',
  LIVE_VERDICT: 'skip',
  VOICE_VERDICT: 'skip',
  EXTRAS_VERDICT: 'skip',
};

test('a scope job cancelled by a newer run is not a verdict on the code', gate, () => {
  const { status, output } = runRollup({
    ...cancelledJobs,
    ...skipVerdicts,
    SCOPE: 'cancelled',
    CODE: '',
    STUB_WORKFLOW: '434435368',
    STUB_NEWEST: '999',
  });
  assert.equal(status, 0, output);
  assert.match(output, /not the one that decides it/);
});

test('a cancelled scope with no newer run stays red: nobody decided anything', gate, () => {
  const { status, output } = runRollup({
    ...cancelledJobs,
    ...skipVerdicts,
    SCOPE: 'cancelled',
    CODE: '',
    STUB_WORKFLOW: '434435368',
    STUB_NEWEST: '50',
  });
  assert.equal(status, 1, output);
  assert.match(output, /the scope job did not pass \(cancelled\)/);
});

test(
  'a run list that cannot be read fails closed rather than excusing the cancellation',
  gate,
  () => {
    const { status, output } = runRollup({
      ...cancelledJobs,
      ...skipVerdicts,
      SCOPE: 'cancelled',
      CODE: '',
      STUB_WORKFLOW: '434435368',
    });
    assert.equal(status, 1, output);
    assert.match(output, /the scope job did not pass \(cancelled\)/);
  },
);

test('a selector that ran and failed is a statement about the code, newer run or not', gate, () => {
  const { status, output } = runRollup({
    ...skippedJobs,
    ...skipVerdicts,
    SCOPE: 'failure',
    CODE: '',
    STUB_WORKFLOW: '434435368',
    STUB_NEWEST: '999',
  });
  assert.equal(status, 1, output);
  assert.match(output, /the scope job did not pass \(failure\)/);
});

test(
  'a docs-only change passes on the scope job saying so, with every heavy job skipped',
  gate,
  () => {
    const { status, output } = runRollup({
      ...skippedJobs,
      ...skipVerdicts,
      SCOPE: 'success',
      CODE: 'false',
    });
    assert.equal(status, 0, output);
    assert.match(output, /not code: docs and Markdown only/);
  },
);

test('a superseded run claims nothing: no job counted, and none reported as run', gate, () => {
  const { status, output } = runRollup({
    ...cancelledJobs,
    ...skipVerdicts,
    SCOPE: 'cancelled',
    CODE: '',
    STUB_WORKFLOW: '434435368',
    STUB_NEWEST: '999',
  });
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /ran and passed/);
  assert.doesNotMatch(output, /not reached/);
  assert.match(output, /nothing here was measured and nothing is claimed/);
});
