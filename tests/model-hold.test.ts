// A message that arrives before the model can answer is held, and the decision is pure so it can be
// pinned here: what waits, what does not, and what the owner is told while it waits.

import assert from 'node:assert/strict';
import test from 'node:test';
import { holdForModel } from '../src/shared/model-hold.ts';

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
