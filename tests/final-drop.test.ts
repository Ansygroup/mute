import assert from 'node:assert/strict';
import test from 'node:test';
import { deliversDroppedFinal, recordsSilentRun } from '../src/shared/final-drop.ts';

const answer = 'The three invoices this week came to 4,180 EGP; the largest was the host.';

test('an answer a scheduled run wrote but never sent is delivered', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'succeeded',
      droppedFinal: answer,
      ownerScheduled: true,
      delivered: false,
    }),
    answer,
  );
});

test('work nobody asked for keeps its silence', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'succeeded',
      droppedFinal: answer,
      ownerScheduled: false,
      delivered: false,
    }),
    undefined,
  );
});

test('a run that already delivered is not made to speak twice', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'succeeded',
      droppedFinal: answer,
      ownerScheduled: true,
      delivered: true,
    }),
    undefined,
  );
});

test('a failed turn is left to the failure path', () => {
  assert.equal(
    deliversDroppedFinal({
      status: 'failed',
      droppedFinal: answer,
      ownerScheduled: true,
      delivered: false,
    }),
    undefined,
  );
});

test('an empty or blank answer is not a message', () => {
  for (const droppedFinal of [undefined, '', '   \n  '])
    assert.equal(
      deliversDroppedFinal({
        status: 'succeeded',
        ...(droppedFinal === undefined ? {} : { droppedFinal }),
        ownerScheduled: true,
        delivered: false,
      }),
      undefined,
    );
});

test('a background run that delivered nothing and declared nothing is recorded', () => {
  assert.equal(
    recordsSilentRun({ background: true, declaredSilent: false, delivered: false, dropped: false }),
    true,
  );
});

test('a run that delivered, declared silence or delivered a dropped answer is not', () => {
  for (const input of [
    { background: true, declaredSilent: false, delivered: true, dropped: false },
    { background: true, declaredSilent: true, delivered: false, dropped: false },
    { background: true, declaredSilent: false, delivered: false, dropped: true },
    { background: false, declaredSilent: false, delivered: false, dropped: false },
  ])
    assert.equal(recordsSilentRun(input), false);
});
