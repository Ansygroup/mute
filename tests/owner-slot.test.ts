import assert from 'node:assert/strict';
import test from 'node:test';
import { admit, nextToRun, starved } from '../src/shared/owner-slot.ts';

test('the owner is admitted whenever a slot is free', () => {
  assert.equal(admit([], 2, 'owner'), true);
  assert.equal(admit(['background'], 2, 'owner'), true);
  assert.equal(admit(['background', 'scheduled'], 2, 'owner'), false);
});

test('other work leaves one slot for the owner', () => {
  assert.equal(admit([], 2, 'background'), true);
  assert.equal(admit(['background'], 2, 'background'), false);
  assert.equal(admit([], 1, 'scheduled'), false);
});

test('once the owner holds a slot, the rest of the capacity is open', () => {
  assert.equal(admit(['owner'], 2, 'scheduled'), true);
  assert.equal(admit(['owner', 'scheduled'], 2, 'background'), false);
  assert.equal(admit(['owner'], 3, 'background'), true);
});

test('a capacity that cannot hold work admits nothing', () => {
  for (const capacity of [0, -1, Number.NaN]) assert.equal(admit([], capacity, 'owner'), false);
});

test('the next work to run follows the priority order', () => {
  assert.equal(nextToRun(['background', 'scheduled', 'owner']), 'owner');
  assert.equal(nextToRun(['background', 'scheduled']), 'scheduled');
  assert.equal(nextToRun(['background']), 'background');
  assert.equal(nextToRun([]), undefined);
});

test('long-waiting background work is not starved', () => {
  const waiting = [
    { kind: 'scheduled' as const, waitedMs: 10 },
    { kind: 'background' as const, waitedMs: 900 },
    { kind: 'background' as const, waitedMs: 400 },
  ];
  assert.deepEqual(starved(waiting, 600), { kind: 'background', waitedMs: 900 });
  assert.equal(starved(waiting, 1000), undefined);
});

test('the owner is never treated as starved, and a bad limit starves nobody', () => {
  assert.equal(starved([{ kind: 'owner' as const, waitedMs: 5000 }], 600), undefined);
  assert.equal(starved([{ kind: 'background' as const, waitedMs: 5000 }], 0), undefined);
});
