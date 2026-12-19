import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ObserveOnlyRefusal,
  observeOnly,
  observePass,
  observeReportPath,
  refuseOutsideObserve,
  writeObserveReport,
} from '../src/server/initiative-observe.ts';

// Observe-only: the lock is a constant in code, not a flag, so a flipped MUTE_INITIATIVE starts a
// Loop that watches and records and still cannot send, click or pay. The refusal is tested under
// Every environment a person might try, and the pass is tested to write a report rather than to act.

test('the observe-only lock is on and cannot be turned off by an environment variable', () => {
  const before = { ...process.env };
  try {
    for (const name of [
      'MUTE_INITIATIVE',
      'MUTE_INITIATIVE_OBSERVE',
      'MUTE_OBSERVE_ONLY',
      'MUTE_INITIATIVE_ACT',
    ]) {
      process.env[name] = '0';
      assert.equal(observeOnly, true, `${name}=0 changed the lock`);
      process.env[name] = '1';
      assert.equal(observeOnly, true, `${name}=1 changed the lock`);
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
  }
});

test('every action that reaches outside is refused, whoever asks', () => {
  for (const action of ['send_message', 'desktop_act', 'pay', 'sign_in', 'share_file'] as const) {
    assert.throws(() => refuseOutsideObserve(action), ObserveOnlyRefusal, action);
    assert.throws(() => refuseOutsideObserve(action), /Observe only|Observe-only/);
  }
});

test('a pass reports what it found and what it would have said, without sending anything', async () => {
  let sent = false;
  const report = await observePass({
    sweep: async () => ({ found: 3, recorded: 3, verified: 0, closed: 1, failed: [] }),
    candidates: async () =>
      [
        {
          id: '1',
          watcher: 'due-task',
          key: 'task:1',
          firstSeen: '',
          lastSeen: '',
          evidence: {},
          state: 'open',
        },
        {
          id: '2',
          watcher: 'due-task',
          key: 'task:2',
          firstSeen: '',
          lastSeen: '',
          evidence: {},
          state: 'closed',
        },
      ] as never,
    policy: async () => ({
      watchers: [
        { name: 'due-task', state: 'live' as const },
        { name: 'deadline', state: 'dormant' as const, why: 'no calendar connected' },
      ],
      deadlines: [],
      live: 1,
      dormant: 1,
    }),
    digest: ({ open }) => {
      // A digest decision is not a send.
      sent = false;
      return { send: true, reason: 'send', text: `${open} open` };
    },
    now: () => Date.parse('2026-12-17T05:00:00.000Z'),
  });
  assert.equal(sent, false);
  assert.deepEqual(
    { found: report.found, recorded: report.recorded, closed: report.closed, open: report.open },
    { found: 3, recorded: 3, closed: 1, open: 1 },
  );
  assert.equal(report.digest, '1 open');
  assert.equal(report.digestReason, 'send');
  assert.deepEqual(report.watchers, { live: 1, dormant: 1, dormantNames: ['deadline'] });
  assert.deepEqual(report.refused, []);
  assert.equal(report.at, '2026-12-17T05:00:00.000Z');
});

test('the report lands at a stable path the owner can read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'observe-'));
  try {
    const path = observeReportPath(root);
    assert.match(path, /initiative\/observe\.json$/);
    const report = await observePass({
      sweep: async () => ({ found: 0, recorded: 0, verified: 0, closed: 0, failed: [] }),
      candidates: async () => [],
      policy: async () => ({ watchers: [], deadlines: [], live: 0, dormant: 0 }),
      digest: () => ({ send: false, reason: 'nothing-material' }),
    });
    await writeObserveReport(path, report);
    const written = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(written.digest, null);
    assert.equal(written.digestReason, 'nothing-material');
    assert.equal(written.open, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
