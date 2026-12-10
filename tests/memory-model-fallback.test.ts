import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryModelCandidates, refusedByProvider } from '../src/providers/pi/memory-curator.ts';
import { agentModels, memoryModels } from '../src/shared/model-defaults.ts';

test('the memory model comes first and the agent model of the same provider second', () => {
  const ids = memoryModelCandidates('openai');
  assert.equal(ids[0], memoryModels.openai);
  assert.ok(ids.length > 1);
  assert.equal(ids[1], agentModels.openai);
});

test('a provider with no default model is used alone, so a training tier never rides along', () => {
  assert.deepEqual(memoryModelCandidates('google'), [memoryModels.google]);
});

test('a model the caller chose is used alone', () => {
  assert.deepEqual(memoryModelCandidates('google', 'gemini-2.5-flash'), ['gemini-2.5-flash']);
});

test('the same model named twice is one candidate', () => {
  const ids = memoryModelCandidates('google');
  assert.equal(new Set(ids).size, ids.length);
});

test('a refusal is 429, 502 or 503, or the provider saying so', () => {
  assert.equal(refusedByProvider(Object.assign(new Error('nope'), { providerStatus: 503 })), true);
  assert.equal(refusedByProvider(Object.assign(new Error('nope'), { providerStatus: 429 })), true);
  assert.equal(refusedByProvider(Object.assign(new Error('nope'), { providerStatus: 502 })), true);
  assert.equal(
    refusedByProvider(new Error('This model is currently experiencing high demand.')),
    true,
  );
  assert.equal(refusedByProvider(new Error('HTTP 503 Service Unavailable')), true);
});

test('a failure that is not a refusal does not move to another model', () => {
  assert.equal(refusedByProvider(Object.assign(new Error('nope'), { providerStatus: 400 })), false);
  assert.equal(refusedByProvider(new Error('The reply stopped at the token limit.')), false);
  assert.equal(refusedByProvider(new Error('quota exceeded for this project')), false);
});
