import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BEGIN,
  block,
  composeEvidence,
  manifestMove,
  replaceBlock,
  requiredConclusions,
} from '../scripts/pr-evidence-body.mjs';
import { missingEvidence } from '../scripts/pr-evidence.ts';

// The inputs below are #1653 as it stood on 30 December: a tar bump, three required checks green,
// and one check that is not required and failed. A fixture is right here because the question is
// what the writer does with an answer, not what the API says today.

const head = 'b1e00d0dd1aa7cfec27d8cb48053c0f170fcccb5';
const base = '0db9e217e60d31702e0a36e8e3f4761643afa9e2';

const conclusions = requiredConclusions([
  { name: 'check', status: 'completed', conclusion: 'success', started_at: '2026-12-30T09:10:00Z' },
  { name: 'docs', status: 'completed', conclusion: 'success', started_at: '2026-12-30T09:10:00Z' },
  {
    name: 'format',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-30T09:10:00Z',
  },
  {
    name: 'installer',
    status: 'completed',
    conclusion: 'failure',
    started_at: '2026-12-30T09:10:00Z',
  },
]);

const input = {
  repo: 'Ansygroup/mute',
  pr: 1653,
  headSha: head,
  baseSha: base,
  conclusions,
  files: ['package.json', 'pnpm-lock.yaml'],
  moves: { moved: [{ name: 'tar', from: '8.0.2', to: '8.1.6' }], added: [], removed: [] },
};

test('the block the writer composes is a body the gate accepts', () => {
  const body = replaceBlock('', block(composeEvidence(input)));
  assert.deepEqual(missingEvidence(body, head), []);
});

test('the two lines quote the command each one ran and what it printed', () => {
  const evidence = composeEvidence(input);
  assert.match(
    evidence.verification,
    /^Verification: `gh api repos\/Ansygroup\/mute\/commits\/b1e00d0d/,
  );
  assert.match(
    evidence.verification,
    /printed `check success`, `docs success` and `format success` on b1e00d0dd\./,
  );
  assert.match(evidence.adversarial, /^Adversarial: /);
  assert.match(evidence.adversarial, /`package\.json` and `pnpm-lock\.yaml`/);
  assert.match(evidence.adversarial, /`tar` changed from 8\.0\.2 to 8\.1\.6/);
  assert.doesNotMatch(evidence.adversarial, /moved forward|went backwards/);
});

test('a check that failed is written down as failed, not left out', () => {
  const failed = requiredConclusions([
    {
      name: 'check',
      status: 'completed',
      conclusion: 'failure',
      started_at: '2026-12-30T09:10:00Z',
    },
    {
      name: 'docs',
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-12-30T09:10:00Z',
    },
    {
      name: 'format',
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-12-30T09:10:00Z',
    },
  ]);
  const evidence = composeEvidence({ ...input, conclusions: failed });
  assert.match(evidence.verification, /`check failure`/);
});

test('a second run on the same head returns the body it was given', () => {
  const once = replaceBlock('Bumps the security group.\n', block(composeEvidence(input)));
  const twice = replaceBlock(once, block(composeEvidence(input)));
  assert.equal(twice, once);
});

test('a rebase replaces the block instead of leaving the old one behind', () => {
  const rebased = 'c'.repeat(40);
  const once = replaceBlock('Bumps the security group.\n', block(composeEvidence(input)));
  const twice = replaceBlock(once, block(composeEvidence({ ...input, headSha: rebased })));
  assert.equal(twice.split(BEGIN).length - 1, 1, 'the body carries one block, not two');
  assert.ok(twice.includes(rebased.slice(0, 9)), 'the block names the head the rebase left');
  assert.ok(!twice.includes(head.slice(0, 9)), 'the block no longer names the head it replaced');
});

test('a block naming an older head is refused by the gate', () => {
  const rebased = 'c'.repeat(40);
  const stale = replaceBlock('', block(composeEvidence(input)));
  const missing = missingEvidence(stale, rebased);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /^Verification: names b1e00d0d/);
  assert.match(missing[0], /no longer the one being merged/);
});

test('what a person wrote outside the block survives a rewrite', () => {
  const written = 'Bumps the security group with 1 update in the / directory: tar.\n';
  const body = replaceBlock(written, block(composeEvidence(input)));
  assert.ok(body.startsWith(written), 'the template text is still first');
  assert.equal(missingEvidence(body, head).length, 0);
});

test('a version that went backwards is written as a change, not as progress', () => {
  // The line is composed from a diff, not from a comparison: nothing here knows which way is
  // forward, and a prerelease or a major-zero bump is where a comparator would start lying.
  const before = JSON.stringify({ dependencies: { tar: '8.1.6' } });
  const after = JSON.stringify({ dependencies: { tar: '8.0.2' } });
  const moves = manifestMove(before, after);
  assert.deepEqual(moves.moved, [{ name: 'tar', from: '8.1.6', to: '8.0.2' }]);
  const evidence = composeEvidence({ ...input, moves });
  assert.match(evidence.adversarial, /`tar` changed from 8\.1\.6 to 8\.0\.2/);
  assert.doesNotMatch(evidence.adversarial, /moved forward|went backwards/);
});

test('a bump that adds or drops a dependency is reported as one', () => {
  const before = JSON.stringify({ dependencies: { tar: '8.0.2', gone: '1.0.0' } });
  const after = JSON.stringify({ dependencies: { tar: '8.1.6', fresh: '2.0.0' } });
  const moves = manifestMove(before, after);
  assert.deepEqual(moves.moved, [{ name: 'tar', from: '8.0.2', to: '8.1.6' }]);
  assert.deepEqual(moves.added, ['fresh']);
  assert.deepEqual(moves.removed, ['gone']);
  const evidence = composeEvidence({ ...input, moves });
  assert.match(evidence.adversarial, /`fresh` was added/);
  assert.match(evidence.adversarial, /`gone` was removed/);
});

test('a change with no manifest says so rather than claiming a version moved', () => {
  const evidence = composeEvidence({
    ...input,
    files: ['.github/workflows/check.yml'],
    moves: { moved: [], added: [], removed: [] },
  });
  assert.match(evidence.adversarial, /no manifest changed, so no dependency version changed/);
});

test('a check that never reported is named as missing rather than counted as a pass', () => {
  const partial = requiredConclusions([
    {
      name: 'check',
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-12-30T09:10:00Z',
    },
  ]);
  assert.deepEqual(
    partial.map((entry) => `${entry.name} ${entry.conclusion ?? entry.status}`),
    ['check success', 'docs missing', 'format missing'],
  );
});
