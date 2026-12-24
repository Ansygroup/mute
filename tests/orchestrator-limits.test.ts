import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countingSlots,
  defaultTokenCeiling,
  maxParallelWorkers,
  tokenCeiling,
  withTokenCeiling,
} from '../src/server/orchestrator/limits.ts';
import type { RunWorker } from '../src/server/orchestrator/dispatch.ts';

test('no more than three workers hold a slot at once', async () => {
  assert.equal(maxParallelWorkers, 3);
  const slots = countingSlots();
  let inUse = 0;
  let peak = 0;
  const work = Array.from({ length: 9 }, () =>
    (async () => {
      const release = await slots.acquire();
      inUse += 1;
      peak = Math.max(peak, inUse);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inUse -= 1;
      release();
    })(),
  );
  await Promise.all(work);
  assert.equal(peak, 3, `the peak was ${peak}`);
});

test('a released slot is handed to the next worker, and releasing twice does not free two', async () => {
  const slots = countingSlots(1);
  const first = await slots.acquire();
  let secondIn = false;
  const second = (async () => {
    const release = await slots.acquire();
    secondIn = true;
    release();
  })();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(secondIn, false, 'the second worker started while the first held the slot');
  first();
  first();
  await second;
  assert.equal(secondIn, true);
});

test('the ceiling comes from the deployment, and a bad value falls back to the default', () => {
  assert.equal(tokenCeiling({ MUTE_ORCHESTRATOR_TOKENS: '5000' }), 5000);
  assert.equal(tokenCeiling({ MUTE_ORCHESTRATOR_TOKENS: '0' }), defaultTokenCeiling);
  assert.equal(tokenCeiling({ MUTE_ORCHESTRATOR_TOKENS: 'lots' }), defaultTokenCeiling);
  assert.equal(tokenCeiling({}), defaultTokenCeiling);
});

test('a worker is not started once the run has spent its ceiling', async () => {
  const started: string[] = [];
  const worker: RunWorker = async (task) => {
    started.push(task.id);
    return {
      wallMs: 1,
      status: 'succeeded',
      promptTokens: 600,
      completionTokens: 400,
      summary: `done ${task.id}`,
    };
  };
  const budgeted = withTokenCeiling(worker, 1_000);
  const task = { id: 'one', title: 'First', approach: 'Do it' };
  await budgeted.run(task, 1, new AbortController().signal);
  assert.equal(budgeted.spent(), 1_000);
  assert.equal(budgeted.exhausted(), true);
  await assert.rejects(
    () => budgeted.run({ ...task, id: 'two' }, 1, new AbortController().signal),
    /spent its 1000 tokens/,
  );
  assert.deepEqual(started, ['one'], 'the second worker was started after the ceiling');
});

test('a worker that reports no tokens stops the run instead of counting zero', async () => {
  const started: string[] = [];
  const worker: RunWorker = async (task) => {
    started.push(task.id);
    return {
      wallMs: 1,
      status: 'succeeded',
      promptTokens: 0,
      completionTokens: 0,
      summary: 'no usage reported',
    };
  };
  const budgeted = withTokenCeiling(worker, 1_000);
  const task = { id: 'one', title: 'First', approach: 'Do it' };
  await assert.rejects(
    () => budgeted.run(task, 1, new AbortController().signal),
    /cannot measure what it spends/,
  );
  assert.equal(budgeted.measurable(), false);
  await assert.rejects(
    () => budgeted.run({ ...task, id: 'two' }, 1, new AbortController().signal),
    /cannot measure what it spends/,
  );
  assert.deepEqual(started, ['one'], 'a run that cannot be priced started another worker');
});
