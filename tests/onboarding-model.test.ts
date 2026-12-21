import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectionsUnavailable } from '../src/shared/onboarding.ts';
import {
  freeChoice,
  freeEndpointAction,
  freeEndpointNote,
  modelStepContinue,
  pickProviderHint,
  skipProviderNote,
} from '../src/shared/onboarding-model.ts';

test('the model step cannot go on until a key is connected', () => {
  assert.deepEqual(modelStepContinue({ connected: false }), {
    disabled: true,
    hint: 'Pick a provider to continue',
  });
});

// The keyless tier answered 27 characters and refused 39 on 2026-12-21, so it cannot carry a turn
// And is no longer a way past this step. This used to assert the opposite, with `free: true`.
test('a connected provider is the only way on', () => {
  assert.deepEqual(modelStepContinue({ connected: true }), { disabled: false });
});

test('the free choice is offered by that name, and it is a key', () => {
  assert.equal(freeChoice.name, 'Free key, no card needed');
  assert.doesNotMatch(freeChoice.name, /key required/i);
});

test('the hint names the same sentence the button waits for', () => {
  assert.equal(pickProviderHint, 'Pick a provider to continue');
  assert.equal(modelStepContinue({ connected: false }).hint, pickProviderHint);
});

test('an unavailable email step says what one step turns connections on', () => {
  const line = connectionsUnavailable('email');
  assert.match(line, /aren’t set up on this server yet/);
  assert.doesNotMatch(line, /NOD_[A-Z_]+|restart/);
  assert.match(line, /You can continue without it and connect later in Settings\.$/);
  assert.doesNotMatch(line, /error|failed|couldn’t/i);
  assert.match(connectionsUnavailable('calendar'), /^Calendar connections/);
});

test('a provider step with nothing connected offers a way past itself', () => {
  assert.match(skipProviderNote, /can’t answer anything until a provider is connected/);
  assert.match(skipProviderNote, /Settings/);
  assert.doesNotMatch(skipProviderNote, /NOD_[A-Z_]+|API key/i);
});

test('the chat names the key where the dead end is, and where to get one', () => {
  assert.match(freeEndpointNote, /needs a key/);
  assert.match(freeEndpointNote, /console\.groq\.com\/keys/);
  assert.doesNotMatch(freeEndpointNote, /without a key/i);
  assert.equal(freeEndpointAction, 'Connect a key');
});
