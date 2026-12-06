import assert from 'node:assert/strict';
import test from 'node:test';
import { checkInDeadline, checkInState, missedRuns } from '../src/shared/check-in.ts';

const base = { lastAt: 1_000_000, intervalMs: 60_000, graceMs: 10_000 };

test('a check-in on time is ok', () => {
  assert.equal(checkInState({ ...base, now: base.lastAt }), 'ok');
  assert.equal(checkInState({ ...base, now: base.lastAt + 59_999 }), 'ok');
  assert.equal(checkInState({ ...base, now: base.lastAt + 60_000 }), 'ok');
});

test('a check-in inside the grace window is late', () => {
  assert.equal(checkInState({ ...base, now: base.lastAt + 60_001 }), 'late');
  assert.equal(checkInState({ ...base, now: base.lastAt + 70_000 }), 'late');
});

test('a check-in past the deadline is missed', () => {
  assert.equal(checkInState({ ...base, now: base.lastAt + 70_001 }), 'missed');
  assert.equal(checkInDeadline({ ...base, now: 0 }), base.lastAt + 70_000);
});

test('the interval and the grace are checked', () => {
  assert.throws(() => checkInState({ ...base, intervalMs: 0, now: 0 }), /positive number/);
  assert.throws(() => checkInState({ ...base, intervalMs: Number.NaN, now: 0 }), /positive number/);
  assert.throws(() => checkInState({ ...base, graceMs: -1, now: 0 }), /zero or more/);
});

test('the missed count starts at one and grows with each interval', () => {
  assert.equal(missedRuns({ ...base, graceMs: 0, now: base.lastAt + 60_000 }), 0);
  assert.equal(missedRuns({ ...base, graceMs: 0, now: base.lastAt + 60_001 }), 1);
  assert.equal(missedRuns({ ...base, graceMs: 0, now: base.lastAt + 120_000 }), 2);
  assert.equal(missedRuns({ ...base, graceMs: 0, now: base.lastAt + 180_000 }), 3);
});
