import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectionsUnavailable } from '../src/shared/onboarding.ts';
import {
  freeChoice,
  modelStepContinue,
  pickProviderHint,
  skipProviderNote,
} from '../src/shared/onboarding-model.ts';

test('the model step cannot go on until the user picks a provider or the free choice', () => {
  assert.deepEqual(modelStepContinue({ connected: false, free: false }), {
    disabled: true,
    hint: 'Pick a provider to continue',
  });
});

test('the free choice alone is enough to go on', () => {
  assert.deepEqual(modelStepContinue({ connected: false, free: true }), { disabled: false });
});

test('a connected provider is enough to go on', () => {
  assert.deepEqual(modelStepContinue({ connected: true, free: false }), { disabled: false });
});

test('a connected provider and the free choice agree', () => {
  assert.deepEqual(modelStepContinue({ connected: true, free: true }), { disabled: false });
});

test('the free choice is offered by that name, with no key asked for', () => {
  assert.equal(freeChoice.name, 'Free, no key needed');
  assert.doesNotMatch(freeChoice.name, /key required|api key/i);
});

test('the hint names the same sentence the button waits for', () => {
  assert.equal(pickProviderHint, 'Pick a provider to continue');
  assert.equal(modelStepContinue({ connected: false, free: false }).hint, pickProviderHint);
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
