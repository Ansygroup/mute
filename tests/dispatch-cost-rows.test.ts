import assert from 'node:assert/strict';
import test from 'node:test';

import { dispatchCostOf } from '../src/server/dispatch-cost.ts';

/**
 * The arithmetic of the crew cost report, without a database.
 *
 * The rows here are the shape the one statement returns: numeric sums arrive as strings, and a
 * worker whose calls recorded no token field arrives as null. The statement itself is covered by
 * tests/dispatch-cost.test.ts, which needs a real database.
 */
const row = (over: Record<string, string | null> = {}) => ({
  id: 'worker-1',
  title: 'alpha',
  state: 'open',
  turns: '3',
  wall_ms: '1500.4',
  cost_usd: '0.375',
  unpriced_calls: '0',
  input_tokens: '1200',
  cache_read_tokens: '9000',
  cache_write_tokens: '0',
  output_tokens: '300',
  running: '0',
  ...over,
});

test('a worker reports its tokens by kind, and the total adds them up', () => {
  const report = dispatchCostOf([row()]);
  assert.deepEqual(report.workers[0]?.tokens, {
    input: 1_200,
    cacheRead: 9_000,
    cacheWrite: 0,
    output: 300,
    total: 10_500,
  });
  assert.equal(report.total.tokens.total, 10_500);
});

test('the total adds every worker, and a running worker is not read as final', () => {
  const report = dispatchCostOf([
    row(),
    row({
      id: 'worker-2',
      title: 'beta',
      input_tokens: '800',
      cache_read_tokens: null,
      output_tokens: '50',
      running: '1',
    }),
  ]);
  assert.equal(report.total.tokens.input, 2_000);
  assert.equal(report.total.tokens.cacheRead, 9_000);
  assert.equal(report.total.tokens.total, 11_350);
  assert.equal(report.total.running, true);
});

test('a token field that is not a number adds nothing instead of breaking the report', () => {
  const report = dispatchCostOf([row({ input_tokens: 'not a number', output_tokens: null })]);
  assert.equal(report.workers[0]?.tokens.input, 0);
  assert.equal(report.workers[0]?.tokens.output, 0);
  assert.equal(report.workers[0]?.tokens.total, 9_000);
});

test('no workers is an empty report, not a missing one', () => {
  assert.deepEqual(dispatchCostOf([]), {
    workers: [],
    total: {
      turns: 0,
      wallMs: 0,
      costUsd: 0,
      unpriced: 0,
      tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 },
      running: false,
    },
  });
});

test('a worker whose calls recorded no price says how many beside the money it did record', () => {
  const report = dispatchCostOf([
    row({ cost_usd: '0.5', unpriced_calls: '2' }),
    row({ id: 'worker-2', title: 'beta', cost_usd: '0.25', unpriced_calls: '0' }),
  ]);
  assert.equal(report.workers[0]?.costUsd, 0.5);
  assert.equal(report.workers[0]?.unpriced, 2);
  assert.equal(report.workers[1]?.unpriced, 0);
  assert.equal(report.total.costUsd, 0.75);
  assert.equal(report.total.unpriced, 2);
});
