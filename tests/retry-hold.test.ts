import assert from 'node:assert/strict';
import test from 'node:test';
import { maxStatedHoldMs, statedRetryHoldMs, statedRetryWindowMs } from '../src/shared/model-quota.ts';

const groqTpm =
  '429: code: rate_limit_exceeded; type: tokens; Rate limit reached for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Used 4211, Requested 5295. Please try again in 11.295s.';

test('a provider that says when its allowance frees up is read, in each shape it uses', () => {
  assert.equal(statedRetryWindowMs(groqTpm), 11_295);
  assert.equal(statedRetryWindowMs('quota refused, retryDelay: 32s'), 32_000);
  assert.equal(statedRetryWindowMs('try again, retry 31 s'), 31_000);
});

test('a refusal with no stated window is left to the retry ladder', () => {
  assert.equal(statedRetryWindowMs('429 too many requests'), undefined);
  assert.equal(statedRetryHoldMs('429 too many requests', 0), undefined);
});

test('the turn holds for the stated window plus a second, inside the ceiling', () => {
  assert.equal(statedRetryHoldMs(groqTpm, 0), 12_295);
  assert.equal(statedRetryHoldMs('retryDelay: 32s', 0), 33_000);
});

test('a window past the ceiling and a second hold both fall back to the ladder', () => {
  assert.equal(statedRetryHoldMs('retryDelay: 300s', 0), undefined);
  assert.equal(statedRetryHoldMs(groqTpm, 1), undefined);
  assert.ok(maxStatedHoldMs <= 90_000);
});
