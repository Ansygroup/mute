import assert from 'node:assert/strict';
import test from 'node:test';
import { agentModels, defaultModel } from '../src/shared/model-defaults.ts';
import { freeTierDefaultModel } from '../src/shared/free-tier.ts';

test('model defaults: google and vertex have no default model; the owner picks explicitly', () => {
  // Before: both providers defaulted to gemini-4-carbon. Now they have no default at all,
  // because Google's free tier trains on what it receives and this key reports a free-tier
  // limit of 0 for that model. The model stays in the catalogue, chosen by hand.
  assert.equal(agentModels.google, undefined);
  assert.equal(agentModels['google-vertex'], undefined);
  assert.equal(freeTierDefaultModel('google', ['gemini-4-carbon', 'gemini-2.5-flash']), undefined);
});

test('model defaults: google returns no model when its default is missing from the catalog', () => {
  assert.equal(defaultModel('google', []), undefined);
});
