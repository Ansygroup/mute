import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUEST_TOO_LONG, modelFailureReason, requestTooLong } from '../src/shared/model-quota.ts';

// The text the owner saw on 2026-12-08, from the provider's own refusal.
const measured =
  'The model request failed: compatible / openai-fast: 413 PAYLOAD_TOO_LARGE. Prompt too long for the free Classic API: 16,000 characters max (about 4,000 tokens). Use long prompts and every model with a Pollinations API key at https://enter.pollinations.ai';

test('a size refusal reads as one plain sentence', () => {
  assert.equal(requestTooLong(measured), REQUEST_TOO_LONG);
});

test('the plain sentence names no connection, model, host or paid plan', () => {
  assert.doesNotMatch(REQUEST_TOO_LONG, /compatible|openai-fast|pollinations|413|api key|plan/i);
  assert.doesNotMatch(REQUEST_TOO_LONG, /https?:/);
  assert.match(REQUEST_TOO_LONG, /too long/i);
  assert.match(REQUEST_TOO_LONG, /shorten/i);
});

test('the display path gets the plain sentence, and the reason keeps the provider words', () => {
  // The owner-facing text is built in src/server/thread.ts, which asks requestTooLong first.
  assert.equal(requestTooLong(measured), REQUEST_TOO_LONG);
  // The record of what the provider said stays in modelFailureReason, for the log.
  assert.notEqual(modelFailureReason(measured), REQUEST_TOO_LONG);
});

test('a per-minute token quota is a rate limit, not a size refusal', () => {
  // Measured shape from the fixture in tests/thread.test.ts: a 413 that is a TPM quota, not a
  // request the provider found too long. The provider's reason and code have to survive.
  const tokensPerMinute =
    'The model request failed: fixture-model: 413 {"error":{"type":"tokens","code":"rate_limit_exceeded","message":"Request too large for fixture-model on tokens per minute (TPM): Limit 6000, Requested 12000"}}';
  assert.equal(requestTooLong(tokensPerMinute), undefined);
});

test('a rate limit is left to the quota path', () => {
  const rateLimited = 'The model request failed: groq/openai/gpt-oss-120b: 429 rate_limit_exceeded';
  assert.equal(requestTooLong(rateLimited), undefined);
  assert.notEqual(modelFailureReason(rateLimited), REQUEST_TOO_LONG);
});

test('an unrelated failure is passed through unchanged', () => {
  const other = 'The provider answered 503.';
  assert.equal(requestTooLong(other), undefined);
  assert.equal(modelFailureReason(other), other);
});
