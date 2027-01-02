import assert from 'node:assert/strict';
import test from 'node:test';
import {
  harnessStarvation,
  overlapMs,
  schedulingVerdict,
} from '../scripts/lib/scheduling-verdict.mjs';

/*
 * Run 53269156496 is the case these exist for. The app's profile said 23.0 s of lateness was 2.6 s
 * of loop and 20.5 s idle, and the harness's own one-second poll lost 55 s in the same minute, in a
 * separate process with a separate event loop. Both were starved, so the machine was - and every
 * report that night called it a product stall.
 */
test('a misspelled key is refused rather than defaulted', () => {
  /*
   * The case that found this: `overlapMs` reads like the right name, and the old signature silently
   * ignored it, so the call returned `idle-alone` and looked considered. A verdict engine that
   * answers confidently when it was handed nothing is the same defect as a regex that matches the
   * wrong shape.
   */
  assert.throws(
    () =>
      schedulingVerdict({
        busyMs: 0,
        idleMs: 20_500,
        harnessLostMs: 54_000,
        overlapMs: 19_000,
      } as never),
    /does not read overlapMs; it reads busyMs, idleMs, harnessLostMs, sharedMs/,
  );
});

test('the starved verdict names the runner, because two processes losing the same seconds is the machine', () => {
  const verdict = schedulingVerdict({
    busyMs: 2552,
    idleMs: 20492,
    harnessLostMs: 55_000,
    sharedMs: 9_891,
  });
  assert.equal(verdict.cause, 'environment');
  assert.match(verdict.sentence, /the runner did not schedule either process/);
  assert.match(verdict.sentence, /20\.5s idle against 2\.6s busy/);
  assert.match(verdict.sentence, /1 s poll lost 55s in the same window/);
  assert.doesNotMatch(verdict.sentence, /the app stalled/);
});

test('a busy window with the harness keeping its timers is the app stalling', () => {
  const verdict = schedulingVerdict({
    busyMs: 18_000,
    idleMs: 1_200,
    harnessLostMs: 0,
    sharedMs: 0,
  });
  assert.equal(verdict.cause, 'app');
  assert.match(verdict.sentence, /the app stalled: 18s of busy main-thread time/);
  assert.doesNotMatch(verdict.sentence, /runner/);
});

test('idle with no shared starvation is neither: the wait was outside the loop', () => {
  const verdict = schedulingVerdict({
    busyMs: 400,
    idleMs: 20_000,
    harnessLostMs: 0,
    sharedMs: 0,
  });
  assert.equal(verdict.cause, 'idle-alone');
  assert.match(verdict.sentence, /the harness kept its own timers through it/);
  assert.doesNotMatch(verdict.sentence, /runner did not schedule/);
});

test('one late timer inside a long idle stretch is a blip, not the machine', () => {
  const verdict = schedulingVerdict({
    busyMs: 300,
    idleMs: 40_000,
    harnessLostMs: 3_200,
    sharedMs: 900,
  });
  assert.equal(verdict.cause, 'idle-alone', 'a 0.9 s overlap cannot carry a 40 s verdict');
});

test('the heartbeat only counts the timers that were actually late', () => {
  const starved = harnessStarvation([
    { gapMs: 0 },
    { gapMs: 1_100 },
    { gapMs: 4_500 },
    { gapMs: 12_000 },
  ]);
  assert.equal(starved.count, 2);
  assert.equal(starved.totalMs, 16_500);
});

test('overlap is measured in wall clock, not in totals', () => {
  const idle = [{ from: 1_000, to: 5_000 }];
  assert.equal(overlapMs(idle, [{ from: 4_000, to: 9_000 }]), 1_000);
  assert.equal(overlapMs(idle, [{ from: 5_001, to: 9_000 }]), 0, 'the next minute proves nothing');
});

test('no measurement says so rather than guessing a cause', () => {
  assert.equal(schedulingVerdict({}).cause, 'unknown');
});
