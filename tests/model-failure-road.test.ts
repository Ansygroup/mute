import assert from 'node:assert/strict';
import test from 'node:test';
import { modelFailure } from '../src/providers/pi/traces.ts';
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
