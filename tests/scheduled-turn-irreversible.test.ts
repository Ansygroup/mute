import assert from 'node:assert/strict';
import test from 'node:test';

import { approvalFor, decideToolCall, type ApprovalPort } from '../src/shared/autonomy.ts';
import { stepApproval } from '../src/runtime/batch-gate.ts';

/*
 * A schedule carries the owner's intention, not his presence.
 *
 * #1589 refused `pay` and `sign_in` on an owner-scheduled turn because a scheduled turn reached
 * pay with no card. The same argument holds for every call that cannot be undone, and until this
 * test the gate let all of them through on the schedule's word alone: `decideToolCall` returned
 * allow for every owner-class tool in an owner-scheduled turn before it read anything about the
 * call. The cases below pin the refusal, the one thing that can still let such a call run (an
 * approval the owner already gave for this action and this target), and the two turn kinds that
 * must not move.
 *
 * The flag is fail-closed by construction: only an explicit `false` - somebody declaring the call
 * reversible - lets a scheduled turn run it. A caller that says nothing has declared nothing.
 */
const sentence = /cannot be undone and nobody is in this turn/;

const approval = (over: Partial<{ action: string; target: string; used: boolean }> = {}) => ({
  action: 'files',
  target: 'path=/notes.md',
  expiresAt: Number.MAX_SAFE_INTEGER,
  used: false,
  ...over,
});

test('a scheduled turn is refused a call nobody declared reversible', () => {
  const decision = decideToolCall({
    tool: 'files',
    turnKind: 'owner-scheduled',
    target: 'path=/notes.md',
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', sentence);
});

test('a caller that declares the call reversible may run it on a schedule', () => {
  assert.deepEqual(
    decideToolCall({
      tool: 'send_message',
      turnKind: 'owner-scheduled',
      target: 'telegram:owner',
      irreversible: false,
    }),
    { allow: true },
  );
});

test('an approval the owner already gave lets the scheduled call run, once', () => {
  const granted = approval();
  assert.deepEqual(
    decideToolCall({
      tool: 'files',
      turnKind: 'owner-scheduled',
      target: 'path=/notes.md',
      irreversible: true,
      approval: granted,
    }),
    { allow: true },
  );
  const second = decideToolCall({
    tool: 'files',
    turnKind: 'owner-scheduled',
    target: 'path=/notes.md',
    irreversible: true,
    approval: granted,
  });
  assert.equal(second.allow, false);
});

test('an approval for another target does not carry the scheduled call', () => {
  const decision = decideToolCall({
    tool: 'files',
    turnKind: 'owner-scheduled',
    target: 'path=/other.md',
    irreversible: true,
    approval: approval(),
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /was for "path=\/notes.md"/);
});

test('the owner sitting in front of the turn is unchanged', () => {
  assert.deepEqual(
    decideToolCall({ tool: 'files', turnKind: 'interactive', target: 'path=/notes.md' }),
    { allow: true },
  );
});

test('an initiative turn is unchanged: no approval, no run', () => {
  const decision = decideToolCall({
    tool: 'files',
    turnKind: 'initiative',
    target: 'path=/notes.md',
    irreversible: true,
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /carries no approval/);
});

test('a scheduled turn never raises the question it cannot answer', async () => {
  const raised: string[] = [];
  let granted = 0;
  const port: ApprovalPort = {
    grant: async () => {
      granted += 1;
      return null;
    },
    raise: async ({ action }) => {
      raised.push(action);
      return true;
    },
    outstanding: async () => false,
  };
  const carried = await approvalFor(port, {
    tool: 'files',
    turnKind: 'owner-scheduled',
    target: 'path=/notes.md',
    args: { action: 'delete', path: '/notes.md' },
  });
  assert.deepEqual(carried, {});
  assert.equal(granted, 1, 'a granted approval is looked for');
  assert.deepEqual(raised, [], 'and nothing is raised when there is none');
});

test('a step with one irreversible call runs none of its calls on a schedule', async () => {
  const refusal = await stepApproval({
    calls: [
      { action: 'workspace_read', args: { path: '/a' } },
      { action: 'files', args: { action: 'delete', path: '/notes.md' } },
    ],
    turnKind: 'owner-scheduled',
    irreversible: (call) => call.action !== 'workspace_read',
  });
  assert.match(refusal ?? '', sentence);
});
