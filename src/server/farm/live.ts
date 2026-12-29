import type { Pool } from 'pg';

import type { FarmItem, RunBounds } from './bounds.ts';
import type { FarmAnswer } from './report.ts';
import { runFarm, stopFarm, type FarmDeps, type FarmOutcome } from './schedule.ts';
import { createFarmStore, type FarmRun, type FarmStore } from './store.ts';
import { cancelTurns } from '../thread.ts';
import { transaction } from '../transaction.ts';

/*
 * The farm, wired to the runtime it was written for.
 *
 * Everything in this directory was tested and nothing called it: the scheduler had no production
 * deps, so `startWorker` existed only as a fake and `turns.farm_run_id` was never written. This is
 * the production half of that seam and nothing more - a worker is the task and turn the runtime
 * already knows how to make, a stop is the cancel it already knows how to do, and the run's row is
 * the only new record. What it deliberately does not do is decide when to fan out: that belongs to
 * whatever asks for a run, and is the next step, not this one.
 */

/** The statuses after which a worker's turn will not change again. */
const settled = new Set(['succeeded', 'failed', 'cancelled', 'waiting']);

/** What one worker is asked, in the words the turn reads. */
export function workerPrompt(item: FarmItem): string {
  return `${item.title}\n\nDo this part of the work, then say what you found and what you could not check.`;
}

export interface FarmStartRequest {
  /** The task the owner is watching, which a stop arrives on. */
  taskId: string;
  threadId: string;
  items: readonly FarmItem[];
  bounds: RunBounds;
  medianTaskUsd?: number;
}

export interface FarmRuntimeOptions {
  pool: Pool;
  ownerId: string;
  /** Creates one worker the way any task is created, and returns the turn that carries it. */
  startWorker(input: {
    runId: string;
    threadId: string;
    item: FarmItem;
    prompt: string;
  }): Promise<{ taskId: string; turnId: string }>;
  /** How often a worker's row is read while the run waits for it. */
  pollMs?: number;
  now?: () => number;
}

export interface FarmRuntime {
  store: FarmStore;
  /** Creates the run's tables. Called by `start`, so a run never begins without them. */
  initialize(): Promise<void>;
  start(request: FarmStartRequest): Promise<FarmOutcome>;
  stop(runId: string, reason: string): Promise<FarmAnswer | undefined>;
}

export function createFarmRuntime(options: FarmRuntimeOptions): FarmRuntime {
  const store = createFarmStore(options.pool, options.ownerId);
  const pollMs = options.pollMs ?? 500;
  let ready: Promise<void> | undefined;

  const initialize = () => {
    ready ??= store.initialize();
    return ready;
  };

  /** Waits until the turn stops changing, or the run stops waiting for it. */
  const awaitWorker = async (turnId: string, signal: AbortSignal): Promise<void> => {
    for (;;) {
      const { rows } = await options.pool.query<{ status: string }>(
        'SELECT status FROM turns WHERE id=$1 AND owner_id=$2',
        [turnId, options.ownerId],
      );
      const status = rows[0]?.status;
      if (!status || settled.has(status) || signal.aborted) return;
      await pause(pollMs, signal);
    }
  };

  /** Stops the run's workers: the turns it started, found by the source id they were given. */
  const stopWorkers = async (run: FarmRun): Promise<void> => {
    await transaction(
      (client) =>
        cancelTurns(
          client,
          run.threadId,
          { sourcePrefix: `orchestrator:${run.id}:`, background: true },
          undefined,
          'owner',
        ),
      options.pool,
    );
  };

  /** Binds the run to the task the owner is watching, so a stop on that task reaches the run. */
  const bindTask = async (runId: string, taskId: string): Promise<void> => {
    const { rowCount } = await options.pool.query(
      'UPDATE tasks SET farm_run_id=$1,updated_at=now() WHERE id=$2 AND owner_id=$3',
      [runId, taskId, options.ownerId],
    );
    if (!rowCount)
      throw new Error('The task a farm run belongs to was not found, so the run was not started.');
  };

  const deps = (taskId: string): FarmDeps => ({
    store: {
      ...store,
      create: async (input) => {
        const run = await store.create(input);
        await bindTask(run.id, taskId);
        return run;
      },
    },
    startWorker: (item, run) =>
      options.startWorker({
        runId: run.id,
        threadId: run.threadId,
        item,
        prompt: workerPrompt(item),
      }),
    awaitWorker,
    stopWorkers,
    now: options.now ?? Date.now,
  });

  return {
    store,
    initialize,
    async start(request) {
      await initialize();
      return runFarm(deps(request.taskId), request);
    },
    stop: (runId, reason) => stopFarm({ store, stopWorkers }, runId, reason),
  };
}

/** Resolves after `ms`, or as soon as the run stops waiting. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    if (signal.aborted) done();
    else signal.addEventListener('abort', done, { once: true });
  });
}
