import assert from 'node:assert/strict';
import test from 'node:test';
import type { Envelope } from '../src/shared/agent-protocol.ts';
import {
  handoffBlock,
  handoffDrift,
  handoffFields,
  parseHandoff,
  phaseOf,
  renderHandoff,
  sameDiffHash,
} from '../src/shared/handoff-block.ts';

// The block the merge queue prints above its prose, projected from the envelope instead of typed.
// What is tested here is the part a writer gets wrong: which verdicts count, and what the block is
// allowed to say once a hash moves.

// Commit shas the block is checked against, not secrets: DevSkim reads a long hex literal as a
// stored token, and the value here is the thing under test.
const head = 'dad60c6a7a7d5e6d3a8901b9c5b945110503bd43'; // DevSkim: ignore DS173237,DS117838
const base = 'c1f5733c8e0c4b1a2f3d4e5f60718293a4b5c6d7'; // DevSkim: ignore DS173237,DS117838

function envelope(overrides: Partial<Envelope> = {}): Envelope {
  return {
    version: 1,
    id: 'H-2026-12-25-release-proof-joined-digest',
    correlationId: 'task-release-proof',
    sequence: 1,
    kind: 'task',
    from: { id: 'muse', kind: 'muse', capabilities: ['build'] },
    to: { id: 'instinct', kind: 'instinct', capabilities: ['push', 'review'] },
    project: 'mute',
    lane: 'release-proof',
    baseCommit: base,
    summary: 'Join the digest parts\nbefore the manifest is read.',
    scope: ['tests/release-proof.test.ts'],
    bounds: {
      actions: ['git.push_draft'],
      resources: ['tests/*'],
      recipients: [],
      expiresAt: 10_000,
      maxParallel: 1,
    },
    artifacts: [],
    evidence: [],
    idempotencyKey: 'task-release-proof:1',
    createdAt: 1,
    expiresAt: 10_000,
    ...overrides,
  };
}

test('the block prints the eight fields the queue has always written, in order', () => {
  const block = handoffBlock(envelope(), { diffHash: head });
  assert.deepEqual(Object.keys(parseHandoff(renderHandoff(block))!), [...handoffFields]);
  const text = renderHandoff(block);
  assert.match(text, /^handoff: H-2026-12-25-release-proof-joined-digest$/m);
  assert.match(text, /^task: Join the digest parts before the manifest is read\.$/m);
  assert.match(text, new RegExp(`^base: ${base}$`, 'm'));
  assert.match(text, new RegExp(`^diff_hash: ${head}$`, 'm'));
  assert.match(text, /^approvals: none yet$/m);
  assert.match(text, /^open_questions: none$/m);
  assert.match(text, /^status: open$/m);
});

test('a verdict counts only for the hash it names, and a new hash voids every other', () => {
  const older = '1111111111111111111111111111111111111111';
  const block = handoffBlock(envelope(), {
    diffHash: head,
    approvals: [{ by: 'merge-queue', hash: older }],
    status: 'approved',
  });
  assert.equal(block.status, 'open', 'an approval for another head is not an approval of this one');
  assert.match(renderHandoff(block), /^approvals: none yet \(1 for another hash, void\)$/m);

  const proved = handoffBlock(envelope(), {
    diffHash: head,
    approvals: [{ by: 'merge-queue', hash: head }],
  });
  assert.equal(proved.status, 'approved');
  assert.match(renderHandoff(proved), new RegExp(`^approvals: merge-queue proved ${head}$`, 'm'));
});

test('an open question blocks approval even when every verdict names the head', () => {
  const block = handoffBlock(envelope(), {
    diffHash: head,
    approvals: [{ by: 'merge-queue', hash: head }],
    openQuestions: ['does the soft line print in any workflow?'],
  });
  assert.equal(block.status, 'blocked');
  assert.match(
    renderHandoff(block),
    /^open_questions: does the soft line print in any workflow\?$/m,
  );
});

test('a block asked to say approved without a verdict does not say it', () => {
  const block = handoffBlock(envelope(), { diffHash: head, status: 'approved' });
  assert.equal(block.status, 'open');
});

test('a short hash counts from seven characters, and not below', () => {
  assert.equal(sameDiffHash(head.slice(0, 7), head), true);
  assert.equal(sameDiffHash(head.toUpperCase(), head), true);
  assert.equal(sameDiffHash(head.slice(0, 6), head), false);
  assert.equal(sameDiffHash('', head), false);
  assert.equal(sameDiffHash('dad60c7', head), false);
});

test('the phase comes from the message kind, and the caller can override it', () => {
  assert.equal(phaseOf('review_request'), 'audit');
  assert.equal(phaseOf('handoff'), 'decision');
  assert.equal(phaseOf('stop_all'), 'planning');
  assert.equal(handoffBlock(envelope(), { diffHash: head }).phase, 'implementation');
  assert.equal(handoffBlock(envelope(), { diffHash: head, phase: 'fix' }).phase, 'fix');
});

test('a body that disagrees with the envelope is drift, field by field, with both values', () => {
  const block = handoffBlock(envelope(), { diffHash: head });
  assert.deepEqual(handoffDrift(renderHandoff(block), block), []);

  const stale = renderHandoff(block).replace(head, '2222222222222222222222222222222222222222');
  const drift = handoffDrift(stale, block);
  assert.equal(drift.length, 1);
  assert.match(drift[0]!, /^diff_hash: the body says "2222/);
  assert.match(drift[0]!, new RegExp(`the envelope says "${head}"$`));

  assert.deepEqual(handoffDrift('no block here', block), [
    'handoff: the body carries no handoff block',
  ]);
});

test('a block without the base or the hash it was cut on is refused, not printed blank', () => {
  assert.throws(() => handoffBlock(envelope({ baseCommit: undefined }), { diffHash: head }));
  assert.throws(() => handoffBlock(envelope(), { diffHash: '  ' }));
});
