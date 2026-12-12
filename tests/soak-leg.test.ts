import assert from 'node:assert/strict';
import test from 'node:test';
import { legExitCode, threadIdFrom } from '../scripts/soak.mjs';

// The leg that ran on 2026-12-12 answered nothing for five hours and forty-five minutes: it read the
// Thread id from `state.thread.id`, `/api/state` returns it as `threadId`, and every exchange asked
// For `?threadId=undefined`, which the server refused. Sixty-nine rows, all failed, and the job was
// Green because the script exited 0 anyway. These two functions are the guard against both halves.

test('the thread id is read where the state actually puts it', () => {
  assert.equal(threadIdFrom({ threadId: 'thread-1', messages: [] }), 'thread-1');
  assert.equal(threadIdFrom({ thread: { id: 'nested' } }), undefined, 'the nested shape is gone');
  assert.equal(threadIdFrom(undefined), undefined);
  assert.equal(threadIdFrom({}), undefined);
});

test('a leg that answered nothing exits non-zero', () => {
  assert.equal(legExitCode(0), 1);
  assert.equal(legExitCode(1), 0);
  assert.equal(legExitCode(69), 0);
});
