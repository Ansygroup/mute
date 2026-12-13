import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerFloor,
  legVerdict,
  plannedExchanges,
  quotaRefusals,
  threadIdFrom,
} from '../scripts/soak.mjs';

// The leg that ran on 2026-12-12 answered nothing for five hours and forty-five minutes: it read the
// Thread id from `state.thread.id`, `/api/state` returns it as `threadId`, and every exchange asked
// For `?threadId=undefined`, which the server refused. Sixty-nine rows, all failed, and the job was
// Green because the script exited 0 anyway.
//
// A leg now fails for one of two reasons, and the message has to say which: fewer exchanges than it
// Planned means the measurement is invalid (the tool broke); the exchanges made and most of them
// Unanswered means the measurement is valid and the product broke. Both exit 1.

test('the thread id is read where the state actually puts it', () => {
  assert.equal(threadIdFrom({ threadId: 'thread-1', messages: [] }), 'thread-1');
  assert.equal(threadIdFrom({ thread: { id: 'nested' } }), undefined, 'the nested shape is gone');
  assert.equal(threadIdFrom(undefined), undefined);
  assert.equal(threadIdFrom({}), undefined);
});

test('a leg plans one exchange for every interval it was given', () => {
  assert.equal(plannedExchanges(345, 300_000), 69);
  assert.equal(plannedExchanges(1, 300_000), 1, 'never less than one');
});

test('too few exchanges is an invalid measurement, not a product failure', () => {
  assert.deepEqual(legVerdict(69, 0, 0), { code: 1, reason: 'invalid' });
  assert.deepEqual(legVerdict(69, 1, 1), { code: 1, reason: 'invalid' });
  assert.deepEqual(legVerdict(69, 68, 68), { code: 1, reason: 'invalid' });
});

test('every exchange made and most of them unanswered is a product failure', () => {
  assert.deepEqual(legVerdict(69, 69, 0), { code: 1, reason: 'product' });
  assert.deepEqual(
    legVerdict(69, 69, 62),
    { code: 1, reason: 'product' },
    '89.9% is under the floor',
  );
  assert.equal(answerFloor, 0.9);
});

test('a leg that made its exchanges and answered them is green', () => {
  assert.deepEqual(legVerdict(69, 69, 69), { code: 0, reason: 'ok' });
  assert.deepEqual(legVerdict(69, 69, 63), { code: 0, reason: 'ok' }, '91% clears the floor');
});

test('the run path uses the verdict, not an unwired helper', () => {
  const source = readFileSync(new URL('../scripts/soak.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('legVerdict(planned, sent, ok, quota)'), 'main() must call legVerdict');
  assert.ok(!source.includes('legExitCode'), 'no leftover call to a helper that is not defined');
  assert.ok(
    source.includes("capabilitiesState = 'not gated'") &&
      source.includes('capabilities: capabilitiesState'),
    'the summary row must say on its face that the capability checks are not gated',
  );
});

test('a leg the provider refused for quota is blocked, not a product failure', () => {
  assert.deepEqual(legVerdict(69, 0, 0, 69), { code: 1, reason: 'quota' });
  assert.deepEqual(
    legVerdict(69, 69, 40, 29),
    { code: 1, reason: 'quota' },
    '29 refusals, 29 lost',
  );
});

test('quota that cannot explain the loss leaves the verdict to the product', () => {
  assert.deepEqual(legVerdict(69, 69, 40, 2), { code: 1, reason: 'product' });
  assert.deepEqual(legVerdict(69, 30, 30, 1), { code: 1, reason: 'invalid' });
  assert.deepEqual(
    legVerdict(69, 69, 69, 1),
    { code: 0, reason: 'ok' },
    'one refusal, nothing lost',
  );
});

test('quota refusals are counted off the server log', () => {
  const log = [
    '[call] text.pollinations.ai turn=t1 model=openai-fast stream=no prompt_chars=9000 status=429 msgs=[system:8000]',
    '[call] text.pollinations.ai turn=t2 model=openai-fast stream=no prompt_chars=9000 status=ok msgs=[system:8000]',
    '[call] text.pollinations.ai turn=t3 model=openai-fast stream=no prompt_chars=9000 status=429 msgs=[system:8000]',
  ].join('\n');
  assert.equal(quotaRefusals(log), 2);
  assert.equal(quotaRefusals('nothing here'), 0);
});

test('the script runs end to end without the shadowed name that broke the last leg', () => {
  const out = join(tmpdir(), `soak-run-${process.pid}.jsonl`);
  const run = spawnSync(
    process.execPath,
    [
      'scripts/soak.mjs',
      '--base',
      'http://127.0.0.1:1',
      '--token',
      'x',
      '--minutes',
      '0',
      '--every',
      '1',
      '--out',
      out,
      '--capabilities',
    ],
    { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' },
  );
  assert.ok(!/ReferenceError/.test(run.stderr), run.stderr.slice(0, 300));
  const summary = JSON.parse(run.stdout.trim().split('\n').at(-1) ?? '{}');
  assert.equal(summary.capabilities, 'not gated');
  assert.equal(summary.verdict, 'invalid');
  assert.equal(run.status, 1);
});
