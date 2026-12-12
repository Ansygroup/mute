import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { answerFloor, legVerdict, plannedExchanges, threadIdFrom } from '../scripts/soak.mjs';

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
  assert.ok(source.includes('legVerdict(planned, sent, ok)'), 'main() must call legVerdict');
  assert.ok(!source.includes('legExitCode'), 'no leftover call to a helper that is not defined');
  assert.ok(
    source.includes("capabilities = 'not gated'") &&
      source.includes('verdict: verdict.reason, capabilities'),
    'the summary row must say on its face that the capability checks are not gated',
  );
});
