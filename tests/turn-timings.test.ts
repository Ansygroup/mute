import assert from 'node:assert/strict';
import test from 'node:test';
import { latency, msBetween, percentile, turnTimings } from '../src/shared/timings.ts';

test('a percentile takes the value at its rank, not an average', () => {
  const values = [10, 20, 30, 40, 50];
  assert.equal(percentile(values, 50), 30);
  assert.equal(percentile(values, 95), 50);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([], 50), null);
  assert.throws(() => percentile([1, 2], 0), /above 0/);
  assert.throws(() => percentile([1, 2], 101), /above 0/);
});

test('an empty set has no latency, and a populated one reports n, p50, p95 and max', () => {
  assert.deepEqual(latency([]), { n: 0, p50: null, p95: null, max: null });
  assert.deepEqual(latency([4, 1, 3, 2]), { n: 4, p50: 2, p95: 4, max: 4 });
});

test('a mark that came before its start is not a latency', () => {
  assert.equal(msBetween('2026-12-08T10:00:01.000Z', '2026-12-08T10:00:00.000Z'), null);
  assert.equal(msBetween(null, '2026-12-08T10:00:00.000Z'), null);
  assert.equal(msBetween('2026-12-08T10:00:00.000Z', '2026-12-08T10:00:02.500Z'), 2500);
});

test('the route reports each mark separately from one received time', () => {
  const base = '2026-12-08T10:00:00.000Z';
  const at = (ms: number) => new Date(Date.parse(base) + ms).toISOString();
  const timings = turnTimings([
    {
      id: 'a',
      source: 'user',
      channel: 'web',
      status: 'succeeded',
      received_at: base,
      started_at: at(400),
      provider_sent_at: at(700),
      provider_first_byte_at: at(1100),
      first_token_at: at(1500),
      first_send_at: at(2200),
      first_output_at: at(9000),
      complete_at: at(12000),
    },
    {
      id: 'b',
      source: 'user',
      channel: 'web',
      status: 'succeeded',
      received_at: base,
      started_at: at(600),
      provider_sent_at: at(900),
      provider_first_byte_at: at(2000),
      first_token_at: at(2500),
      first_send_at: at(3000),
      first_output_at: null,
      complete_at: at(20000),
    },
  ]);
  assert.equal(timings.turns, 2);
  assert.deepEqual(timings.queue, { n: 2, p50: 400, p95: 600, max: 600 });
  assert.deepEqual(timings.providerSent, { n: 2, p50: 700, p95: 900, max: 900 });
  assert.deepEqual(timings.providerWait, { n: 2, p50: 400, p95: 1100, max: 1100 });
  assert.deepEqual(timings.prefill, { n: 2, p50: 400, p95: 500, max: 500 });
  assert.deepEqual(timings.firstSend, { n: 2, p50: 2200, p95: 3000, max: 3000 });
  assert.deepEqual(timings.firstOutput, { n: 1, p50: 9000, p95: 9000, max: 9000 });
  assert.deepEqual(timings.complete, { n: 2, p50: 12000, p95: 20000, max: 20000 });
});

test('a turn without provider marks contributes nothing, and a mark out of order is not a wait', () => {
  const base = '2026-12-08T10:00:00.000Z';
  const at = (ms: number) => new Date(Date.parse(base) + ms).toISOString();
  const timings = turnTimings([
    {
      id: 'keyless',
      source: 'user',
      channel: 'web',
      status: 'succeeded',
      received_at: base,
      started_at: at(400),
      first_token_at: at(2400),
      first_send_at: at(3000),
      complete_at: at(4000),
    },
    {
      id: 'out-of-order',
      source: 'user',
      channel: 'web',
      status: 'succeeded',
      received_at: base,
      started_at: at(400),
      provider_sent_at: at(2000),
      provider_first_byte_at: at(1000),
      first_token_at: at(2400),
      first_send_at: at(3000),
      complete_at: at(4000),
    },
  ]);
  assert.equal(timings.providerSent.n, 1, 'only the marked turn has a send');
  assert.equal(timings.providerWait.n, 0, 'a byte before the send is not a wait');
  assert.deepEqual(timings.prefill, { n: 1, p50: 1400, p95: 1400, max: 1400 });
});

test('a turn still running counts where it has reached, and nowhere it has not', () => {
  const base = '2026-12-08T10:00:00.000Z';
  const timings = turnTimings([
    {
      id: 'c',
      source: 'schedule',
      channel: 'telegram',
      status: 'running',
      received_at: base,
      started_at: null,
      first_token_at: null,
      first_send_at: null,
      complete_at: null,
    },
  ]);
  assert.equal(timings.turns, 1);
  assert.equal(timings.queue.n, 0);
  assert.equal(timings.firstSend.n, 0);
  assert.equal(timings.complete.n, 0);
});

test('a turn folded into another before it started is counted but not timed as complete', () => {
  const base = '2026-12-08T10:00:00.000Z';
  const at = (ms: number) => new Date(Date.parse(base) + ms).toISOString();
  const timings = turnTimings([
    {
      id: 'folded',
      source: 'user',
      channel: 'web',
      status: 'succeeded',
      received_at: base,
      started_at: null,
      first_token_at: null,
      first_send_at: null,
      complete_at: at(1300),
    },
    {
      id: 'ran',
      source: 'user',
      channel: 'web',
      status: 'succeeded',
      received_at: base,
      started_at: at(40),
      first_token_at: at(900),
      first_send_at: at(2200),
      complete_at: at(2300),
    },
  ]);
  assert.equal(timings.turns, 2);
  assert.equal(timings.started, 1);
  assert.equal(timings.complete.n, 1);
  assert.equal(timings.complete.p50, 2300);
});
