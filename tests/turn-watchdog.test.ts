import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultWatchdogLimits,
  markProgress,
  stallReport,
  watchdogState,
} from '../src/shared/turn-watchdog.ts';

const start = { startedAt: 1_000, lastProgressAt: 1_000, lastStep: 'Opened the page.' };

test('the default limits warn at five minutes and abandon at twenty', () => {
  assert.deepEqual(defaultWatchdogLimits, { stalledAfterMs: 300_000, abandonAfterMs: 1_200_000 });
});

test('a turn that keeps making progress is fine', () => {
  assert.equal(watchdogState(start, defaultWatchdogLimits, 1_000 + 299_999), 'ok');
});

test('a turn with no progress for the stall time is stalled', () => {
  assert.equal(watchdogState(start, defaultWatchdogLimits, 1_000 + 300_000), 'stalled');
  assert.equal(watchdogState(start, defaultWatchdogLimits, 1_000 + 1_199_999), 'stalled');
});

test('a turn with no progress for the abandon time is abandoned', () => {
  assert.equal(watchdogState(start, defaultWatchdogLimits, 1_000 + 1_200_000), 'abandoned');
});

test('marking progress moves the clock and names the step', () => {
  const moved = markProgress(start, '  Filled the form.  ', 50_000);
  assert.deepEqual(moved, {
    startedAt: 1_000,
    lastProgressAt: 50_000,
    lastStep: 'Filled the form.',
  });
  assert.equal(watchdogState(moved, defaultWatchdogLimits, 50_000 + 10_000), 'ok');
  assert.throws(() => markProgress(start, '   ', 1), /step/);
});

test('the limits are checked and the report names the last step', () => {
  assert.throws(
    () => watchdogState(start, { stalledAfterMs: 0, abandonAfterMs: 1 }, 0),
    /positive stall time/,
  );
  assert.throws(
    () => watchdogState(start, { stalledAfterMs: 10, abandonAfterMs: 5 }, 0),
    /positive stall time/,
  );
  assert.equal(
    stallReport(start, 1_000 + 180_000),
    'No progress for 3 minutes. Last step reached: Opened the page.',
  );
});
