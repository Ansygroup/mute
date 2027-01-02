// The instrument that separates a blocked main process from a late message. A --quit that arrived 137
// seconds late on Windows left no other trace, because a blocked loop writes nothing: the diagnostics
// queue behind the same block. These cases watch the two behaviours that make the instrument usable -
// a real block is reported with its length and the phase it started in, and a healthy loop says nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { gapShape, gapShapeSentence, watchEventLoop } from '../main/event-loop-watch.mjs';

test('a blocked loop is reported, with how long it was blocked and where the app was', async () => {
  const gaps = [];
  const stop = watchEventLoop({
    tickMs: 50,
    gapMs: 150,
    onGap: (gap) => gaps.push(gap),
    describe: () => ({ phase: 'preparing', stage: 'storage' }),
  });
  const until = Date.now() + 400;
  while (Date.now() < until) {
    // Blocking on purpose: this is what a synchronous call in the main process does to the app.
  }
  await new Promise((accept) => setTimeout(accept, 150));
  stop();
  assert.ok(gaps.length >= 1, 'a 400ms block against a 150ms threshold was not reported');
  assert.ok(gaps[0].lateMs >= 300, `the gap was under-measured: ${gaps[0].lateMs}`);
  assert.equal(gaps[0].phase, 'preparing');
  assert.equal(gaps[0].stage, 'storage');
});

test('a healthy loop reports nothing', async () => {
  const gaps = [];
  const stop = watchEventLoop({ tickMs: 20, gapMs: 200, onGap: (gap) => gaps.push(gap) });
  await new Promise((accept) => setTimeout(accept, 300));
  stop();
  assert.deepEqual(gaps, [], 'a loop that kept ticking was reported as blocked');
});

test('a describe that throws does not take the watcher down', async () => {
  const stop = watchEventLoop({
    tickMs: 20,
    gapMs: 60,
    onGap: () => {},
    describe: () => {
      throw new Error('no phase yet');
    },
  });
  const until = Date.now() + 200;
  while (Date.now() < until) {
    // Block again, so the throwing describe is actually reached.
  }
  await new Promise((accept) => setTimeout(accept, 100));
  stop();
  assert.ok(true, 'the watcher survived a describe that threw');
});

test('a gap carries the window it covers, so a profile can say whether the thread was busy', async () => {
  const gaps = [];
  const stop = watchEventLoop({
    tickMs: 20,
    gapMs: 200,
    onGap: (gap) => gaps.push(gap),
    describe: () => ({ phase: 'ready' }),
  });
  const blockedUntil = Date.now() + 300;
  while (Date.now() < blockedUntil) {
    // Busy-wait: the loop cannot run its timer, which is what a gap is.
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  stop();
  assert.equal(gaps.length, 1, 'one gap was reported');
  const [gap] = gaps;
  assert.ok(typeof gap.from === 'string' && typeof gap.to === 'string', 'the window is on the gap');
  const from = Date.parse(gap.from);
  const to = Date.parse(gap.to);
  assert.ok(Number.isFinite(from) && Number.isFinite(to), 'both ends parse');
  assert.ok(Math.abs(to - from - gap.lateMs) < 50, 'the window is as long as the gap it describes');
});

/*
 * The gap's shape, which is the part a person waits on: a timer that arrives late because the wall
 * clock stepped costs nobody anything, and calling that a block is the mistake the night of 1 January
 * was spent on. The fake clocks below are the only way to produce a clock step on purpose.
 */
const sleep = (ms) => new Promise((accept) => setTimeout(accept, ms));

test('a wall clock that jumps on its own is a clock step, not a block', async () => {
  const gaps = [];
  let wallOffset = 0;
  const stop = watchEventLoop({
    tickMs: 20,
    gapMs: 150,
    onGap: (gap) => gaps.push(gap),
    wall: () => Date.now() + wallOffset,
    mono: () => process.hrtime.bigint(),
  });
  await sleep(80);
  // The wall steps forward five seconds; `process.hrtime` does not follow a clock step.
  wallOffset = 5_000;
  await sleep(120);
  stop();
  assert.ok(gaps.length >= 1, 'a five second wall jump against a 150ms threshold was not reported');
  assert.equal(gaps[0].shape, 'clock-step');
  assert.ok(gaps[0].lateMs > 4_000, `the wall lateness was under-measured: ${gaps[0].lateMs}`);
  assert.ok(
    gaps[0].monoMs < 500,
    `the monotonic clock was reported as moving with the wall: ${gaps[0].monoMs}ms`,
  );
});

test('a gap where both clocks moved together is reported as one, not as a clock step', async () => {
  const gaps = [];
  let wallOffset = 0;
  let monoOffset = 0n;
  const stop = watchEventLoop({
    tickMs: 20,
    gapMs: 150,
    onGap: (gap) => gaps.push(gap),
    wall: () => Date.now() + wallOffset,
    mono: () => process.hrtime.bigint() + monoOffset,
  });
  await sleep(80);
  // Both clocks step: this is the shape a suspended process or a blocked thread leaves.
  wallOffset = 5_000;
  monoOffset = 5_000n * 1_000_000n;
  await sleep(120);
  stop();
  assert.ok(gaps.length >= 1, 'a five second gap against a 150ms threshold was not reported');
  assert.equal(gaps[0].shape, 'clocks-agree');
  assert.ok(
    Math.abs(gaps[0].monoMs - gaps[0].lateMs) < 250,
    `the two clocks disagreed by ${gaps[0].lateMs - gaps[0].monoMs}ms on a gap that moved both`,
  );
});

test('the shape flips at the tolerance and nowhere else', () => {
  assert.equal(gapShape({ lateMs: 9_537, monoMs: 9_520 }), 'clocks-agree');
  assert.equal(gapShape({ lateMs: 9_537, monoMs: 120 }), 'clock-step');
  // Inside the tolerance is agreement: timer delivery is not precise enough to claim more.
  assert.equal(gapShape({ lateMs: 5_000, monoMs: 4_800, toleranceMs: 250 }), 'clocks-agree');
  assert.equal(gapShape({ lateMs: 5_000, monoMs: 4_700, toleranceMs: 250 }), 'clock-step');
  // The gap that started all of this: 9.5s of wall with nothing on the stack is not a clock step.
  assert.equal(gapShape({ lateMs: 9_537, monoMs: 9_537 }), 'clocks-agree');
});

test('the sentence carries both numbers and does not claim more than the clocks can say', () => {
  const stepped = gapShapeSentence({ shape: 'clock-step', lateMs: 9_537, monoMs: 120 });
  assert.match(stepped, /wall clock advanced 9\.5s/);
  assert.match(stepped, /monotonic clock 0\.1s/);
  assert.match(stepped, /clock stepped/);
  assert.doesNotMatch(stepped, /was blocked/);

  const agreed = gapShapeSentence({ shape: 'clocks-agree', lateMs: 9_537, monoMs: 9_537 });
  assert.match(agreed, /no clock stepped/);
  // The two clocks cannot separate a blocked thread from a process that was not scheduled, and the
  // sentence says so rather than picking one.
  assert.match(agreed, /only the profile can say which/);
});
