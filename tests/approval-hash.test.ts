import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approvalHash,
  canonicalJson,
  needsExactCard,
  sha256Hex,
  verifyApproval,
  voiceMayApprove,
  type ApprovalRequest,
} from '../src/shared/approval-hash.ts';

const request = (overrides: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  schema: 'mute.approval/1',
  actionType: 'send_message',
  tier: 3,
  literalArgs: { to: 'person@example.invalid', body: 'hello' },
  provenance: [{ field: 'to', source: 'user' }],
  effectSummary: 'Send a message',
  reversible: false,
  expiresAt: '2999-01-01T00:00:00.000Z',
  nonce: 'nonce-1',
  ...overrides,
});

test('sha256 matches published test vectors', () => {
  assert.equal(
    sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(
    sha256Hex('الإسكندرية'),
    sha256Hex('الإسكندرية'),
  );
});

test('canonical JSON ignores key order, hash ignores display summary', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
  assert.equal(
    approvalHash(request()),
    approvalHash(request({ effectSummary: 'Different words, same effect' })),
  );
});

test('any literal mutation, replay or expiry refuses execution', () => {
  const approved = request();
  const hash = approvalHash(approved);
  assert.deepEqual(verifyApproval(approved, hash, new Set()), { ok: true });
  const mutated = request({ literalArgs: { to: 'other@example.invalid', body: 'hello' } });
  assert.deepEqual(verifyApproval(mutated, hash, new Set()), {
    ok: false,
    reason: 'hash_mismatch',
  });
  assert.deepEqual(verifyApproval(approved, hash, new Set(['nonce-1'])), {
    ok: false,
    reason: 'nonce_replayed',
  });
  const expired = request({ expiresAt: '2000-01-01T00:00:00.000Z' });
  assert.deepEqual(verifyApproval(expired, approvalHash(expired), new Set()), {
    ok: false,
    reason: 'expired',
  });
});

test('tainted arguments force an exact card; voice never approves Tier 3+', () => {
  const tainted = request({
    tier: 1,
    reversible: true,
    provenance: [{ field: 'to', source: 'page' }],
  });
  assert.equal(needsExactCard(tainted), true);
  assert.equal(voiceMayApprove(tainted, true), false);
  assert.equal(voiceMayApprove(request(), true), false);
  const local = request({ tier: 2, reversible: true });
  assert.equal(voiceMayApprove(local, false), false);
  assert.equal(voiceMayApprove(local, true), true);
});
