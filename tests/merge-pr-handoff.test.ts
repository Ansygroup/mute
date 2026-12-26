import assert from 'node:assert/strict';
import test from 'node:test';
import { assertHandoffHead, MergeSubjectError } from '../scripts/merge-pr.ts';

// The merge queue's side of the handoff block. A body without a block merges exactly as it did
// before; a body with a block has to name the head it is being merged as, which is the check that
// would have caught the three bodies that described a tree nobody was merging.

// The head this file merges as. A commit sha is not a token: it is the value the block is checked
// against, which is why every one of these is suppressed rather than moved out of the source.
const head = 'dad60c6a7a7d5e6d3a8901b9c5b945110503bd43'; // DevSkim: ignore DS173237,DS117838

function body(overrides: Record<string, string> = {}): string {
  const fields: Record<string, string> = {
    handoff: 'H-2026-12-25-release-proof-joined-digest',
    task: 'Join the digest parts before the manifest is read.',
    phase: 'audit',
    base: 'c1f5733c8e0c4b1a2f3d4e5f60718293a4b5c6d7', // DevSkim: ignore DS173237,DS117838
    diff_hash: head,
    approvals: `merge-queue proved ${head}`,
    open_questions: 'none',
    status: 'approved',
    ...overrides,
  };
  return `${Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')}\n\nThe prose a reviewer reads.\n`;
}

test('a body with no handoff block is left alone', () => {
  assert.equal(assertHandoffHead('A skill body is scanned before install.', head), null);
  assert.equal(assertHandoffHead('', head), null);
  assert.equal(assertHandoffHead(null, head), null);
});

test('a block that names the head is returned, so the caller can see what it merged', () => {
  const block = assertHandoffHead(body(), head);
  assert.equal(block?.diff_hash, head);
  assert.equal(block?.status, 'approved');
});

test('a block that names another head is refused, and the refusal names both', () => {
  const stale = body({ diff_hash: '2222222222222222222222222222222222222222' }); // DevSkim: ignore DS173237,DS117838
  assert.throws(
    () => assertHandoffHead(stale, head),
    (error: unknown) => {
      assert.ok(error instanceof MergeSubjectError);
      assert.match(error.message, /2222222222222222222222222222222222222222/);
      assert.match(error.message, new RegExp(head));
      return true;
    },
  );
});

test('approved for another head is not approved for this one', () => {
  const other = '3333333333333333333333333333333333333333'; // DevSkim: ignore DS173237,DS117838
  assert.throws(() => assertHandoffHead(body({ diff_hash: other, status: 'approved' }), head));
});

test('the approved gate is off by default and refuses when asked for', () => {
  const open = body({ status: 'open', approvals: 'none yet' });
  assert.equal(assertHandoffHead(open, head)?.status, 'open');
  assert.throws(
    () => assertHandoffHead(open, head, { requireApproved: true }),
    (error: unknown) => {
      assert.ok(error instanceof MergeSubjectError);
      assert.match(error.message, /says open, not approved for/);
      return true;
    },
  );
  assert.equal(assertHandoffHead(body(), head, { requireApproved: true })?.status, 'approved');
});

test('a block with no diff_hash at all is refused rather than trusted', () => {
  assert.throws(() => assertHandoffHead(body({ diff_hash: '' }), head), MergeSubjectError);
});
