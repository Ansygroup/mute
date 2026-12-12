import assert from 'node:assert/strict';
import test from 'node:test';
import { legExitCode, plannedExchanges, threadIdFrom } from '../scripts/soak.mjs';

// The leg that ran on 2026-12-12 answered nothing for five hours and forty-five minutes: it read the
// Thread id from `state.thread.id`, `/api/state` returns it as `threadId`, and every exchange asked
// For `?threadId=undefined`, which the server refused. Sixty-nine rows, all failed, and the job was
// Green because the script exited 0 anyway.
//
// The verdict is about whether the measurement happened, not about whether the product worked: a leg
// That made its exchanges with bad answers is a valid measurement of a bad day, and it says so in its
// Own numbers. A leg that made fewer exchanges than it planned measured something else entirely.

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

test('the verdict is about the measurement, not about the answers', () => {
  assert.equal(legExitCode(69, 69), 0, 'every exchange made');
  assert.equal(legExitCode(0, 69), 1, 'nothing sent');
  assert.equal(
    legExitCode(1, 69),
    1,
    'one sent and sixty-eight missing is still not the measurement',
  );
  assert.equal(legExitCode(68, 69), 1, 'one short of the plan');
});
