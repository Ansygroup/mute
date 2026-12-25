import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { FarmItem, RunBounds } from '../src/server/farm/bounds.ts';
import {
  createStopWorkers,
  runFarm,
  stopFarm,
  type FarmDeps,
} from '../src/server/farm/schedule.ts';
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

function fakeStore(options: { costPerWorker?: number } = {}) {
  let clock = 1_000;
  const runs = new Map<string, FarmRun & { locked: boolean }>();
  const items = new Map<string, FakeItem[]>();
  const reservations = new Map<
    string,
    Map<string, { usd: number; calls: number; open: boolean }>
  >();
  const estimates = new Map<string, { usd: number; calls: number; pool: number }>();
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
      reservations.set(id, new Map());
      estimates.set(id, {
        usd:
          input.bounds.estimateUsdPerWorker ??
          (input.items.length > 0 ? input.bounds.budgetUsd / input.items.length : 0),
        calls: input.bounds.estimateCallsPerWorker ?? 3,
        pool: input.bounds.dailyPoolCalls ?? 80,
      });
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
      const estimate = estimates.get(runId) ?? { usd: 0, calls: 3, pool: 80 };
      const held = [...(reservations.get(runId)?.values() ?? [])];
      const openUsd = held.filter((one) => one.open).reduce((sum, one) => sum + one.usd, 0);
      // Settled spend only: a worker still holding its reservation is counted once,
      // through the reservation, not again through what it has spent so far.
      const settledIds = new Set(
        [...(reservations.get(runId)?.entries() ?? [])]
          .filter(([, one]) => !one.open)
          .map(([id]) => id),
      );
      const settledUsd = (items.get(runId) ?? [])
        .filter((item) => settledIds.has(item.id) || !reservations.get(runId)?.has(item.id))
        .reduce((sum, item) => sum + item.costUsd, 0);
      if (settledUsd + openUsd + estimate.usd > run.budgetUsd) return undefined;
      const callsToday = [...reservations.values()]
        .flatMap((byItem) => [...byItem.values()])
        .reduce((sum, one) => sum + one.calls, 0);
      if (callsToday + estimate.calls > estimate.pool) return undefined;
      const item = (items.get(runId) ?? []).find((candidate) => !candidate.claimed);
      if (!item) return undefined;
      item.claimed = true;
      item.turnStatus = 'running';
      reservations
        .get(runId)
        ?.set(item.id, { usd: estimate.usd, calls: estimate.calls, open: true });
      return { id: item.id, title: item.title };
    },
    async settleReservation(runId: string, itemId: string) {
      const reservation = reservations.get(runId)?.get(itemId);
      if (reservation) reservation.open = false;
    },
    async reservedUsd(runId: string) {
      return [...(reservations.get(runId)?.values() ?? [])]
        .filter((one) => one.open)
        .reduce((sum, one) => sum + one.usd, 0);
    },
    async reservedCallsToday() {
      return [...reservations.values()]
        .flatMap((byItem) => [...byItem.values()])
        .reduce((sum, one) => sum + one.calls, 0);
    },
    async workerTurnIds(runId: string) {
      return (items.get(runId) ?? [])
        .filter((item) => item.taskId && item.turnStatus === 'running')
        .map((item) => `turn-${item.id}`);
    },
    async cancelQueuedTurns(runId: string) {
      const queued = (items.get(runId) ?? []).filter(
        (item) => item.taskId && item.turnStatus === 'queued',
      );
      for (const item of queued) store.settle(item, 'cancelled');
      return queued.map((item) => `turn-${item.id}`);
    },
    async attach(runId: string, itemId: string, taskId: string) {
      const item = (items.get(runId) ?? []).find((candidate) => candidate.id === itemId);
      if (item) item.taskId = taskId;
    },
    async spentUsd(runId: string) {
      return (items.get(runId) ?? []).reduce((sum, item) => sum + item.costUsd, 0);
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
    async finish(runId: string, state: 'stopped' | 'done' | 'failed', reason?: string) {
      const run = runs.get(runId);
      if (!run) return false;
      const allowed =
        state === 'stopped'
          ? run.state === 'running' || run.state === 'stopping'
          : state === 'done'
            ? run.state === 'running'
            : run.state === 'running' ||
              (run.state === 'stopping' && run.stoppedBy === reason);
      if (!allowed) return false;
      run.state = state;
      if (reason && !run.stoppedBy) run.stoppedBy = reason;
      run.finishedAt = clock;
      return true;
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
  options: {
    delayMs?: number;
    hang?: boolean;
    failIds?: string[];
    onStopWorkers?: () => void;
  } = {},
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
      if (item && options.failIds?.includes(id)) store.settle(item, 'failed');
      else if (item) store.settle(item, 'succeeded', `${id} is done`);
    },
    async stopWorkers(run: FarmRun) {
      options.onStopWorkers?.();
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
    // Two workers were already in flight when the first reported, each holding a
    // reservation of a third of the ceiling, and each then spent more than its
    // estimate. The estimate is not a hard cutoff - that overshoot is reported, and
    // the third worker is refused once the settled spend passes the ceiling.
    assert.equal(outcome.answer.state, 'failed');
    assert.equal(outcome.answer.totals.done, 2);
    assert.equal(outcome.answer.totals.needsYou, 1);
    assert.match(outcome.answer.headline, /ceiling/);
    assert.equal(outcome.answer.totals.costUsd > 1, true);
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

  test('a fallen worker closes the run failed, and the others still finish', async () => {
    const store = fakeStore();
    const outcome = await runFarm(deps(store, { failIds: ['b'] }), {
      threadId: 'thread-1',
      items: items('a', 'b', 'c'),
      bounds,
    });
    assert.equal(outcome.answer.state, 'failed');
    assert.equal(outcome.answer.totals.done, 2);
    assert.equal(outcome.answer.totals.failed, 1);
    assert.match(outcome.answer.headline, /1 failed/);
  });

  test('reservations claim only what the ceiling can hold', async () => {
    const store = fakeStore({ costPerWorker: 1 });
    const farmDeps = deps(store, { delayMs: 5 });
    const outcome = await runFarm(farmDeps, {
      threadId: 'thread-1',
      items: items('a', 'b', 'c', 'd', 'e'),
      bounds: { budgetUsd: 2, workers: 5, deadlineAt: 1_000_000, estimateUsdPerWorker: 1 },
    });
    // Exactly two workers were ever claimed against a ceiling that holds two.
    assert.deepEqual(farmDeps.started.sort(), ['a', 'b']);
    assert.equal(outcome.answer.state, 'failed');
    assert.equal(outcome.answer.totals.done, 2);
    assert.equal(outcome.answer.totals.needsYou, 3);
    assert.match(outcome.answer.headline, /ceiling/);
  });

  test('the daily pool refuses workers a free provider would let through', async () => {
    const store = fakeStore({ costPerWorker: 0 });
    const farmDeps = deps(store, { delayMs: 5 });
    const outcome = await runFarm(farmDeps, {
      threadId: 'thread-1',
      items: items('a', 'b', 'c'),
      bounds: {
        budgetUsd: 1,
        workers: 3,
        deadlineAt: 1_000_000,
        estimateUsdPerWorker: 0,
        estimateCallsPerWorker: 3,
        dailyPoolCalls: 6,
      },
    });
    assert.deepEqual(farmDeps.started.sort(), ['a', 'b']);
    assert.equal(outcome.answer.state, 'failed');
    assert.match(outcome.answer.headline, /pool of 6/);
  });

  test('workers are stopped before the run is recorded stopped', async () => {
    const store = fakeStore();
    let stateWhenStopped: string | undefined;
    const farmDeps = deps(store, { hang: true });
    const running = runFarm(farmDeps, { threadId: 'thread-1', items: items('a', 'b'), bounds });
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Read the run's state at the moment its workers are signalled.
    farmDeps.stopWorkers = async (run) => {
      stateWhenStopped = (await store.read(run.id))?.state;
      for (const item of store.items(run.id))
        if (item.turnStatus === 'running' || item.turnStatus === 'queued')
          store.settle(item, 'cancelled');
    };
    const answer = await stopFarm(farmDeps, 'run-1', 'The owner stopped the run.');
    assert.equal(stateWhenStopped, 'stopping');
    assert.equal(answer?.state, 'stopped');
    await running;
  });

  test('stopping a run that already finished keeps its outcome', async () => {
    const store = fakeStore();
    const farmDeps = deps(store);
    const outcome = await runFarm(farmDeps, {
      threadId: 'thread-1',
      items: items('a', 'b'),
      bounds,
    });
    assert.equal(outcome.answer.state, 'done');
    const answer = await stopFarm(farmDeps, 'run-1', 'Too late.');
    assert.equal(answer?.state, 'done');
    assert.equal(answer?.totals.done, 2);
  });

  test('the wired stop cancels queued turns and aborts every worker turn', async () => {
    const store = fakeStore();
    const run = await store.create({
      threadId: 'thread-1',
      items: items('a', 'b'),
      bounds,
    });
    await store.claim(run.id);
    await store.attach(run.id, 'a', 'task-a');
    const aborted: string[] = [];
    const stopWorkers = createStopWorkers(
      store as unknown as Parameters<typeof createStopWorkers>[0],
      (turnIds) => aborted.push(...turnIds),
    );
    await stopWorkers(run as FarmRun);
    assert.deepEqual(aborted, ['turn-a']);
  });

  test('refuses a single item before it writes a run or spends a token', async () => {
    const store = fakeStore();
    const outcome = await runFarm(deps(store), { threadId: 'thread-1', items: items('a'), bounds });
    assert.match(outcome.refused ?? '', /One item is one task/);
    assert.equal(outcome.answer.totals.workers, 0);
  });
});
