import assert from 'node:assert/strict';
import test from 'node:test';
import { gapSplitSentence, splitGaps } from '../scripts/lib/gap-split.mjs';

/*
 * The watcher can only measure that its 1 s timer did not fire on time, which happens both when the
 * thread is busy and when the process is not scheduled. On 2027-01-01 a 6.8 s gap covered a window in
 * which the main thread was 100% idle, so every total this lane quoted was an upper bound. These cases
 * hold the split that turns an upper bound into a measurement.
 */

const idle = { id: 1, callFrame: { functionName: '(idle)', url: '' } };
const work = {
  id: 2,
  callFrame: { functionName: 'work', url: 'file:///app/work.mjs', lineNumber: 0 },
};

// One millisecond samples, starting at process start, anchored to a known wall clock.
function profileOf(samples: number[], startIso: string) {
  return {
    startTime: 0,
    nodes: [idle, work],
    samples,
    timeDeltas: samples.map(() => 1000),
    startIso,
  };
}

test('a gap with the loop running is labelled as a block and one without is not', () => {
  const startIso = '2027-01-01T15:00:00.000Z';
  const startMs = Date.parse(startIso);
  // 0-2 s idle, 2-4 s busy, 4-6 s idle.
  const samples = Array.from({ length: 6000 }, (_, index) =>
    index >= 2000 && index < 4000 ? 2 : 1,
  );
  const profile = profileOf(samples, startIso);
  const split = splitGaps(profile, {
    fromMs: startMs,
    gaps: [
      { from: new Date(startMs + 2000).toISOString(), to: new Date(startMs + 4000).toISOString() },
      { from: new Date(startMs + 4000).toISOString(), to: new Date(startMs + 6000).toISOString() },
    ],
  });
  assert.equal(split.measured, true);
  assert.equal(split.gaps.length, 2);
  assert.ok(Math.abs(split.gaps[0].busyMs - 2000) <= 2, 'the busy gap is the busy one');
  assert.equal(split.gaps[0].label, 'the loop was running');
  assert.ok(Math.abs(split.gaps[1].idleMs - 2000) <= 2, 'the idle gap had nothing running');
  assert.equal(split.gaps[1].label, 'the loop did not get its timer');
  assert.equal(split.reportedMs, 4000);
  assert.ok(Math.abs(split.busyMs - 2000) <= 4);
  assert.ok(Math.abs(split.idleMs - 2000) <= 4);
});

test('the sentence quotes both halves, so no total travels without its split', () => {
  const sentence = gapSplitSentence({
    measured: true,
    reportedMs: 6800,
    busyMs: 1200,
    idleMs: 5600,
    gaps: [],
  });
  assert.match(
    sentence,
    /Of the 6\.8s the watcher reported, 1\.2s had the loop running and 5\.6s did not/,
  );
  assert.match(sentence, /different fault from a blocked thread/);
});

test('a run with no profile, or no gaps, says so rather than quoting zero', () => {
  assert.equal(gapSplitSentence(splitGaps(null, { fromMs: 0, gaps: [] })), '');
  const empty = splitGaps({ nodes: [], samples: [], timeDeltas: [] }, { fromMs: 0, gaps: [] });
  assert.equal(empty.measured, false);
  assert.equal(gapSplitSentence(empty), '');
  assert.match(
    gapSplitSentence({ measured: true, reportedMs: 0, busyMs: 0, idleMs: 0, gaps: [] }),
    /no gaps/,
  );
});

/*
 * The sentence follows the numbers, and it did not.
 *
 * It ended with "the loop was not given its timer" whatever the split said, so on the first real
 * data it was read against - 38.4 s reported, 38,353 ms busy, 77 ms idle - it named the opposite
 * fault from the one its own figures describe.
 */
test('the sentence names the fault the numbers show, not the one it was written with', () => {
  const blocked = gapSplitSentence({
    measured: true,
    reportedMs: 38430,
    busyMs: 38353,
    idleMs: 77,
    gaps: [],
  });
  assert.match(
    blocked,
    /Of the 38\.4s the watcher reported, 38\.4s had the loop running and 0\.1s did not/,
  );
  assert.match(blocked, /the thread running, which is a block/);
  assert.doesNotMatch(
    blocked,
    /different fault from a blocked thread/,
    'a gap that was almost entirely the thread was called a timer that did not arrive',
  );

  const idle = gapSplitSentence({
    measured: true,
    reportedMs: 6800,
    busyMs: 1200,
    idleMs: 5600,
    gaps: [],
  });
  assert.match(idle, /different fault from a blocked thread/);
  assert.doesNotMatch(idle, /which is a block/);
});
