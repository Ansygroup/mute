// The keyless row has two windows: the one the models page shows and the one the provider is given.
// They are read by different code, so they are asserted together: a row that says 16,384 and sends
// 4,000 cuts a real turn off before the model on the machine answers it.

import assert from 'node:assert/strict';
import test from 'node:test';
import { freeTierDefinition } from '../src/server/models.ts';

const local = {
  id: 'mute-local-4b',
  name: 'Qwen3 4B',
  license: 'Apache-2.0',
  bytes: 2_497_281_120,
  contextTokens: 16_384,
};

test('the keyless row follows the local model in both windows', () => {
  const row = freeTierDefinition('http://127.0.0.1:4310/v1/free-tier', local);
  assert.equal(row.choice.contextWindow, 16_384, 'the window the models page shows');
  assert.equal(row.spec.contextWindow, 16_384, 'the window the provider is given');
  assert.equal(row.choice.id, 'mute-local-4b');
  assert.equal(row.spec.id, 'mute-local-4b');
});

test('without a local model the row keeps the shared tier window', () => {
  const row = freeTierDefinition('http://127.0.0.1:4310/v1/free-tier');
  assert.equal(row.choice.contextWindow, 4000);
  assert.equal(row.spec.contextWindow, 4000);
  assert.equal(row.choice.id, 'openai-fast');
  assert.equal(row.spec.id, 'openai-fast');
});
