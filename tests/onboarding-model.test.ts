import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  brainOpeningLine,
  freeEndpointAction,
  freeEndpointNote,
  freeEndpointStepNote,
  keyChoice,
  modelStepContinue,
  pickProviderHint,
  skipProviderNote,
} from '../src/shared/onboarding-model.ts';

test('the model step cannot go on until a provider is connected', () => {
  assert.deepEqual(modelStepContinue({ connected: false }), {
    disabled: true,
    hint: 'Pick a provider to continue',
  });
});

test('a connected provider is the way on', () => {
  assert.deepEqual(modelStepContinue({ connected: true }), { disabled: false });
});

test('the step names a free key and where it stays', () => {
  assert.match(keyChoice.hint, /Groq/);
  assert.match(keyChoice.hint, /stays on this machine/);
});

// The keyless endpoint answers 27 characters and Mute's own prompt is thousands, so a turn that
// Reached it was skipped for size and ended in "no provider can serve" on the 2026-12-22 walk.
// The step keeps one honest sentence about it and no button that cannot finish.
test('the keyless endpoint is described as a limit, not offered as a way past', () => {
  assert.match(freeEndpointStepNote, /very short messages only/);
  assert.match(freeEndpointStepNote, /cannot carry a conversation/);
  assert.doesNotMatch(freeEndpointStepNote, /Use the free endpoint/);
});

test('the hint names the same sentence the button waits for', () => {
  assert.equal(pickProviderHint, 'Pick a provider to continue');
  assert.equal(modelStepContinue({ connected: false }).hint, pickProviderHint);
});

test('a provider step with nothing connected offers a way past itself', () => {
  assert.match(skipProviderNote, /can’t answer anything until a provider is connected/);
  assert.match(skipProviderNote, /Settings/);
  assert.doesNotMatch(skipProviderNote, /NOD_[A-Z_]+|API key/i);
});

test('the chat tells the same story as the step, once', () => {
  assert.match(freeEndpointNote, /needs a key/);
  assert.match(freeEndpointNote, /console\.groq\.com\/keys/);
  assert.match(freeEndpointNote, /cannot carry a conversation/);
  assert.equal(freeEndpointAction, 'Add a key');
});

test('the model step stops asking for a key while Mute sets up its own model', () => {
  for (const phase of ['waiting', 'downloading', 'starting'] as const) {
    const line = brainOpeningLine({ phase });
    assert.ok(line, phase);
    assert.match(line!, /setting up a model on this computer/, phase);
    // It is not the key line in disguise: the sentence that asks for a key is gone.
    assert.doesNotMatch(line!, /I need a key|free key from Groq|Settings/i, phase);
  }
});

test('the server’s own sentence is used when it sends one', () => {
  assert.equal(
    brainOpeningLine({ phase: 'downloading', message: 'Downloading 3 of 8 GB.' }),
    'Downloading 3 of 8 GB.',
  );
});

test('every other state keeps the key line', () => {
  for (const phase of ['off', 'ready', 'cannot-run', 'failed'] as const)
    assert.equal(brainOpeningLine({ phase }), null, phase);
  assert.equal(brainOpeningLine({}), null);
  assert.equal(brainOpeningLine(), null);
});
