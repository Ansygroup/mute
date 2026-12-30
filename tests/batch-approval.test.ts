import assert from 'node:assert/strict';
import test from 'node:test';
import { batchApproval } from '../src/shared/batch-approval.ts';

// Fail closed: only what the predicate names is a read, everything else mutates, and the answer
// covers the whole batch so it cannot half-execute. The predicate is the caller's, which is what
// keeps the rule from carrying a second idea of "is this a read".
const readOnly = new Set(['read', 'ls', 'web_search', 'read_source']);
const reads = (call: { action: string }) => readOnly.has(call.action);

test('a batch of reads needs no answer', () => {
  assert.deepEqual(batchApproval([{ action: 'read' }, { action: 'web_search' }], reads), {
    approval: false,
  });
});

test('a tool nobody classified counts as mutating', () => {
  assert.deepEqual(batchApproval([{ action: 'some_new_tool' }], reads), {
    approval: true,
    at: 0,
    action: 'some_new_tool',
  });
});

test('the answer is for the whole batch, at the first mutating call', () => {
  assert.deepEqual(
    batchApproval([{ action: 'read' }, { action: 'bash' }, { action: 'write' }], reads),
    { approval: true, at: 1, action: 'bash' },
  );
});

test('a mutating call anywhere in the batch is found before the first one runs', () => {
  const calls = [{ action: 'read' }, { action: 'ls' }, { action: 'send_message' }];
  const verdict = batchApproval(calls, reads);
  assert.equal(verdict.approval, true);
  // The point: the verdict names the third call while the first two have not run yet.
  assert.equal(verdict.approval && verdict.at, 2);
});

test('an empty batch needs no answer', () => {
  assert.deepEqual(batchApproval([], reads), { approval: false });
});
