import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canStart,
  laneLimits,
  nextLane,
  ownerSlot,
  starvationAfterMs,
} from '../src/shared/lane-limits.ts';

test('the ceiling shrinks background first and keeps the owner slot', () => {
  assert.deepEqual(laneLimits({ owner: 1, scheduled: 3, background: 2 }, 6), {
    owner: 1,
    scheduled: 3,
    background: 2,
  });
  assert.deepEqual(laneLimits({ owner: 1, scheduled: 3, background: 2 }, 3), {
    owner: 1,
    scheduled: 2,
    background: 0,
  });
  assert.deepEqual(laneLimits({ owner: 4, scheduled: 3, background: 2 }, 5), {
    owner: 4,
    scheduled: 1,
    background: 0,
  });
});

test('the owner slot is always at least one', () => {
  assert.equal(ownerSlot, 1);
  assert.equal(laneLimits({}, 1).owner, 1);
  assert.equal(laneLimits({ owner: 0, scheduled: 2, background: 2 }, 2).owner, 1);
});

test('a ceiling that cannot hold the owner slot is refused', () => {
  assert.throws(() => laneLimits({}, 0), /owner slot/);
  assert.throws(() => laneLimits({}, 2.5), /owner slot/);
});

test('a lane starts a task only while it has room', () => {
  const limits = { owner: 1, scheduled: 2, background: 1 };
  assert.equal(canStart('owner', 0, limits), true);
  assert.equal(canStart('owner', 1, limits), false);
  assert.equal(canStart('scheduled', 1, limits), true);
  assert.equal(canStart('scheduled', 2, limits), false);
  assert.throws(() => canStart('background', -1, limits), /whole number/);
});

test('the owner goes first, then scheduled work, then background work', () => {
  const queues = [
    { lane: 'background' as const, waiting: 2, oldestWaitMs: 1_000 },
    { lane: 'scheduled' as const, waiting: 1, oldestWaitMs: 2_000 },
    { lane: 'owner' as const, waiting: 1, oldestWaitMs: 10 },
  ];
  assert.equal(nextLane(queues), 'owner');
  assert.equal(nextLane(queues.slice(0, 2)), 'scheduled');
  assert.equal(nextLane([]), null);
  assert.equal(nextLane([{ lane: 'owner', waiting: 0, oldestWaitMs: 0 }]), null);
});

test('nothing waits forever: the longest wait jumps the queue', () => {
  assert.equal(starvationAfterMs, 900_000);
  const queues = [
    { lane: 'owner' as const, waiting: 1, oldestWaitMs: 100 },
    { lane: 'background' as const, waiting: 1, oldestWaitMs: starvationAfterMs + 5_000 },
  ];
  assert.equal(nextLane(queues), 'background');
});
