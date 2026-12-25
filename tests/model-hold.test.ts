// A message that arrives before the model can answer is held, and the decision is pure so it can be
// Pinned here: what waits, what does not, and what the owner is told while it waits.

import assert from 'node:assert/strict';
import test from 'node:test';
import { heldTurnOf, holdForModel, refusalFor } from '../src/shared/model-hold.ts';

test('a message waits while the road is coming', () => {
  for (const phase of ['waiting', 'downloading', 'starting']) {
    const hold = holdForModel({ configured: false, local: { phase, message: 'Downloading.' } });
    assert.ok(hold, phase);
    assert.equal(hold.phase, phase);
    assert.equal(hold.message, 'Downloading.');
  }
});

test('an install with a model of its own never waits', () => {
  for (const phase of ['waiting', 'downloading', 'starting', 'ready'])
    assert.equal(holdForModel({ configured: true, local: { phase } }), undefined, phase);
});

test('a ready, off, or stopped road never holds a turn', () => {
  // `off` means the owner turned the road off, and the two terminal phases mean it stopped trying:
  // A turn held on any of those would wait for something that is not coming.
  for (const phase of ['ready', 'off', 'failed', 'cannot-run'])
    assert.equal(holdForModel({ configured: false, local: { phase } }), undefined, phase);
  assert.equal(holdForModel({ configured: false }), undefined);
});

test('a phase with no sentence of its own still says something true', () => {
  const hold = holdForModel({ configured: false, local: { phase: 'downloading' } });
  assert.ok(hold);
  assert.match(hold.message, /still being set up/);
  assert.match(hold.message, /will answer it as soon as it is ready/);
});

test('a blank sentence is replaced rather than shown', () => {
  const hold = holdForModel({ configured: false, local: { phase: 'starting', message: '   ' } });
  assert.ok(hold);
  assert.match(hold.message, /still being set up/);
});

test('the message route accepts while the model is coming and refuses when it is not', () => {
  // The gate and the hold have to agree: a phase that holds must not refuse, or the turn that would
  // be held is never created and the person's message is thrown away.
  for (const phase of ['waiting', 'downloading', 'starting'])
    assert.equal(refusalFor({ configured: false, local: { phase } }), undefined, phase);
  assert.equal(refusalFor({ configured: true, local: { phase: 'failed' } }), undefined);
});

test('a model that is running carries a message with no provider of the owner own', () => {
  // The state this whole road exists for: the download finished, the server is up, and the owner has
  // no key. The keyless row points at that server, so the route has to accept the message. Refusing
  // here answered nothing on a ready keyless install, which is worse than the wait it replaced.
  assert.equal(refusalFor({ configured: false, local: { phase: 'ready' } }), undefined);
  assert.equal(holdForModel({ configured: false, local: { phase: 'ready' } }), undefined);
});

test('a road that stopped trying refuses in its own words', () => {
  assert.equal(
    refusalFor({
      configured: false,
      local: { phase: 'cannot-run', message: 'This computer has 2 GB of memory.' },
    }),
    'This computer has 2 GB of memory.',
  );
  assert.equal(
    refusalFor({ configured: false, local: { phase: 'failed' } }),
    'Add an AI provider in Settings, or turn on the free tier, before starting a conversation.',
  );
  assert.equal(
    refusalFor({ configured: false, local: { phase: 'off' } }),
    'Add an AI provider in Settings, or turn on the free tier, before starting a conversation.',
  );
});

test('the held line belongs to the newest turn, in the order the server sends it', () => {
  // The array is newest-first: app.ts builds `turns: [...turns.rows, ...olderTurns]` and turns.rows
  // is ORDER BY created_at DESC, so index 0 is the newest and the tests below are written that way.
  // A question that happens to be waiting is not a model hold, whatever the phase says.
  assert.equal(
    heldTurnOf([
      { id: 'newest', status: 'waiting', waitingReason: 'question' },
      { id: 'older', status: 'succeeded' },
    ]),
    undefined,
  );
  assert.equal(
    heldTurnOf([
      { id: 'newest', status: 'waiting', waitingReason: 'approval' },
      { id: 'older', status: 'succeeded' },
    ]),
    undefined,
  );
  // An older held turn does not stand in for the newest one: the line follows what is running now.
  assert.equal(
    heldTurnOf([
      { id: 'newest', status: 'succeeded' },
      { id: 'older', status: 'waiting', waitingReason: 'model' },
    ]),
    undefined,
  );
  // And the newest turn waiting on the model is the one the line belongs to - the turn at index 0,
  // which is the message a person is looking at.
  const held = { id: 'newest', status: 'waiting', waitingReason: 'model' };
  const picked = heldTurnOf([held, { id: 'older', status: 'succeeded' }]);
  assert.equal(picked?.id, 'newest');
  assert.deepEqual(picked, held);
  assert.equal(heldTurnOf([]), undefined);
});
