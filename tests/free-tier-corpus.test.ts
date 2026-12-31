// The corpus records the licence with every turn, and only 'allowed' may train.
//
// Measured need, 2026-12-31: the terms differ provider by provider (Gemini and Cloudflare forbid
// training on their output, OpenRouter defers to whoever serves the model, Pollinations says
// nothing, Groq's output is the customer's). A corpus that records the answer without the licence
// cannot be filtered later, and the first fine-tune would bake a forbidden provider in.

import assert from 'node:assert/strict';
import test from 'node:test';
import { corpusLine, licenceOf, trainable } from '../src/server/free-tier/corpus.ts';

test('a provider that is not in the table is unknown, and unknown never trains', () => {
  assert.equal(licenceOf('some-new-provider'), 'unknown');
  assert.equal(trainable(licenceOf('some-new-provider')), false);
});

test('the terms that were read are recorded as read', () => {
  assert.equal(licenceOf('gemini'), 'forbidden');
  assert.equal(licenceOf('cloudflare'), 'forbidden');
  assert.equal(licenceOf('groq'), 'allowed');
  assert.equal(trainable(licenceOf('groq')), true);
  assert.equal(trainable(licenceOf('gemini')), false);
});

test('a silent provider is recorded as silent, not as unknown or allowed', () => {
  assert.equal(licenceOf('pollinations'), 'silent');
  assert.equal(trainable(licenceOf('pollinations')), false);
});

test('a record carries the licence on its own line', () => {
  const line = corpusLine({
    at: '2026-12-31T02:00:00.000Z',
    provider: 'pollinations',
    model: 'openai-fast',
    prompt: 'Say hello in five words.',
    answer: 'Sat, 7 Mar 2026, 17:30: done.',
    outcome: 'answered',
    licence: licenceOf('pollinations'),
  });
  assert.equal(line.endsWith('\n'), true);
  const parsed = JSON.parse(line);
  assert.equal(parsed.licence, 'silent');
  assert.equal(parsed.outcome, 'answered');
});
