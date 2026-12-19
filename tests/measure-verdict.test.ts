import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/*
 * The verdict on a measured row, tested against the file the workflow runs rather than against a
 * copy of its rules. Three inputs in a fixed order: a passed ceiling is fail, a task phase that
 * did not run keeps its own word, a turn that did not finish is its own word, and only then pass.
 *
 * The case that made this file necessary is the third: a turn that died halfway still leaves a
 * peak, and that peak belongs to interrupted work. The verdict used to be computed from the
 * ceilings alone, so a row whose task turn failed could read "pass".
 */
const script = fileURLToPath(new URL('../.github/measure/verdict.sh', import.meta.url));
const verdict = (within: string, state: string, turn: string) =>
  execFileSync('bash', [script, within, state, turn], { encoding: 'utf8' }).trim();

test('a passed ceiling is fail, whatever the turn did', () => {
  assert.equal(verdict('false', '', 'succeeded'), 'fail');
  assert.equal(verdict('false', '', 'failed'), 'fail');
  assert.equal(verdict('false', 'unmeasured-quota', 'failed'), 'fail');
});

test('a finished turn with every ceiling within is pass', () => {
  assert.equal(verdict('true', '', 'succeeded'), 'pass');
});

test('a turn that did not finish never reads as pass', () => {
  assert.equal(verdict('true', '', 'failed'), 'unmeasured-turn-failed');
  assert.equal(verdict('true', '', 'error'), 'unmeasured-turn-failed');
  assert.equal(verdict('true', '', 'cancelled'), 'unmeasured-turn-failed');
  assert.equal(verdict('true', '', ''), 'unmeasured-turn-failed');
});

test('a task phase that did not run keeps its own word', () => {
  assert.equal(verdict('true', 'unmeasured-no-key', ''), 'unmeasured-no-key');
  assert.equal(verdict('true', 'unmeasured-over-budget', ''), 'unmeasured-over-budget');
  assert.equal(verdict('true', 'unmeasured-quota', 'failed'), 'unmeasured-quota');
});

test('the row records which turn the verdict was computed on', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/measure.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /task_turn_status/);
  const run = readFileSync(new URL('../.github/measure/run.sh', import.meta.url), 'utf8');
  assert.match(run, /verdict_word=\$\(verdict "\$within_baseline"/);
});
