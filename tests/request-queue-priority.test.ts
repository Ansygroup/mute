import assert from 'node:assert/strict';
import test from 'node:test';
import { serialized } from '../src/server/request-queue.ts';
import { asAnswer, currentPurpose } from '../src/shared/request-priority.ts';

const host = 'text.pollinations.ai';

test('the answer runs before internal work that was already waiting', async () => {
  const order: string[] = [];
  let release!: () => void;
  const inFlight = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = serialized(
    host,
    async () => {
      order.push('internal-running');
      await inFlight;
    },
    5_000,
    'internal',
  );
  const waiting = serialized(
    host,
    async () => {
      order.push('internal-waiting');
    },
    5_000,
    'internal',
  );
  const answer = serialized(
    host,
    async () => {
      order.push('answer');
    },
    5_000,
    'answer',
  );
  release();
  await Promise.all([running, waiting, answer]);
  assert.deepEqual(
    order,
    ['internal-running', 'answer', 'internal-waiting'],
    'the answer takes the slot as soon as it frees, ahead of internal work already in the queue',
  );
});

test('internal work runs in arrival order when no answer is waiting', async () => {
  const order: string[] = [];
  await Promise.all([
    serialized(host, async () => void order.push('a'), 5_000, 'internal'),
    serialized(host, async () => void order.push('b'), 5_000, 'internal'),
  ]);
  assert.deepEqual(order, ['a', 'b']);
});

test('a call is internal unless it says otherwise', () => {
  assert.equal(currentPurpose(), 'internal', 'the default lane is the low one');
  assert.equal(
    asAnswer(() => currentPurpose()),
    'answer',
    'only work marked as the answer runs in the high lane',
  );
});
