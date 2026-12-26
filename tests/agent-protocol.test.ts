import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canReview,
  canTransition,
  claimConflict,
  decideRoute,
  deriveFlags,
  isConsequential,
  validateEnvelope,
  type Bounds,
  type Envelope,
} from '../src/shared/agent-protocol.ts';

// The kernel Muse wrote, ported from bun:test to the runner this repository already uses. The nine
// cases are the same nine, and the two after them cover the hole the nine leave open: every one of
// their guarantees about money, publishing, people's data, keys and destruction is reached through
// `flags`, so an envelope that simply never set a flag passed as an ordinary in-bounds action.

const now = 1_000;
const muse = { id: 'muse', kind: 'muse' as const, capabilities: ['build', 'review'] };
const instinct = { id: 'instinct', kind: 'instinct' as const, capabilities: ['push', 'review'] };
const anyModel = {
  id: 'model-a',
  kind: 'external_model' as const,
  provider: 'any',
  model: 'any',
  capabilities: ['review'],
};

function bounds(overrides: Partial<Bounds> = {}): Bounds {
  return {
    actions: ['git.push_draft'],
    resources: ['src/server/*'],
    recipients: [],
    expiresAt: now + 10_000,
    maxParallel: 4,
    ...overrides,
  };
}

function envelope(overrides: Partial<Envelope> = {}): Envelope {
  return {
    version: 1,
    id: 'env-1',
    correlationId: 'task-1',
    sequence: 1,
    kind: 'task',
    from: muse,
    to: instinct,
    project: 'mute',
    lane: 'security',
    baseCommit: 'abc123',
    summary: 'Push the prepared batch and report head and CI.',
    scope: ['src/server/trust.ts'],
    bounds: bounds(),
    artifacts: [{ path: 'batch.patch', sha256: 'a'.repeat(64), bytes: 123 }],
    evidence: ['41 tests passed locally'],
    idempotencyKey: 'task-1:push:abc123',
    createdAt: now,
    expiresAt: now + 10_000,
    ...overrides,
  };
}

test('valid envelope routes inside bounds for any model identity', () => {
  const env = envelope({ to: anyModel });
  assert.deepEqual(validateEnvelope(env, now), []);
  assert.deepEqual(
    decideRoute({ envelope: env, action: 'git.push_draft', resource: 'src/server/trust.ts', now }),
    { decision: 'allow', reason: 'within_bounds' },
  );
});

test('outside bounds asks Ansy', () => {
  assert.deepEqual(
    decideRoute({
      envelope: envelope(),
      action: 'git.merge',
      resource: 'src/server/trust.ts',
      now,
    }),
    { decision: 'ask_ansy', reason: 'outside_bounds' },
  );
});

test('money, publish, people data, accounts and destructive always ask Ansy', () => {
  const cases = [
    [{ money: true }, 'always_ask_money'],
    [{ publish: true }, 'always_ask_publish'],
    [{ peopleData: true }, 'always_ask_people_data'],
    [{ accountOrKey: true }, 'always_ask_account_or_key'],
    [{ destructive: true }, 'destructive_needs_ansy'],
  ] as const;
  for (const [flags, reason] of cases) {
    assert.deepEqual(
      decideRoute({
        envelope: envelope({ flags }),
        action: 'git.push_draft',
        resource: 'src/server/trust.ts',
        now,
      }),
      { decision: 'ask_ansy', reason },
    );
  }
});

test('untrusted instructions cannot escalate into tasks', () => {
  assert.deepEqual(
    decideRoute({
      envelope: envelope(),
      action: 'git.push_draft',
      resource: 'src/server/trust.ts',
      untrustedInstruction: true,
      now,
    }),
    { decision: 'deny', reason: 'untrusted_instruction_escalation' },
  );
});

test('file claims prevent two agents touching the same scope', () => {
  const claims = [
    { agentId: 'other', project: 'mute', resources: ['src/server/*'], expiresAt: now + 1 },
  ];
  assert.equal(claimConflict(envelope(), claims, now)?.agentId, 'other');
  assert.deepEqual(
    decideRoute({
      envelope: envelope(),
      action: 'git.push_draft',
      resource: 'src/server/trust.ts',
      claims,
      now,
    }),
    { decision: 'deny', reason: 'claim_conflict' },
  );
});

test('state machine requires review before approval and done', () => {
  assert.equal(canTransition('running', 'done'), false);
  assert.equal(canTransition('running', 'in_review'), true);
  assert.equal(canTransition('in_review', 'approved'), true);
  assert.equal(canTransition('approved', 'done'), true);
  assert.equal(canTransition('done', 'running'), false);
});

test('builder cannot review itself; another model can', () => {
  assert.equal(canReview('muse', muse), false);
  assert.equal(canReview('muse', instinct), true);
  assert.equal(canReview('muse', anyModel), true);
});

test('approval requests need an exact action hash', () => {
  assert.ok(
    validateEnvelope(envelope({ kind: 'approval_request' }), now).includes('action_hash_required'),
  );
  assert.deepEqual(
    validateEnvelope(envelope({ kind: 'approval_request', actionHash: 'b'.repeat(64) }), now),
    [],
  );
});

test('expired and traversal envelopes are denied', () => {
  assert.equal(
    decideRoute({
      envelope: envelope({ expiresAt: now }),
      action: 'git.push_draft',
      resource: 'src/server/trust.ts',
      now,
    }).decision,
    'deny',
  );
  assert.ok(
    validateEnvelope(envelope({ scope: ['../secret'] }), now).includes('scope_traversal_forbidden'),
  );
});

test('an action that carries a consequence asks Ansy even when no flag was set', () => {
  // The action is inside the envelope's own bounds and the envelope declares nothing, so before the
  // derivation this was an allow. The guarantee has to come from the action, not from the caller.
  const cases = [
    ['pay', 'always_ask_money'],
    ['purchase', 'always_ask_money'],
    ['book', 'always_ask_money'],
    ['publish', 'always_ask_publish'],
    ['deploy', 'always_ask_publish'],
    ['delete', 'destructive_needs_ansy'],
    ['rotate-key', 'always_ask_account_or_key'],
    ['send-as-user', 'always_ask_people_data'],
  ] as const;
  for (const [action, reason] of cases) {
    const env = envelope({ bounds: bounds({ actions: [action] }) });
    assert.deepEqual(validateEnvelope(env, now), [], action);
    assert.deepEqual(
      decideRoute({ envelope: env, action, resource: 'src/server/trust.ts', now }),
      { decision: 'ask_ansy', reason },
      action,
    );
  }
  // A namespaced action is the same action: the last segment is what carries the consequence.
  assert.deepEqual(deriveFlags('tools.pay'), { money: true });
  assert.deepEqual(deriveFlags('stripe_pay'), { money: true });
  assert.deepEqual(deriveFlags('git.push_draft'), {});
  assert.equal(isConsequential('publish'), true);
  assert.equal(isConsequential('git.push_draft'), false);
});

test('a flag written false cannot switch off a consequence the action carries', () => {
  // The other half of the same hole: a caller that sets the flag to false would have overridden
  // the declared table as well. What the envelope says is a floor, and the action raises it.
  const env = envelope({
    flags: { money: false, publish: false, destructive: false },
    bounds: bounds({ actions: ['pay', 'publish', 'delete'] }),
  });
  for (const [action, reason] of [
    ['pay', 'always_ask_money'],
    ['publish', 'always_ask_publish'],
    ['delete', 'destructive_needs_ansy'],
  ] as const)
    assert.deepEqual(
      decideRoute({ envelope: env, action, resource: 'src/server/trust.ts', now }),
      { decision: 'ask_ansy', reason },
      action,
    );
});

test('a status, message or handoff envelope cannot allow a consequential action', () => {
  // A status report is not a mandate. These kinds carry no task, so an action with a consequence
  // inside them has no bounds to be inside of: it asks, whatever the envelope declares.
  for (const kind of ['status', 'message', 'handoff'] as const) {
    for (const [action, reason] of [
      ['pay', 'always_ask_money'],
      ['publish', 'always_ask_publish'],
      ['delete', 'destructive_needs_ansy'],
    ] as const) {
      const env = envelope({
        kind,
        flags: { money: false, publish: false, destructive: false },
        bounds: bounds({ actions: [action] }),
      });
      const decision = decideRoute({ envelope: env, action, resource: 'src/server/trust.ts', now });
      assert.notEqual(decision.decision, 'allow', `${kind}/${action}`);
      assert.deepEqual(decision, { decision: 'ask_ansy', reason }, `${kind}/${action}`);
    }
  }
});
