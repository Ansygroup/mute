import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  firstScreenStart,
  freeEndpointAction,
  freeEndpointNote,
  freeEndpointStepNote,
  keyChoice,
  modelStepContinue,
  pickProviderHint,
  skipProviderNote,
} from '../src/shared/onboarding-model.ts';
import { freeTierSettings } from '../src/shared/free-tier.ts';
import { modelProviderInfo } from '../src/shared/models.ts';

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

// The first screen carries one line; the two facts the old four-line note carried are asserted
// where they now live, behind the button, so shortening the screen drops nothing.
// The local road leads on a first run: his instruction, in his words, was to ask why the screen
// offered someone else's model when Mute has its own. The key is named once, second.
test('the first screen starts on the model that runs here, and the key is the second option', () => {
  assert.equal(firstScreenStart.title, "Start with Mute's model");
  assert.equal(firstScreenStart.line, 'It runs on this computer. No key, and nothing leaves it.');
  assert.equal(firstScreenStart.action, "Use Mute's model");
  assert.equal(firstScreenStart.alternative, 'Or add a free Groq key if you want a larger model.');
  // The heading and the line lead with the model; the word "key" appears in the line only to say
  // there is none, and Groq is named once, in the second option.
  assert.doesNotMatch(firstScreenStart.title, /key|Groq/i);
  assert.match(firstScreenStart.line, /^It runs on this computer/);
  assert.doesNotMatch(firstScreenStart.line, /Groq/);
  assert.match(firstScreenStart.alternative, /Groq/);
});

test('the rest of the story is still behind the button, not deleted', () => {
  // The failure pointer keeps the long form: it is a note beside a card, not a first screen.
  assert.match(freeEndpointNote, /console\.groq\.com\/keys/);
  assert.match(freeTierSettings.note, /very short messages/);
  assert.equal(modelProviderInfo.groq.keyUrl, 'console.groq.com/keys');
  assert.equal(freeEndpointAction, 'Add a key');
});
