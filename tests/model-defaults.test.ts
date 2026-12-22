import assert from 'node:assert/strict';
import test from 'node:test';
import { agentModels, defaultModel, strongestModel } from '../src/shared/model-defaults.ts';
import { freeTierDefaultModel } from '../src/shared/free-tier.ts';

test('model defaults: google and vertex have no default model; the owner picks explicitly', () => {
  // Google has no default now: its free tier trains on messages and reports limit 0.
  assert.equal(agentModels.google, undefined);
  assert.equal(agentModels['google-vertex'], undefined);
  assert.equal(freeTierDefaultModel('google', ['gemini-4-carbon', 'gemini-2.5-flash']), undefined);
});

test('model defaults: google returns no model when its default is missing from the catalog', () => {
  assert.equal(defaultModel('google', []), undefined);
});

// Measured on the 0.10.22 installer, run 50936367051: a saved Google key left the models section
// Saying "it uses no model yet" with nothing to press, because Google publishes no default model.
test('a pasted key lands on the strongest model the connection offers', () => {
  const choice = (id: string, contextWindow: number) => ({
    id,
    name: id,
    efforts: ['medium' as const],
    images: false,
    contextWindow,
  });
  // Where the published index has a row, the index decides - not the order of the list.
  assert.equal(
    strongestModel('nvidia', [
      choice('nvidia/nemotron-3.5-lightning-30b-a3b', 128_000),
      choice('nvidia/nemotron-4-340b', 4_000_000),
    ]).id,
    'nvidia/nemotron-3.5-lightning-30b-a3b',
  );
  // Where no row matches, the widest context window is the best evidence of capacity.
  assert.equal(
    strongestModel('google', [
      choice('gemini-3.8-flash', 2_000_000),
      choice('gemini-4-carbon', 4_000_000),
    ]).id,
    'gemini-4-carbon',
  );
  assert.equal(strongestModel('google', []), undefined);
});
