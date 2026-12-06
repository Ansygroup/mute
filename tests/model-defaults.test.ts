import assert from 'node:assert/strict';
import test from 'node:test';
import { agentModels, defaultModel } from '../src/shared/model-defaults.ts';

test('model defaults: google and vertex default to a model Google still serves', () => {
  assert.equal(agentModels.google, 'gemini-4-carbon');
  assert.equal(agentModels['google-vertex'], 'gemini-4-carbon');
});

test('model defaults: google returns no model when its default is missing from the catalog', () => {
  assert.equal(defaultModel('google', []), undefined);
});
