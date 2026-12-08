import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { starvationAfterMs } from '../src/shared/lane-limits.ts';
import { browserLaneLimits, browserSlotDecision } from '../src/server/lanes.ts';

// The browser lane hands out a fixed number of slots.
// Before this, whichever project polled first took a freed slot.
// These rules replaced that: a waiting project is served before a later one.
describe('browser lane priority', () => {
  test('the owner keeps a slot that scheduled and background work can never take', () => {
    assert.deepEqual(browserLaneLimits(2), { owner: 1, scheduled: 1, background: 0 });
    assert.deepEqual(browserLaneLimits(4), { owner: 1, scheduled: 3, background: 0 });
    assert.deepEqual(browserLaneLimits(1), { owner: 1, scheduled: 0, background: 0 });
  });

  test('two projects: the one already waiting takes the free slot, the later one waits', () => {
    const limits = browserLaneLimits(3);
    const running = { owner: 0, scheduled: 1, background: 0 };
    const queues = [{ lane: 'scheduled' as const, waiting: 2, oldestWaitMs: 4_000 }];
    const waiting = browserSlotDecision({
      running,
      queues,
      limits,
      waiterClass: 'scheduled',
      arrival: 1_000,
      oldest: 1_000,
    });
    const later = browserSlotDecision({
      running,
      queues,
      limits,
      waiterClass: 'scheduled',
      arrival: 2_000,
      oldest: 1_000,
    });
    assert.deepEqual(waiting, { start: true });
    assert.deepEqual(later, { start: false, blockedBy: 'queue' });
  });

  test('background work takes a slot only when nothing else holds one', () => {
    const limits = browserLaneLimits(2);
    const idle = browserSlotDecision({
      running: { owner: 0, scheduled: 0, background: 0 },
      queues: [],
      limits,
      waiterClass: 'background',
      arrival: 1,
      oldest: 1,
    });
    const busy = browserSlotDecision({
      running: { owner: 0, scheduled: 1, background: 0 },
      queues: [],
      limits,
      waiterClass: 'background',
      arrival: 1,
      oldest: 1,
    });
    assert.deepEqual(idle, { start: true });
    assert.deepEqual(busy, { start: false, blockedBy: 'capacity' });
  });

  test('a background project cannot take the owner slot even when every other slot is busy', () => {
    const decision = browserSlotDecision({
      running: { owner: 1, scheduled: 1, background: 0 },
      queues: [{ lane: 'background', waiting: 1, oldestWaitMs: 0 }],
      limits: browserLaneLimits(2),
      waiterClass: 'background',
      arrival: 1,
      oldest: 1,
    });
    assert.deepEqual(decision, { start: false, blockedBy: 'capacity' });
  });

  test('a project starving past the mark goes before a fresh owner request', () => {
    const decision = browserSlotDecision({
      running: { owner: 0, scheduled: 1, background: 0 },
      queues: [{ lane: 'scheduled', waiting: 1, oldestWaitMs: starvationAfterMs + 1 }],
      limits: browserLaneLimits(3),
      waiterClass: 'owner',
      arrival: 5,
    });
    assert.deepEqual(decision, { start: false, blockedBy: 'class' });
  });

  test('the owner starts at once when the scheduled slots are full', () => {
    const decision = browserSlotDecision({
      running: { owner: 0, scheduled: 1, background: 0 },
      queues: [{ lane: 'scheduled', waiting: 1, oldestWaitMs: 1_000 }],
      limits: browserLaneLimits(2),
      waiterClass: 'owner',
      arrival: 5,
    });
    assert.deepEqual(decision, { start: true });
  });
});
