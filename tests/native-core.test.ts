import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ledgerAnchorBatch,
  ledgerHash,
  nativeCoreVersion,
  nativeSearch,
  provenancePolicy,
  verifyUpdate,
} from '../src/server/native-core.ts';

// The native binary is built by the Rust CI job, which sets
// MUTE_NATIVE_BIN. Without it these tests skip EXPLICITLY (named reason,
// counted as skipped, never as passed); with it set to a missing or
// broken binary they fail. The fail-closed behaviour without a binary is
// tested unconditionally below, so the security seam is never untested.
const bin = process.env.MUTE_NATIVE_BIN;
const native = { skip: bin ? false : 'MUTE_NATIVE_BIN not set (Rust CI builds it)' };

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const manifest = {
  currentVersion: '0.10.29',
  version: '0.10.30',
  platform: 'linux-x64' as const,
  file: 'mute-linux-x64.tar.gz',
  bytes: 8,
  sha256: digest('artifact'),
  source: '0123456789abcdef0123456789abcdef01234567',
  signing: 'none',
};

test('without a binary, update verification fails closed and search falls back', async () => {
  const options = { bin: '' };
  // Empty bin is treated as unconfigured by callers that pass options;
  // force unavailability through a path that cannot exist instead.
  const missing = { bin: join(tmpdir(), 'mute-core-does-not-exist-07') };
  void options;
  await assert.rejects(verifyUpdate(manifest, missing), /unavailable/);
  assert.equal(await nativeSearch([{ id: 'a', text: 'مرحبا' }], 'مرحبا', 5, missing), undefined);
  assert.equal(await provenancePolicy('send_email', ['owner'], missing), 'deny');
  assert.equal(await nativeCoreVersion(missing), undefined);
});

test('native protocol version', native, async () => {
  assert.equal(await nativeCoreVersion({ bin }), 'mute-core/1');
});

test('native update verifier accepts, then rejects downgrade and tamper', native, async () => {
  assert.equal(await verifyUpdate(manifest, { bin }), 'metadata');
  await assert.rejects(verifyUpdate({ ...manifest, version: '0.10.28' }, { bin }), /not-newer/);
  const dir = mkdtempSync(join(tmpdir(), 'mute-native-'));
  const path = join(dir, 'artifact.bin');
  writeFileSync(path, 'artifact');
  assert.equal(await verifyUpdate({ ...manifest, path }, { bin }), 'file');
  writeFileSync(path, 'tampered');
  await assert.rejects(verifyUpdate({ ...manifest, path }, { bin }), /file-digest-mismatch/);
});

test('native ledger hash and provenance policy', native, async () => {
  const hash = await ledgerHash(
    {
      prev: '0'.repeat(64),
      seq: 0,
      atMs: 1_700_000_000_000,
      kind: 'event',
      source: 'owner',
      payload: 'x',
    },
    { bin },
  );
  assert.match(hash ?? '', /^[a-f0-9]{64}$/);
  assert.equal(await provenancePolicy('send_email', ['owner'], { bin }), 'allow');
  assert.equal(await provenancePolicy('send_email', ['owner', 'web'], { bin }), 'deny');
  assert.equal(await provenancePolicy('pay_invoice', ['owner'], { bin }), 'confirm');
});

test('native Arabic BM25 search folds ة/ه', native, async () => {
  const hits = await nativeSearch(
    [
      { id: 'a', text: 'اجتماع الفريق في المدرسة' },
      { id: 'b', text: 'المدرسه مغلقة يوم الجمعة' },
      { id: 'c', text: 'budget meeting tomorrow' },
    ],
    'المدرسة',
    10,
    { bin },
  );
  assert.deepEqual((hits ?? []).map((hit) => hit.id).sort(), ['a', 'b']);
});

test('batch anchor without a binary anchors nothing (evidence gate stays shut)', async () => {
  const missing = { bin: join(tmpdir(), 'mute-core-does-not-exist-07') };
  const entries = [
    { atMs: 1_700_000_000_000, kind: 'receipt' as const, source: 'tool' as const, payload: 'a' },
  ];
  assert.equal(
    await ledgerAnchorBatch({ prev: '0'.repeat(64), seq: 0, entries }, missing),
    undefined,
  );
  // Invalid input is undefined even before any spawn: empty batch,
  // oversized payload, non-integer seq.
  assert.equal(
    await ledgerAnchorBatch({ prev: '0'.repeat(64), seq: 0, entries: [] }, missing),
    undefined,
  );
  assert.equal(
    await ledgerAnchorBatch(
      {
        prev: '0'.repeat(64),
        seq: 0,
        entries: [{ ...entries[0], payload: 'x'.repeat(64 * 1024 + 1) }],
      },
      missing,
    ),
    undefined,
  );
  assert.equal(
    await ledgerAnchorBatch({ prev: '0'.repeat(64), seq: 1.5, entries }, missing),
    undefined,
  );
});

test(
  'batch anchor hashes equal sequential ledgerHash, split-resume same head',
  native,
  async () => {
    const entries = [
      {
        atMs: 1_700_000_000_000,
        kind: 'receipt' as const,
        source: 'tool' as const,
        payload: '{"task":"t1"}',
      },
      {
        atMs: 1_700_000_000_001,
        kind: 'receipt' as const,
        source: 'model' as const,
        payload: 'line1\nline2',
      },
      { atMs: 1_700_000_000_002, kind: 'event' as const, source: 'owner' as const, payload: '' },
    ];
    const hashes = await ledgerAnchorBatch({ prev: '0'.repeat(64), seq: 7, entries }, { bin });
    assert.equal(hashes?.length, 3);
    let prev = '0'.repeat(64);
    for (let i = 0; i < entries.length; i++) {
      prev = (await ledgerHash({ prev, seq: 7 + i, ...entries[i] }, { bin })) ?? '';
      assert.equal(hashes?.[i], prev, `entry ${i}`);
    }
    const first = await ledgerAnchorBatch(
      { prev: '0'.repeat(64), seq: 7, entries: entries.slice(0, 2) },
      { bin },
    );
    const rest = await ledgerAnchorBatch(
      { prev: first?.[1] ?? '', seq: 9, entries: entries.slice(2) },
      { bin },
    );
    assert.equal(rest?.[0], hashes?.[2]);
  },
);
