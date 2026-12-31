// A message that arrives before the model can answer is held, and the decision is pure so it can be
// Pinned here: what waits, what does not, and what the owner is told while it waits.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  heldTurnOf,
  holdForModel,
  holdsATurn,
  refusalFor,
  turnCanStart,
} from '../src/shared/model-hold.ts';

test('a message waits while the road is coming', () => {
  for (const phase of ['waiting', 'downloading', 'starting', 'loading']) {
    const hold = holdForModel({ configured: false, local: { phase, message: 'Downloading.' } });
    assert.ok(hold, phase);
    assert.equal(hold.phase, phase);
    assert.equal(hold.message, 'Downloading.');
  }
});

test('an install with a model of its own never waits', () => {
  for (const phase of ['waiting', 'downloading', 'starting', 'loading', 'ready'])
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
  for (const phase of ['waiting', 'downloading', 'starting', 'loading'])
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

test('a keyless install whose model is ready can start a conversation', () => {
  // The composer reads this flag. If it goes back to "the owner has a provider", a person with no
  // key cannot type at all, and nothing else in this file notices: that is why the rule is a
  // function with a test rather than an expression inside composition.
  assert.equal(turnCanStart({ configured: false, local: { phase: 'ready' } }), true);
  for (const phase of ['not-installed', 'waiting', 'downloading', 'starting', 'loading'])
    assert.equal(turnCanStart({ configured: false, local: { phase } }), true, phase);
});

test('a road that has stopped trying does not open the composer', () => {
  for (const phase of ['cannot-run', 'failed', 'off'])
    assert.equal(turnCanStart({ configured: false, local: { phase } }), false, phase);
  assert.equal(turnCanStart({ configured: false }), false, 'no road and no provider');
  assert.equal(turnCanStart({ configured: false, local: {} }), false, 'a report with no phase');
});

test('a provider of the owner own opens it whatever the road is doing', () => {
  for (const phase of ['cannot-run', 'failed', 'off', 'ready'])
    assert.equal(turnCanStart({ configured: true, local: { phase } }), true, phase);
});

// The held line under a message belongs to one turn: the newest one, and only when the model is what
// it is waiting on. These cases are the revert guard for that - drop the reason check, or take any
// waiting turn in the list, and one of them fails.
test('the held line belongs to the newest turn when the model is why it waits', () => {
  const turn = { id: 'newest', status: 'waiting', waitingReason: 'model' };
  assert.equal(heldTurnOf([turn, { id: 'older', status: 'succeeded' }]), turn);
});

test('a question that happens to be waiting never draws the held line', () => {
  // The page used to take the newest waiting turn anywhere in the list, so a question waiting for an
  // Answer while the model was downloading drew the model's hold over it.
  assert.equal(
    heldTurnOf([
      { id: 'newest', status: 'waiting', waitingReason: 'question' },
      { id: 'older', status: 'waiting', waitingReason: 'model' },
    ]),
    undefined,
  );
});

test('an older waiting turn is not the one a person is looking at', () => {
  assert.equal(
    heldTurnOf([
      { id: 'newest', status: 'succeeded', waitingReason: null },
      { id: 'older', status: 'waiting', waitingReason: 'model' },
    ]),
    undefined,
  );
  assert.equal(heldTurnOf([]), undefined);
});

test('a phase that carries a turn is exactly the set the held line may appear in', () => {
  // Ties the line to turnCanStart rather than to a second list: every phase that can start a turn is
  // a phase where a held turn can exist, and a phase that cannot start one can never hold one.
  for (const phase of ['waiting', 'downloading', 'starting']) {
    assert.equal(turnCanStart({ configured: false, local: { phase } }), true, phase);
    assert.equal(holdsATurn({ configured: false, local: { phase } }), true, phase);
  }
  // The two phases that carry a turn without holding one: `not-installed` is the server's name for
  // the state the client is told as `waiting`, and `ready` has nothing to wait for.
  for (const phase of ['not-installed', 'ready']) {
    assert.equal(turnCanStart({ configured: false, local: { phase } }), true, phase);
    assert.equal(holdsATurn({ configured: false, local: { phase } }), false, phase);
  }
  for (const phase of ['off', 'cannot-run', 'failed', undefined]) {
    assert.equal(turnCanStart({ configured: false, local: { phase } }), false, String(phase));
    assert.equal(holdsATurn({ configured: false, local: { phase } }), false, String(phase));
  }
  assert.equal(holdsATurn({ configured: true, local: { phase: 'downloading' } }), false);
});

test('a model that is up and has not answered yet is a wait, not a failure', () => {
  // The phase the whole defect was missing. `loading` holds the turn and keeps the composer open,
  // because the probe has a deadline and a person is waiting; `failed` is what that deadline turns
  // into, and it is the phase that carries the way in.
  const hold = holdForModel({
    configured: false,
    local: { phase: 'loading', message: 'Loading Mute on this computer.' },
  });
  assert.ok(hold, 'a loading road holds the turn');
  assert.equal(hold.message, 'Loading Mute on this computer.');
  assert.equal(refusalFor({ configured: false, local: { phase: 'loading' } }), undefined);
  assert.equal(turnCanStart({ configured: false, local: { phase: 'loading' } }), true);
  assert.equal(
    holdForModel({ configured: false, local: { phase: 'loading' } })?.message,
    'The model for this computer is still being set up. Your message is saved, and I will answer it as soon as it is ready.',
    'a loading road with no sentence of its own still says something true',
  );
});
