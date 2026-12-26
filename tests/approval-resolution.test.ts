import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isResolutionOutcome,
  renewsAfter,
  resolutionLine,
} from '../src/shared/approval-resolution.ts';

// The state machine for a row Mute could not confirm. An uncertain row is terminal today, so the
// owner's check has nowhere to go; the resolution is the transition out of it, and the only thing it
// changes is whether the same action may be asked for again.

test('an action the owner found did not run may be asked for again', () => {
  assert.equal(renewsAfter('resolved', 'did_not_run'), true);
});

test('an action the owner found did run is finished, and is never asked for again', () => {
  assert.equal(renewsAfter('resolved', 'ran'), false);
});

test('expired leaves the action undone, which is what its card already said', () => {
  assert.equal(renewsAfter('expired'), true);
});

test('every state that has not ended leaves the action alone', () => {
  for (const status of ['pending', 'confirmed', 'executing', 'uncertain', 'declined', 'used'])
    assert.equal(renewsAfter(status), false, status);
  assert.equal(renewsAfter('completed'), false);
});

test('a resolved row with no outcome blocks, because nothing says it did not run', () => {
  assert.equal(renewsAfter('resolved'), false);
  assert.equal(renewsAfter('resolved', null), false);
  assert.equal(renewsAfter('resolved', 'something_else'), false);
});

test('the card says what the owner found, in his act and not Mute’s guess', () => {
  assert.match(
    resolutionLine({ outcome: 'ran', at: '2026-12-26T10:00:00.000Z' }),
    /^You checked this\. It ran\./,
  );
  assert.match(
    resolutionLine({ outcome: 'did_not_run', at: '2026-12-26T10:00:00.000Z' }),
    /^You checked this\. It did not run\./,
  );
});

test('only the two outcomes a person can report are accepted', () => {
  assert.equal(isResolutionOutcome('ran'), true);
  assert.equal(isResolutionOutcome('did_not_run'), true);
  for (const value of ['completed', '', null, undefined, 1, {}])
    assert.equal(isResolutionOutcome(value), false, String(value));
});
