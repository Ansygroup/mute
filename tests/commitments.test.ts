import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCommitment,
  dueCommitments,
  logProgress,
  reopenCommitment,
  resolveCommitment,
  upsertCommitment,
} from '../src/server/commitments.ts';

const now = 1_700_000_000_000;

test('progress logging never closes the commitment', () => {
  const item = createCommitment({ id: 'd1', kind: 'delivery', title: 'Parcel' }, now);
  const logged = logProgress(item, 'Out for delivery', now + 1);
  assert.equal(logged.status, 'open');
  assert.equal(logged.log.length, 1);
});

test('resolve requires evidence and closes exactly once', () => {
  const item = createCommitment({ id: 'r1', kind: 'reservation', title: 'Table' }, now);
  assert.throws(() => resolveCommitment(item, 'resolved', '  ', now));
  const done = resolveCommitment(item, 'resolved', 'Confirmation email received', now + 2);
  assert.equal(done.status, 'resolved');
  assert.throws(() => resolveCommitment(done, 'cancelled', 'again', now + 3));
  assert.throws(() => logProgress(done, 'late note', now + 3));
});

test('reopen is explicit and keeps history', () => {
  const item = createCommitment({ id: 't1', kind: 'trip', title: 'Flight' }, now);
  const done = resolveCommitment(item, 'cancelled', 'Airline cancelled', now + 1);
  const again = reopenCommitment(done, now + 2);
  assert.equal(again.status, 'open');
  assert.equal(again.resolution, null);
  assert.equal(again.log.length, 1);
});

test('due list is open-only, windowed and soonest first', () => {
  const a = createCommitment({ id: 'a', kind: 'reminder', title: 'A', dueAt: now + 5000 }, now);
  const b = createCommitment({ id: 'b', kind: 'reminder', title: 'B', dueAt: now - 1000 }, now);
  const c = resolveCommitment(
    createCommitment({ id: 'c', kind: 'reminder', title: 'C', dueAt: now }, now),
    'resolved',
    'done',
    now,
  );
  const far = createCommitment({ id: 'f', kind: 'other', title: 'F', dueAt: now + 999_999 }, now);
  assert.deepEqual(
    dueCommitments([a, b, c, far], now, 10_000).map((i) => i.id),
    ['b', 'a'],
  );
});

test('upsert dedupes an open commitment by id', () => {
  const item = createCommitment({ id: 'p1', kind: 'project', title: 'Launch' }, now);
  const first = upsertCommitment([], item);
  assert.equal(first.created, true);
  const second = upsertCommitment(first.items, item);
  assert.equal(second.created, false);
  assert.equal(second.items.length, 1);
});

test('invalid input is refused', () => {
  assert.throws(() => createCommitment({ id: '', kind: 'other', title: 'X' }, now));
  assert.throws(() => createCommitment({ id: 'x', kind: 'nope', title: 'X' }, now));
  assert.throws(() =>
    createCommitment({ id: 'x', kind: 'other', title: 'X', dueAt: Number.NaN }, now),
  );
});
