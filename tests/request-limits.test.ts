import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultRequestPolicy, mayRetry, retryDelayMs } from '../src/shared/request-limits.ts';

test('the default policy keeps a short connect, a bounded total and two retries', () => {
  assert.deepEqual(defaultRequestPolicy, { connectMs: 10_000, totalMs: 60_000, maxRetries: 2 });
});

test('the retry delay doubles and stops at the cap', () => {
  assert.equal(retryDelayMs(0), 500);
  assert.equal(retryDelayMs(1), 1_000);
  assert.equal(retryDelayMs(3), 4_000);
  assert.equal(retryDelayMs(10), 8_000);
});

test('a delay with its own base and cap follows them', () => {
  assert.equal(retryDelayMs(0, 100, 1_000), 100);
  assert.equal(retryDelayMs(5, 100, 1_000), 1_000);
});

test('a read is retried only up to the policy cap', () => {
  const policy = { connectMs: 1_000, totalMs: 5_000, maxRetries: 2 };
  assert.equal(mayRetry('GET', 0, policy), true);
  assert.equal(mayRetry('GET', 1, policy), true);
  assert.equal(mayRetry('GET', 2, policy), false);
});

test('a write is never retried', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    assert.equal(mayRetry(method, 0, defaultRequestPolicy), false);
  }
});

test('a broken attempt number is refused', () => {
  assert.throws(() => retryDelayMs(-1), /whole number/);
  assert.throws(() => retryDelayMs(1.5), /whole number/);
});
