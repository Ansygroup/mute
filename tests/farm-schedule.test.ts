import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { FarmItem, RunBounds } from '../src/server/farm/bounds.ts';
import { runFarm, stopFarm, type FarmDeps } from '../src/server/farm/schedule.ts';
import type { FarmRun } from '../src/server/farm/store.ts';
import type { WorkerFact } from '../src/server/farm/report.ts';

/*
 * The scheduler against a store that behaves like the tables: an item is claimed by taking its row,
 * the ceiling and the cap are checked in the same step, and what a worker spent is read rather than
 * counted. The Postgres version of this file proves the same claims against real rows.
 */

interface FakeItem {
  id: string;
  title: string;
  claimed: boolean;
  taskId?: string;
  state: 'open' | 'done' | 'cancelled';
  turnStatus: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  startedAt: number;
  finishedAt: number | null;
  costUsd: number;
  result?: string;
}

function fakeStore(options: { costPerWorker?: number; unpricedCalls?: number } = {}) {
  let clock = 1_000;
  const runs = new Map<string, FarmRun & { locked: boolean }>();
  const items = new Map<string, FakeItem[]>();
  const unpriced = new Map<string, number>();
  let next = 0;

  const inFlight = (runId: string) =>
    (items.get(runId) ?? []).filter((item) => item.turnStatus === 'running').length;

  const store = {
    now: () => clock,
    advance: (ms: number) => {
      clock += ms;
    },
    items: (runId: string) => items.get(runId) ?? [],
    async create(input: { threadId: string; items: readonly FarmItem[]; bounds: RunBounds }) {
      const id = `run-${++next}`;
      const run: FarmRun & { locked: boolean } = {
        id,
        threadId: input.threadId,
        state: 'running',
        budgetUsd: input.bounds.budgetUsd,
        workers: input.bounds.workers,
        items: input.items.length,
        started: 0,
        deadlineAt: input.bounds.deadlineAt,
        startedAt: clock,
        finishedAt: null,
        locked: false,
      };
      runs.set(id, run);
      unpriced.set(id, options.unpricedCalls ?? 0);
      items.set(
        id,
        input.items.map((item) => ({
          id: item.id,
          title: item.title,
          claimed: false,
          state: 'open' as const,
          turnStatus: 'queued' as const,
          startedAt: clock,
          finishedAt: null,
          costUsd: 0,
        })),
      );
      return run;
    },
    async read(runId: string) {
      const run = runs.get(runId);
      if (!run) return undefined;
      return { ...run, started: (items.get(runId) ?? []).filter((item) => item.claimed).length };
    },
    async claim(runId: string) {
      const run = runs.get(runId);
      if (!run || run.state !== 'running') return undefined;
      if (clock >= run.deadlineAt) return undefined;
      if (inFlight(runId) >= run.workers) return undefined;
      if ((await store.spend(runId)).unpricedCalls > 0) return undefined;
      if ((await store.spend(runId)).spentUsd >= run.budgetUsd) return undefined;
      const item = (items.get(runId) ?? []).find((candidate) => !candidate.claimed);
      if (!item) return undefined;
      item.claimed = true;
      item.turnStatus = 'running';
      return { id: item.id, title: item.title };
    },
    async attach(runId: string, itemId: string, taskId: string) {
      const item = (items.get(runId) ?? []).find((candidate) => candidate.id === itemId);
      if (item) item.taskId = taskId;
    },
    async spend(runId: string) {
      return {
        spentUsd: (items.get(runId) ?? []).reduce((sum, item) => sum + item.costUsd, 0),
        unpricedCalls: unpriced.get(runId) ?? 0,
      };
    },
    async sessions(runId: string) {
      return (items.get(runId) ?? []).map((item) => `session-${item.id}`);
    },
    async requestStop(runId: string, reason: string) {
      const run = runs.get(runId);
      if (!run) return undefined;
      if (run.state === 'running') {
        run.state = 'stopping';
        run.stoppedBy = reason;
      }
      return run;
    },
    async finish(runId: string, state: 'stopped' | 'done') {
      const run = runs.get(runId);
      if (!run) return;
      run.state = state;
      run.finishedAt = clock;
    },
    async workers(runId: string) {
      return (items.get(runId) ?? []).map((item): WorkerFact => {
        if (!item.taskId)
          return { taskId: item.id, title: item.title, taskState: 'open', costUsd: 0 };
        return {
          taskId: item.taskId,
          title: item.title,
          taskState: item.state,
          ...(item.result ? { result: item.result } : {}),
          turn: {
            status: item.turnStatus,
            startedAt: item.startedAt,
            finishedAt: item.finishedAt,
            promptTokens: 100,
            completionTokens: 20,
            ...(item.turnStatus === 'failed' ? { error: 'The site was down.' } : {}),
          },
          costUsd: item.costUsd,
        };
      });
    },
    async lockRun(runId: string) {
      const run = runs.get(runId);
      if (!run || run.locked) return false;
      run.locked = true;
      return true;
    },
    async renewLock(runId: string) {
      return runs.get(runId)?.locked === true;
    },
    async unlockRun(runId: string) {
      const run = runs.get(runId);
      if (run) run.locked = false;
    },
    permitsFor() {
      throw new Error('No permits in this test.');
    },
    settle(item: FakeItem, status: FakeItem['turnStatus'], result?: string) {
      item.turnStatus = status;
      item.state = status === 'succeeded' ? 'done' : status === 'failed' ? 'cancelled' : item.state;
      item.finishedAt = clock;
      item.costUsd = options.costPerWorker ?? 0.01;
      if (result) item.result = result;
    },
  };
  return store;
}

function deps(
  store: ReturnType<typeof fakeStore>,
  options: { delayMs?: number; hang?: boolean } = {},
): FarmDeps & { started: string[] } {
  const started: string[] = [];
  return {
    started,
    store: store as unknown as FarmDeps['store'],
    now: () => store.now(),
    async startWorker(item: FarmItem, run: FarmRun) {
      started.push(item.id);
      return { taskId: `task-${item.id}`, turnId: `turn-${item.id}` };
    },
    async awaitWorker(turnId: string, signal: AbortSignal) {
      const id = turnId.replace('turn-', '');
      const item = store.items('run-1').find((candidate) => candidate.id === id);
      if (options.hang) {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
        if (item) store.settle(item, 'cancelled');
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 1));
      store.advance(1_000);
      if (item) store.settle(item, 'succeeded', `${id} is done`);
    },
    async stopWorkers(run: FarmRun) {
      for (const item of store.items(run.id))
        if (item.turnStatus === 'running' || item.turnStatus === 'queued')
          store.settle(item, 'cancelled');
    },
  };
}

const items = (...titles: string[]): FarmItem[] => titles.map((title) => ({ id: title, title }));
const bounds: RunBounds = { budgetUsd: 1, workers: 2, deadlineAt: 1_000_000 };

describe('a farm run', () => {
  test('claims every item once and answers once', async () => {
    const store = fakeStore();
    const farmDeps = deps(store);
    const outcome = await runFarm(farmDeps, {
      threadId: 'thread-1',
      items: items('a', 'b', 'c'),
      bounds,
    });
    assert.deepEqual(farmDeps.started.sort(), ['a', 'b', 'c']);
    assert.equal(outcome.answer.totals.workers, 3);
    assert.equal(outcome.answer.totals.done, 3);
    assert.match(outcome.answer.headline, /3 of 3 done/);
  });

  test('holds the cap: the third worker waits for a slot rather than starting beside two', async () => {
    const store = fakeStore();
    let peak = 0;
    const farmDeps = deps(store, { delayMs: 5 });
    const original = farmDeps.startWorker;
    farmDeps.startWorker = async (item, run) => {
      const started = await original(item, run);
      peak = Math.max(
        peak,
        store.items(run.id).filter((candidate) => candidate.turnStatus === 'running').length,
      );
      return started;
    };
    await runFarm(farmDeps, { threadId: 'thread-1', items: items('a', 'b', 'c'), bounds });
    assert.equal(peak <= 2, true);
  });

  test('stops taking work at the ceiling and says so in the answer', async () => {
    const store = fakeStore({ costPerWorker: 1.1 });
    const outcome = await runFarm(deps(store), {
      threadId: 'thread-1',
      items: items('a', 'b', 'c'),
      bounds: { budgetUsd: 1, workers: 2, deadlineAt: 1_000_000 },
    });
    // Two workers were already in flight when the first reported, so the run passes its ceiling by
    // those two and refuses the third. That overshoot is why the ceiling is also read inside each
    // turn: a run whose scheduler is gone still cannot spend without limit.
    assert.equal(outcome.answer.totals.done, 2);
    assert.equal(outcome.answer.totals.needsYou, 1);
    assert.match(outcome.answer.headline, /ceiling/);
    assert.equal(outcome.answer.totals.costUsd > 1, true);
  });

  test('a run with a call that has no price stops rather than counting it as free', async () => {
    const store = fakeStore({ unpricedCalls: 1 });
    const farmDeps = deps(store);
    const outcome = await runFarm(farmDeps, {
      threadId: 'thread-1',
      items: items('a', 'b'),
      bounds,
    });
    assert.deepEqual(farmDeps.started, []);
    assert.equal(outcome.answer.totals.needsYou, 2);
    assert.match(outcome.answer.headline, /no recorded price/);
  });

  test('a stop from outside reaches the worker that is already in flight', async () => {
    const store = fakeStore();
    const farmDeps = deps(store, { hang: true });
    const running = runFarm(farmDeps, { threadId: 'thread-1', items: items('a', 'b'), bounds });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const answer = await stopFarm(farmDeps, 'run-1', 'The owner stopped the run.');
    assert.equal(answer?.state, 'stopped');
    assert.equal(answer?.totals.running, 0);
    assert.equal(answer?.totals.needsYou, 2);
    await running;
  });

  test('refuses a single item before it writes a run or spends a token', async () => {
    const store = fakeStore();
    const outcome = await runFarm(deps(store), { threadId: 'thread-1', items: items('a'), bounds });
    assert.match(outcome.refused ?? '', /One item is one task/);
    assert.equal(outcome.answer.totals.workers, 0);
  });
});
