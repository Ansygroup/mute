import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commonModelProviders, modelProviderNames, modelProviders } from '../src/shared/models.ts';
import {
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

// The step recommends Groq and the key has to be entered against a provider, so the provider it
// names has to be one of the providers the step shows. Groq sat behind "More providers" while the
// bubble sent people to it, and the five it did show led with a provider that needs a paid account.
test('the provider the step names is a provider the step shows', () => {
  const named = modelProviders.filter((provider) =>
    keyChoice.hint.includes(modelProviderNames[provider]),
  );
  assert.ok(named.length, 'the hint names no provider');
  for (const provider of named)
    assert.ok(
      commonModelProviders.includes(provider as never),
      `${provider} is named by the hint but hidden behind More providers`,
    );
});

// The step recommends the free road in words, so the list has to lead with it: Google sat first
// while carrying a note that it needs a paid account, so the layout sent a new person the wrong way
// past the sentence that recommended something else.
test('the free road leads the list the step shows', () => {
  const named = modelProviders.filter((provider) =>
    keyChoice.hint.includes(modelProviderNames[provider]),
  );
  assert.ok(
    named.includes(commonModelProviders[0] as never),
    `the step shows ${commonModelProviders[0]} first but does not recommend it`,
  );
});

test('every provider the step shows is a provider that exists', () => {
  for (const provider of commonModelProviders)
    assert.ok(modelProviders.includes(provider as never), `${provider} is not a provider`);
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
