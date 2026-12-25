import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argsDigest } from '../src/shared/args-digest.ts';
import {
  appendLog,
  checkApproval,
  consumeApproval,
  evaluateCompletion,
  verifyLog,
  type ApprovalGrant,
  type Observation,
  type Requirement,
} from '../src/shared/completion-evidence.ts';

// Synthetic stand-ins only: no clock, no file, no network, no real recipient.
// The claim under test is that "done" is a checked state, not a sentence.

const NOW = 1_700_000_000_000;
const requirements: Requirement[] = [
  { id: 'sent', description: 'the report reached the owner' },
  { id: 'paid', description: 'the invoice was paid', needsApproval: true },
];

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    id: 'obs-1',
    requirementId: 'sent',
    version: 1,
    observedAt: NOW - 1_000,
    verdict: 'supports',
    source: 'send_message result',
    ...overrides,
  };
}

test('a requirement with no cited observation is NEEDS_EVIDENCE, never done', () => {
  const decision = evaluateCompletion({ requirements, observations: [], citations: [], now: NOW });
  assert.equal(decision.state, 'NEEDS_EVIDENCE');
  assert.deepEqual(
    decision.requirements.map((result) => result.status),
    ['missing', 'missing'],
  );
});

test('citing an observation about a different requirement does not close it', () => {
  const decision = evaluateCompletion({
    requirements: [requirements[0]],
    observations: [observation({ requirementId: 'paid' })],
    citations: [{ requirementId: 'sent', observationId: 'obs-1' }],
    now: NOW,
  });
  assert.equal(decision.state, 'NEEDS_EVIDENCE');
  assert.match(decision.requirements[0].reasons.join(' '), /not sent/);
});

test('a stale or future-dated citation is stale, not satisfied', () => {
  for (const observedAt of [NOW - 60_000, NOW + 1_000]) {
    const decision = evaluateCompletion({
      requirements: [requirements[0]],
      observations: [observation({ observedAt })],
      citations: [{ requirementId: 'sent', observationId: 'obs-1' }],
      now: NOW,
      maxAgeMs: 30_000,
    });
    assert.equal(decision.requirements[0].status, 'stale');
    assert.equal(decision.state, 'NEEDS_EVIDENCE');
  }
});

test('a fresh contradiction wins even when nobody cited it', () => {
  const decision = evaluateCompletion({
    requirements: [requirements[0]],
    observations: [
      observation(),
      observation({ id: 'obs-2', verdict: 'contradicts', source: 'delivery receipt' }),
    ],
    citations: [{ requirementId: 'sent', observationId: 'obs-1' }],
    now: NOW,
  });
  assert.equal(decision.state, 'CONFLICT');
  assert.equal(decision.requirements[0].status, 'conflict');
});

test('an approval-gated requirement waits for an approval bound to the cited version', () => {
  const paid = observation({ id: 'obs-pay', requirementId: 'paid', version: 3 });
  const base = {
    requirements,
    observations: [observation(), paid],
    citations: [
      { requirementId: 'sent', observationId: 'obs-1' },
      { requirementId: 'paid', observationId: 'obs-pay' },
    ],
    now: NOW,
  };
  assert.equal(evaluateCompletion(base).state, 'APPROVAL_REQUIRED');

  const wrongVersion: ApprovalGrant = {
    id: 'grant-1',
    callDigest: argsDigest({ action: 'pay' }),
    observationId: 'obs-pay',
    observationVersion: 2,
    used: false,
  };
  assert.equal(
    evaluateCompletion({ ...base, approvals: [wrongVersion] }).state,
    'APPROVAL_REQUIRED',
  );

  const bound = { ...wrongVersion, observationVersion: 3 };
  // Observation binding alone is not approval: without the exact call, and
  // with a grant minted for a different call, the gate stays shut.
  assert.equal(evaluateCompletion({ ...base, approvals: [bound] }).state, 'APPROVAL_REQUIRED');
  const otherCall = { ...bound, callDigest: argsDigest({ action: 'pay', amount: '43.00' }) };
  assert.equal(
    evaluateCompletion({ ...base, approvals: [otherCall], call: { action: 'pay' } }).state,
    'APPROVAL_REQUIRED',
  );
  const ready = evaluateCompletion({ ...base, approvals: [bound], call: { action: 'pay' } });
  assert.equal(ready.state, 'READY');
  assert.match(ready.proofHash, /^[0-9a-f]{64}$/);
  // Same inputs, same proof: the bundle is deterministic.
  assert.equal(
    evaluateCompletion({ ...base, approvals: [bound], call: { action: 'pay' } }).proofHash,
    ready.proofHash,
  );
});

test('an approval covers the exact call once, and dies when the observation moves', () => {
  const call = { action: 'pay', amount: '42.00', to: 'synthetic-vendor' };
  const seen = observation({ id: 'obs-pay', requirementId: 'paid', version: 3 });
  const grant: ApprovalGrant = {
    id: 'grant-1',
    callDigest: argsDigest(call),
    observationId: 'obs-pay',
    observationVersion: 3,
    used: false,
  };
  assert.deepEqual(checkApproval(grant, { ...call, amount: '43.00' }, seen), {
    ok: false,
    reason: 'call-changed',
  });
  assert.deepEqual(checkApproval(grant, call, { ...seen, version: 4 }), {
    ok: false,
    reason: 'observation-changed',
  });

  const spent = consumeApproval(grant, call, seen);
  assert.ok('grant' in spent && spent.grant.used);
  assert.equal(grant.used, false, 'consuming never mutates the original grant');
  if ('grant' in spent) {
    assert.deepEqual(consumeApproval(spent.grant, call, seen), {
      refused: { ok: false, reason: 'already-used' },
    });
  }
});

test('the hash-chained log records refusals and detects a rewritten line', () => {
  let log = appendLog([], { at: NOW, kind: 'decision', summary: 'NEEDS_EVIDENCE: sent' });
  log = appendLog(log, { at: NOW + 1, kind: 'refusal', summary: 'approval void: call-changed' });
  log = appendLog(log, {
    at: NOW + 2,
    kind: 'decision',
    summary: 'READY',
    proofHash: 'a'.repeat(64),
  });
  assert.equal(verifyLog(log), true);
  assert.equal(verifyLog(log.slice(1)), false, 'a removed first line breaks the chain');
  const rewritten = log.map((entry, index) =>
    index === 1 ? { ...entry, summary: 'approval granted' } : entry,
  );
  assert.equal(verifyLog(rewritten), false);
});

test('an empty requirement list is NEEDS_EVIDENCE, never READY by vacuity', () => {
  const decision = evaluateCompletion({
    requirements: [],
    observations: [],
    citations: [],
    now: NOW,
  });
  assert.equal(decision.state, 'NEEDS_EVIDENCE');
  assert.deepEqual(decision.requirements, []);
});
