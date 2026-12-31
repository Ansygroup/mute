import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelRequestError, type ModelFailure } from '../src/ports/agent.ts';
import { modelFailure } from '../src/providers/pi/traces.ts';
import { failureParts } from '../src/server/thread.ts';
import { describeModelFailure, localRoadFailureText } from '../src/shared/model-quota.ts';
import { freeTierDefinition } from '../src/server/models.ts';

/*
 * A failure record has to say whether it happened on the model Mute runs on this computer, or the
 * card that explains it has to guess - and the only thing to guess from is prose or a loopback URL,
 * which an owner's own server also has. The bit is set where the connection is built, carried by
 * the definition, and recorded; nothing derives it later.
 */
test('a local-road failure carries the bit and a keyed failure does not', () => {
  const local = modelFailure('HTTP 500 from the model server', false, true);
  const keyed = modelFailure('HTTP 500 from the model server', false, false);
  assert.equal(local.kind, keyed.kind, 'the same failure either way');
  assert.equal(local.localRoad, true);
  assert.equal('localRoad' in keyed, false, 'a keyed failure carries nothing rather than false');
});

test('the definition is where the bit is set, and only for the local road', () => {
  const onThisComputer = freeTierDefinition('http://127.0.0.1:1/v1/free-tier', {
    id: 'mute-local-4b',
    name: 'Mute local',
    license: 'apache-2.0',
    bytes: 2_400_000_000,
    contextTokens: 32_000,
  });
  assert.equal(onThisComputer.spec.localRoad, true);
  const shared = freeTierDefinition('https://text.pollinations.ai/openai');
  assert.equal('localRoad' in shared.spec, false, 'the shared endpoint is not the local road');
});

/*
 * The bit is recorded and, until this, nothing read it: the card is built from the message text, so
 * a local-road failure matched none of the shapes describeModelFailure knew and the owner got no
 * card at all. The one road whose fix is a key on this machine read as silence.
 */
test('a local-road failure reaches the card as its own kind, from the real record', () => {
  const definition = freeTierDefinition('http://127.0.0.1:1/v1/free-tier', {
    id: 'mute-local-4b',
    name: 'Mute local',
    license: 'apache-2.0',
    bytes: 2_400_000_000,
    contextTokens: 32_000,
  });
  // Built the way the provider builds it: the definition knows the road, and the record carries it.
  const record = modelFailure(
    'The model request failed: fetch failed',
    false,
    (definition.spec as { localRoad?: true }).localRoad === true,
  );
  assert.equal(record.localRoad, true, 'the record says which road failed');

  const card = describeModelFailure(localRoadFailureText('The model request failed: fetch failed'));
  assert.equal(card?.kind, 'local_model');
  assert.match(card!.guidance, /Add a key in Models/);
  assert.match(card!.guidance, /nothing was sent anywhere/);
  assert.doesNotMatch(card!.details, /did not answer/, 'the provider’s cause stays the details');

  // The same words without the road's bit: a keyed connection fault is not told it was this machine.
  assert.equal(describeModelFailure('The model request failed: fetch failed'), undefined);
});

test('a local-road failure shaped like a provider limit is still the local road', () => {
  // A busy local server answers 429. Telling the owner to wait out a provider limit for a model on
  // his own machine sends him to wait for something that will never clear.
  const card = describeModelFailure(
    localRoadFailureText('The model request failed: HTTP 429 rate limit reached'),
  );
  assert.equal(card?.kind, 'local_model');
  assert.doesNotMatch(card!.guidance, /Wait a moment/);
});

/*
 * The case the review gate asked for: the record's bit, through the real composition, to the card.
 * Without it the lead is proved by calling it and the matcher by feeding it that lead, and nothing
 * proves the bit ever produces a card - which is the whole claim of the patch.
 */
test('a local-road failure record reaches the card through failureParts', () => {
  const record: ModelFailure = { kind: 'unknown', localRoad: true };
  const error = Object.assign(new ModelRequestError('The model request failed: fetch failed'), {
    failure: record,
  });
  const parts = failureParts(error);
  assert.equal(parts.localRoad, true, 'the road is a field, not only a phrase');
  assert.match(parts.text, /did not answer/);
  const card = describeModelFailure(parts.text);
  assert.equal(card?.kind, 'local_model');
  assert.match(card!.guidance, /Add a key in Models/);
});

test('the same failure without the bit produces no local-road card', () => {
  const error = new ModelRequestError('The model request failed: fetch failed');
  const parts = failureParts(error);
  assert.equal(parts.localRoad, false);
  assert.doesNotMatch(parts.text, /did not answer/);
  assert.equal(describeModelFailure(parts.text), undefined);
});
