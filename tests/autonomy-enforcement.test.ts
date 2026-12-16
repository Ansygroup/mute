import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideToolCall, type Approval } from '../src/server/autonomy.ts';

const now = 1_000_000;

function approval(overrides: Partial<Approval> = {}): Approval {
  return {
    action: 'send_message',
    target: 'telegram:owner',
    expiresAt: now + 60_000,
    used: false,
    ...overrides,
  };
}

// A turn nobody is in runs only what stays inside its own scope.
test('a read or an in-scope write runs with nobody in the turn', () => {
  assert.deepEqual(
    decideToolCall({ tool: 'workspace_read', ownerPresent: false, target: 'a.txt' }),
    { allow: true },
  );
  assert.deepEqual(decideToolCall({ tool: 'memory', ownerPresent: false, target: 'note' }), {
    allow: true,
  });
});

// The destructive one: reaching outside a turn nobody is in, with no approval, is refused.
test('a destructive tool is refused when nobody is in the turn', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    ownerPresent: false,
    target: 'telegram:owner',
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /send_message/);
});

// The same call in a turn the owner is in passes: the gate is about who is there, not the tool.
test('the same tool runs when the owner is in the turn', () => {
  assert.deepEqual(
    decideToolCall({ tool: 'send_message', ownerPresent: true, target: 'telegram:owner' }),
    { allow: true },
  );
});

// Never means never: an approval cannot buy these.
test('a never tool is refused even with a matching approval', () => {
  const decision = decideToolCall({
    tool: 'pay',
    ownerPresent: false,
    target: 'shop:1',
    approval: approval({ action: 'pay', target: 'shop:1' }),
    now,
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /never/);
});

// A yes for one tool does not cover another.
test('an approval for another action does not cover this call', () => {
  const decision = decideToolCall({
    tool: 'share_file',
    ownerPresent: false,
    target: 'telegram:owner',
    approval: approval({ action: 'send_message' }),
    now,
  });
  assert.equal(decision.allow, false);
});

// The parent's case 1: the target changes after the yes was given.
test('an approval does not follow a swapped target', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    ownerPresent: false,
    target: 'telegram:stranger',
    approval: approval({ target: 'telegram:owner' }),
    now,
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /telegram:owner/);
});

// The parent's case 2: the same approval presented twice.
test('an approval runs once', () => {
  const once = approval();
  const first = decideToolCall({
    tool: 'send_message',
    ownerPresent: false,
    target: 'telegram:owner',
    approval: once,
    now,
  });
  const second = decideToolCall({
    tool: 'send_message',
    ownerPresent: false,
    target: 'telegram:owner',
    approval: once,
    now,
  });
  assert.deepEqual(first, { allow: true });
  assert.equal(second.allow, false);
});

// The parent's case 3: a yes that has run out.
test('an expired approval is refused', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    ownerPresent: false,
    target: 'telegram:owner',
    approval: approval({ expiresAt: now - 1 }),
    now,
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /expired/);
});

// A call that names nothing an approval can point at cannot be approved at all.
test('a call with no target is refused rather than approved blind', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    ownerPresent: false,
    target: '',
    approval: approval({ target: '' }),
    now,
  });
  assert.equal(decision.allow, false);
});
