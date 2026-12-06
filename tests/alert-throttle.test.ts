import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldAlert } from '../src/shared/alert-throttle.ts';

const failing = { status: 'failing' as const, lastAlertAt: 1_000_000 };
const resolved = { status: 'resolved' as const, lastAlertAt: 1_000_000 };
const window = 60_000;

test('a failure seen for the first time alerts as new', () => {
  assert.deepEqual(shouldAlert({ previous: null, next: failing, now: 0, windowMs: window }), {
    alert: true,
    reason: 'new',
  });
});

test('the same failure stays quiet inside the window', () => {
  assert.deepEqual(
    shouldAlert({ previous: failing, next: failing, now: 1_030_000, windowMs: window }),
    { alert: false, reason: null },
  );
});

test('the same failure alerts again once the window has passed', () => {
  assert.deepEqual(
    shouldAlert({ previous: failing, next: failing, now: 1_060_000, windowMs: window }),
    { alert: true, reason: 'window' },
  );
  assert.deepEqual(
    shouldAlert({
      previous: { status: 'failing', lastAlertAt: null },
      next: failing,
      now: 0,
      windowMs: window,
    }),
    { alert: true, reason: 'window' },
  );
});

test('a failure that comes back after a recovery alerts as regressed', () => {
  assert.deepEqual(
    shouldAlert({ previous: resolved, next: failing, now: 1_000_001, windowMs: window }),
    { alert: true, reason: 'regressed' },
  );
});

test('a recovery never alerts and a broken window is refused', () => {
  assert.deepEqual(
    shouldAlert({ previous: failing, next: resolved, now: 1_000_001, windowMs: window }),
    {
      alert: false,
      reason: null,
    },
  );
  assert.throws(
    () => shouldAlert({ previous: null, next: failing, now: 0, windowMs: -1 }),
    /zero or more/,
  );
});
