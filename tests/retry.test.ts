import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backoffDelay,
  backoffWindow,
  defaultRetryPolicy,
  retryAllowed,
  retryableFailure,
  retryableStatus,
} from '../src/shared/retry.ts';

test('the default policy is three attempts starting at 500 ms and capped at 8 s', () => {
  assert.deepEqual(defaultRetryPolicy, { attempts: 3, baseMs: 500, maxMs: 8_000 });
});

test('rate limits, timeouts and server errors are retryable and client errors are not', () => {
  for (const status of [408, 425, 429, 500, 502, 503, 504])
    assert.equal(retryableStatus(status), true, String(status));
  for (const status of [400, 401, 403, 404, 409, 422, 451])
    assert.equal(retryableStatus(status), false, String(status));
});

test('a failure is retryable only when its status, name or code says so', () => {
  assert.equal(retryableFailure({ status: 503 }), true);
  assert.equal(retryableFailure({ status: 401 }), false);
  assert.equal(retryableFailure({ name: 'APIConnectionTimeoutError' }), true);
  assert.equal(retryableFailure({ name: 'AbortError' }), false);
  assert.equal(retryableFailure({ code: 'ECONNRESET' }), true);
  assert.equal(retryableFailure({ code: 'ERR_INVALID_ARG_TYPE' }), false);
  assert.equal(retryableFailure({}), false);
});

test('the window doubles each attempt and stops at the cap', () => {
  assert.equal(backoffWindow(1), 500);
  assert.equal(backoffWindow(2), 1_000);
  assert.equal(backoffWindow(3), 2_000);
  assert.equal(backoffWindow(10), 8_000);
});

test('the delay stays inside its window and never goes backwards', () => {
  assert.equal(
    backoffDelay(1, undefined, () => 0),
    0,
  );
  assert.equal(
    backoffDelay(1, undefined, () => 0.999),
    499,
  );
  assert.equal(
    backoffDelay(4, undefined, () => 1),
    4_000,
  );
  assert.equal(
    backoffDelay(0, undefined, () => 1),
    500,
  );
});

test('no further attempt is allowed once the attempt count reaches the policy', () => {
  assert.equal(retryAllowed(1), true);
  assert.equal(retryAllowed(2), true);
  assert.equal(retryAllowed(3), false);
  assert.equal(retryAllowed(1, { attempts: 1, baseMs: 100, maxMs: 100 }), false);
});
