import assert from 'node:assert/strict';
import test from 'node:test';

import { dispatch } from '../src/server/orchestrator/dispatch.ts';
import type { TaskSpec } from '../src/server/orchestrator/dispatch.ts';

/**
 * A worker that outlived its timeout kept running: the dispatcher rejected the wait and moved on,
 * so the run reported "stopped" while the worker was still spending tokens and writing files, and
 * the retry of the same task ran beside it.
 *
 * These two tests hold the two halves of the fix: the timeout aborts the worker, and a failed
 * attempt is aborted before the next one starts.
 */

const task = {
  id: 'task-1',
  approach: 'Do the thing.',
} as unknown as TaskSpec;

const slots = { acquire: async () => () => {} };

test('a timeout aborts the worker instead of only giving up on waiting', async () => {
  let signal: AbortSignal | undefined;
  const started = Date.now();
  const result = await dispatch([task], {
    slots,
    maxAttempts: 1,
    timeoutMs: 30,
    run: (_task, _attempt, given) => {
      signal = given;
      return new Promise(() => {});
    },
  });
  assert.ok(Date.now() - started < 2_000, 'the dispatcher did not wait for the worker');
  assert.equal(signal?.aborted, true, 'the worker was told to stop');
  assert.equal(result.reports[0]?.status, 'dropped');
});

test('the retry does not start while the first attempt is still running', async () => {
  const signals: AbortSignal[] = [];
  const order: string[] = [];
  const result = await dispatch([task], {
    slots,
    maxAttempts: 2,
    timeoutMs: 30,
    run: (_task, attempt, given) => {
      signals.push(given);
      order.push(`start-${attempt}`);
      given.addEventListener('abort', () => order.push(`abort-${attempt}`));
      return new Promise(() => {});
    },
  });
  assert.equal(signals.length, 2, 'both attempts ran');
  assert.equal(signals[0]?.aborted, true, 'the first attempt was stopped');
  assert.deepEqual(
    order.slice(0, 3),
    ['start-1', 'abort-1', 'start-2'],
    'the second attempt started only after the first was aborted',
  );
  assert.equal(result.reports[0]?.status, 'dropped');
});
