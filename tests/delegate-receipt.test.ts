import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invalidReceiptFailure,
  validateDelegateReceipt,
  type DelegateReceipt,
} from '../src/shared/delegate-receipt.ts';

const receipt = (overrides: Partial<DelegateReceipt> = {}): DelegateReceipt => ({
  schema: 'mute.delegate-receipt/1',
  receiptId: 'receipt-1',
  parentTurnId: 'turn-1',
  delegateId: 'child-1',
  taskHash: 'abc123',
  effort: 'standard',
  status: 'done',
  summary: 'Checked the thing.',
  findings: [{ claim: 'It works', evidenceRef: 'ledger-1' }],
  artifacts: [{ id: 'artifact-1', kind: 'report', bytes: 42 }],
  budgetSpent: {
    toolCalls: { used: 3, limit: 30 },
    tokens: { used: 1000, limit: 120_000, cacheWeighted: true },
    wallTimeMs: { used: 5000, limit: 600_000 },
    providerQuota: [],
    browserSessions: { used: 0, limit: 2 },
    perceptionChars: { used: 0, limit: 40_000 },
  },
  approvalsUsed: [],
  openQuestions: [],
  startedAt: '2026-12-25T00:00:00.000Z',
  endedAt: '2026-12-25T00:01:00.000Z',
  actualModel: { provider: 'local', model: 'synthetic' },
  ...overrides,
});

const known = new Set(['ledger-1', 'artifact-1']);

test('a schema-valid receipt with resolvable references passes', () => {
  const verdict = validateDelegateReceipt(receipt(), known);
  assert.equal(verdict.ok, true);
});

test('prose-only and dangling references become typed invalid receipts', () => {
  assert.equal(validateDelegateReceipt('I did it, trust me', known).ok, false);
  const dangling = validateDelegateReceipt(
    receipt({ findings: [{ claim: 'x', evidenceRef: 'nowhere' }] }),
    known,
  );
  assert.equal(dangling.ok, false);
  if (!dangling.ok) assert.match(dangling.problems.join(' '), /dangling evidenceRef nowhere/);
});

test('soft refusal is a status with a reason code, not an exception', () => {
  const refused = receipt({
    status: 'refused',
    findings: [],
    refusal: { reasonCode: 'needs_approval', detail: 'Tier 3 action' },
  });
  assert.equal(validateDelegateReceipt(refused, known).ok, true);
  const codeless = receipt({ status: 'refused', findings: [] });
  assert.equal(validateDelegateReceipt(codeless, known).ok, false);
});

test('invalid receipt failure carries the reason, never fake findings', () => {
  const { status: _s, refusal: _r, findings: _f, ...base } = receipt();
  const failure = invalidReceiptFailure(base, ['summary']);
  assert.equal(failure.status, 'failed');
  assert.equal(failure.refusal?.reasonCode, 'invalid_receipt');
  assert.deepEqual(failure.findings, []);
});
