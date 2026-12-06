import assert from 'node:assert/strict';
import test from 'node:test';
import { resumeCall, type PendingCall } from '../src/shared/pending-call.ts';

// A turn that stops mid-call leaves one question: run it, skip it, ask, or refuse.
// These pin each answer.
// The one that matters most: an interrupted external call is never replayed silently.

const call = (over: Partial<PendingCall> = {}): PendingCall => ({
  id: 'call-1',
  tool: 'send_message',
  kind: 'send',
  status: 'pending',
  ...over,
});

test('a call that never started runs again', () => {
  assert.deepEqual(resumeCall(call({ kind: 'write', status: 'pending' })), { kind: 'run' });
});

test('a finished call is skipped rather than repeated', () => {
  assert.deepEqual(resumeCall(call({ status: 'done' })), { kind: 'skip' });
});

test('a refused call is not retried without asking again', () => {
  const decision = resumeCall(call({ status: 'refused' }));
  assert.equal(decision.kind, 'refuse');
});

test('an external call that had started asks the owner instead of replaying', () => {
  for (const kind of ['send', 'pay', 'publish'] as const) {
    const decision = resumeCall(call({ kind, status: 'started' }));
    assert.equal(decision.kind, 'ask', `${kind} must ask`);
    assert.match(decision.kind === 'ask' ? decision.reason : '', /result is unknown/);
  }
});

test('a read that had started runs again because reading twice is safe', () => {
  assert.deepEqual(resumeCall(call({ kind: 'read', status: 'started' })), { kind: 'run' });
});

test('a local write that had started is refused until someone checks what landed', () => {
  const decision = resumeCall(call({ kind: 'write', status: 'started' }));
  assert.equal(decision.kind, 'refuse');
  assert.match(decision.kind === 'refuse' ? decision.reason : '', /Check what landed/);
});
