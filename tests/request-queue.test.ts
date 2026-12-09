import assert from 'node:assert/strict';
import test from 'node:test';
import { serialHosts, serialized } from '../src/server/request-queue.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('a provider that answers one at a time never sees two requests at once', async () => {
  const host = [...serialHosts][0];
  let active = 0;
  let peak = 0;
  const order: number[] = [];
  const task = (index: number) => async () => {
    active += 1;
    peak = Math.max(peak, active);
    order.push(index);
    await wait(20);
    active -= 1;
  };
  await Promise.all([
    serialized(host, task(1)),
    serialized(host, task(2)),
    serialized(host, task(3)),
  ]);
  assert.equal(peak, 1);
  assert.deepEqual(order, [1, 2, 3]);
});

test('a host that answers concurrently is not queued', async () => {
  let active = 0;
  let peak = 0;
  const task = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await wait(20);
    active -= 1;
  };
  await Promise.all([serialized('example.invalid', task), serialized('example.invalid', task)]);
  assert.equal(peak, 2);
});

test('a failed request does not hold the line', async () => {
  const host = [...serialHosts][0];
  await assert.rejects(
    serialized(host, async () => {
      throw new Error('boom');
    }),
  );
  const value = await serialized(host, async () => 'after');
  assert.equal(value, 'after');
});
