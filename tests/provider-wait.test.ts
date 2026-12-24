import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mayRetryAfterFailure,
  namedWaitMs,
  retrySettingsFor,
} from '../src/shared/provider-wait.ts';

test('the wait a provider names is read from the shapes providers actually use', () => {
  assert.equal(
    namedWaitMs('Rate limit reached for model `openai/gpt-oss-120b`. Please try again in 7.5s.'),
    7_500,
  );
  assert.equal(
    namedWaitMs('Free limit reached: 1 reply every 45 seconds per network. Retry after 40s'),
    40_000,
  );
  assert.equal(namedWaitMs('Too many requests, wait 1m30s'), 90_000);
  assert.equal(namedWaitMs('Rate limit reached, try again in 2 minutes'), 120_000);
});

test('a wait written without a unit is still a wait', () => {
  // Measured 2026-12-15: the message named its window as "retry_after=864", the guard read that as
  // No wait at all, and the retries landed inside the window the provider had just named.
  assert.equal(namedWaitMs('429 Too Many Requests: retry_after=864'), 864_000);
  assert.equal(namedWaitMs('Retry-After: 120'), 120_000);
  assert.equal(namedWaitMs('Rate limit reached, please try again in 864'), 864_000);
});

test('a bare number outside the wait phrase is not a wait', () => {
  // The number a provider reports about the request itself must not stop a retry that deserves one.
  assert.equal(namedWaitMs('Requested 12913 tokens, limit 7000 per minute'), undefined);
  assert.equal(
    mayRetryAfterFailure({
      enabled: true,
      attempt: 0,
      maxRetries: 1,
      failure: 'Requested 12913 tokens, limit 7000 per minute',
    }),
    true,
  );
});

test('a message with no wait in it names none', () => {
  assert.equal(namedWaitMs('Invalid model or alias: "x".'), undefined);
  assert.equal(namedWaitMs(''), undefined);
  assert.equal(namedWaitMs(undefined), undefined);
});

test('a retry does not land inside the wait the provider named', () => {
  // Measured 2026-12-15: four 429s in twenty-three seconds, each one inside the window the
  // Provider had just named, and the minute's token budget was spent by our own retries.
  assert.equal(
    mayRetryAfterFailure({
      enabled: true,
      attempt: 0,
      maxRetries: 3,
      failure: 'Rate limit reached. Please try again in 7.5s.',
    }),
    false,
  );
});

test('a failure with no wait still keeps its retry budget', () => {
  assert.equal(
    mayRetryAfterFailure({ enabled: true, attempt: 0, maxRetries: 3, failure: 'socket hang up' }),
    true,
  );
  assert.equal(
    mayRetryAfterFailure({ enabled: true, attempt: 3, maxRetries: 3, failure: 'socket hang up' }),
    false,
  );
  assert.equal(
    mayRetryAfterFailure({ enabled: false, attempt: 0, maxRetries: 3, failure: 'socket hang up' }),
    false,
  );
});

test('a one-call turn is given no retry, so the second call cannot become a cap message', () => {
  // Measured 2026-12-15 on the free tier: four 429s in twenty-three seconds, each one a retry the
  // Turn could not afford, and the owner read "This turn made 2 model calls".
  assert.equal(retrySettingsFor({ singleCall: true, hasBackups: true }).maxRetries, 0);
  assert.equal(retrySettingsFor({ singleCall: true, hasBackups: false }).maxRetries, 0);
  assert.equal(retrySettingsFor({ singleCall: false, hasBackups: true }).maxRetries, 1);
  // Nothing is set for a multi-call turn with no backup: the library's own default stands, which is
  // What a provider that fails once and answers on the retry depends on.
  assert.equal(retrySettingsFor({ singleCall: false, hasBackups: false }).maxRetries, undefined);
});
