// Behaviour 4: Mute proves what it did with a command and its output, not with a sentence.
//
// The receipt is the proof. A receipt that verifies no matter what it contains is a sentence with
// a signature on it, so every case here is written to fail when the verification stops looking.
// The receipt is produced by the product's own issuer, so the check binds to issueReceipt and
// verifyReceipt at import and not to a fixture copied out of one.

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issueReceipt, verifyReceipt } from '../src/server/receipt.ts';

const command = 'pnpm test';
const output = 'pass 4525\nfail 0';

function issued() {
  const dir = mkdtempSync(join(tmpdir(), 'mute-proof-'));
  return issueReceipt({
    dir,
    action: 'workspace_command',
    target: 'workspace',
    args: { command, output },
    evidence: { status: 0, captured_at: '2026-12-31T20:00:00.000Z' },
    now: new Date('2026-12-31T20:00:01.000Z'),
  });
}

test('a receipt carries the command and its output, and it verifies', () => {
  const { file } = issued();
  const checked = verifyReceipt(file);
  assert.equal(checked.ok, true, 'the receipt Mute issued did not verify');
  assert.deepEqual(checked.receipt.submitted, { command, output });
});

test('a receipt edited after issue does not verify, and names the field that changed', () => {
  const { file } = issued();
  const edited = structuredClone(file);
  edited.receipt.submitted = { command, output: 'pass 4525\nfail 0 (edited by hand)' };
  const checked = verifyReceipt(edited);
  assert.equal(checked.ok, false, 'an edited receipt verified');
  assert.equal(checked.field, 'receipt.submitted');
});

test('a receipt with no evidence does not verify, rather than reading as nothing to report', () => {
  const { file } = issued();
  const { evidence: omitted, ...receipt } = file.receipt;
  void omitted;
  const checked = verifyReceipt({ ...file, receipt });
  assert.equal(checked.ok, false, 'a receipt with no evidence verified');
  assert.equal(checked.field, 'receipt.evidence');
});

test('a receipt whose digests were rewritten to match an edit does not verify', () => {
  const { file } = issued();
  const forged = structuredClone(file);
  forged.receipt.submitted = { command, output: 'pass 4525\nfail 0' };
  forged.field_digests['receipt.submitted'] = 'rewritten';
  const checked = verifyReceipt(forged);
  assert.equal(checked.ok, false, 'a receipt with a rewritten digest verified');
  assert.equal(checked.field, 'receipt.submitted');
});
