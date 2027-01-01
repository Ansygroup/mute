// The instrument that separates a blocked main process from a late message. A --quit that arrived 137
// seconds late on Windows left no other trace, because a blocked loop writes nothing: the diagnostics
// queue behind the same block. These cases watch the two behaviours that make the instrument usable -
// a real block is reported with its length and the phase it started in, and a healthy loop says nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { watchEventLoop } from '../main/event-loop-watch.mjs';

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
