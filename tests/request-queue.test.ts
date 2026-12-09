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

test('a request that would wait past the cap fails by name instead of waiting forever', async () => {
  const host = [...serialHosts][0];
  const held = serialized(host, () => wait(400));
  const waiting = serialized(host, async () => 'never runs', 60);
  await assert.rejects(waiting, (error: Error) => {
    assert.equal(error.name, 'ProviderBusy');
    assert.match(error.message, /still running the previous request/);
    assert.match(error.message, new RegExp(host));
    return true;
  });
  await held;
});

test('the cap does not fire when the line clears inside it', async () => {
  const host = [...serialHosts][0];
  const held = serialized(host, () => wait(30));
  const value = await serialized(host, async () => 'ran', 500);
  assert.equal(value, 'ran');
  await held;
});

test('a hung request is abandoned at the cap and the line moves on', async () => {
  const host = [...serialHosts][0];
  void serialized(host, () => wait(300));
  await assert.rejects(
    serialized(host, async () => 'dropped', 60),
    /still running/,
  );
  const value = await serialized(host, async () => 'after the cap', 5_000);
  assert.equal(value, 'after the cap');
});
