import assert from 'node:assert/strict';
import test from 'node:test';
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';

/**
 * These four cases are the proof that the repository's patch on pi-ai is still
 * doing its job. The patch adds non-overflow patterns for rate limiting and
 * quota errors; without it the two failing cases below are read as context
 * overflows, which sends the turn into compaction instead of telling the owner
 * to wait.
 */
function failed(errorMessage: string): never {
  return {
    stopReason: 'error',
    errorMessage,
    provider: 'synthetic',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  } as never;
}

test('a 429 that mentions a prompt length is rate limiting, not an overflow', () => {
  assert.equal(isContextOverflow(failed('Synthetic API error (429): prompt is too long')), false);
});

test('an HTTP 429 suffix is rate limiting, not an overflow', () => {
  assert.equal(isContextOverflow(failed('prompt is too long (HTTP 429)')), false);
});

test('a quota error that mentions the context window is quota, not an overflow', () => {
  assert.equal(isContextOverflow(failed('exceeds the context window: insufficient_quota')), false);
});

test('a plain prompt-length error is still an overflow', () => {
  assert.equal(
    isContextOverflow(failed('prompt is too long: 200000 tokens > 100000 maximum')),
    true,
  );
});
