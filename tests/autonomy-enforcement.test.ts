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
    decideToolCall({ tool: 'workspace_read', turnKind: 'initiative', target: 'a.txt' }),
    { allow: true },
  );
  assert.deepEqual(decideToolCall({ tool: 'memory', turnKind: 'initiative', target: 'note' }), {
    allow: true,
  });
});

// The destructive one: reaching outside a turn nobody is in, with no approval, is refused.
test('a destructive tool is refused when nobody is in the turn', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    turnKind: 'initiative',
    target: 'telegram:owner',
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /send_message/);
});

// The same call in a turn the owner is in passes: the gate is about who is there, not the tool.
test('the same tool runs when the owner is in the turn', () => {
  assert.deepEqual(
    decideToolCall({ tool: 'send_message', turnKind: 'interactive', target: 'telegram:owner' }),
    { allow: true },
  );
});

// Never means never: an approval cannot buy these.
test('a never tool is refused even with a matching approval', () => {
  const decision = decideToolCall({
    tool: 'pay',
    turnKind: 'initiative',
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
    turnKind: 'initiative',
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
    turnKind: 'initiative',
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
    turnKind: 'initiative',
    target: 'telegram:owner',
    approval: once,
    now,
  });
  const second = decideToolCall({
    tool: 'send_message',
    turnKind: 'initiative',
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
    turnKind: 'initiative',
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
    turnKind: 'initiative',
    target: '',
    approval: approval({ target: '' }),
    now,
  });
  assert.equal(decision.allow, false);
});

// One test per turn kind, so the rule cannot be widened by accident.
test('an interactive turn may call an owner tool with no approval', () => {
  assert.deepEqual(
    decideToolCall({ tool: 'send_message', turnKind: 'interactive', target: 'telegram:owner' }),
    { allow: true },
  );
});

test('an owner-scheduled turn may call a reversible owner tool with no approval', () => {
  /*
   * Both flavours, because the rule says the same thing about each: a call the risk floor declares
   * reversible runs on the schedule's word, whether the turn can ask the owner or cannot. Removing
   * the reversible branch leaves both refused, and restoring the old wholesale allow leaves both
   * allowed - this test pins the branch, and the two below pin what it must not cover.
   */
  for (const asks of [true, false]) {
    assert.deepEqual(
      decideToolCall({
        tool: 'send_message',
        turnKind: 'owner-scheduled',
        target: 'telegram:owner',
        irreversible: false,
        asks,
      }),
      { allow: true },
    );
  }
});

test('a schedule turn refuses a call it cannot take back, and says nobody is in the turn', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    turnKind: 'owner-scheduled',
    target: 'telegram:owner',
    irreversible: true,
    asks: false,
  });
  assert.equal(decision.allow, false);
  assert.match(
    decision.allow === false ? decision.reason : '',
    /cannot be undone and nobody is in this turn/,
  );
});

test('a task turn that can ask never says nobody is in the turn', () => {
  const decision = decideToolCall({
    tool: 'send_message',
    turnKind: 'owner-scheduled',
    target: 'telegram:owner',
    irreversible: true,
    asks: true,
  });
  assert.equal(decision.allow, false);
  assert.doesNotMatch(decision.allow === false ? decision.reason : '', /nobody is in this turn/);
  assert.match(decision.allow === false ? decision.reason : '', /asked the owner/);
});

test('an initiative turn may not call pay or sign_in at all', () => {
  for (const tool of ['pay', 'sign_in']) {
    const decision = decideToolCall({
      tool,
      turnKind: 'initiative',
      target: 'shop:1',
      approval: approval({ action: tool, target: 'shop:1' }),
      now,
    });
    assert.equal(decision.allow, false);
  }
});

test('an initiative turn needs an approval for every other owner tool', () => {
  const decision = decideToolCall({
    tool: 'share_file',
    turnKind: 'initiative',
    target: 'path=/a.pdf',
  });
  assert.equal(decision.allow, false);
  assert.deepEqual(
    decideToolCall({
      tool: 'share_file',
      turnKind: 'initiative',
      target: 'path=/a.pdf',
      approval: approval({ action: 'share_file', target: 'path=/a.pdf' }),
      now,
    }),
    { allow: true },
  );
});

test('a call nobody could judge is refused, not put to the owner', () => {
  /*
   * The floor's two answers are different facts and lead to different behaviour in a turn that can
   * ask: an irreversible call raises the card, an unjudgeable one does not - the card would name a
   * call that says nothing about what it does, and a yes would tell the owner no more than the call
   * did. This is the coordinate click: no label, so nobody can judge it.
   */
  const decision = decideToolCall({
    tool: 'browser',
    turnKind: 'owner-scheduled',
    target: 'https://bank.example.test/transfer',
    irreversible: true,
    unjudgeable: true,
    asks: true,
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow === false ? decision.reason : '', /could not be judged/);
  assert.doesNotMatch(decision.allow === false ? decision.reason : '', /asked the owner/);
});
