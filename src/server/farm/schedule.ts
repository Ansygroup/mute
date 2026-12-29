import {
  fanOutRefusal,
  refusalLine,
  startRefusal,
  type FarmItem,
  type RunBounds,
} from './bounds.ts';
import { farmReport, type FarmAnswer } from './report.ts';
import type { FarmRun, FarmStore } from './store.ts';

/*
 * The scheduler.
 *
 * It does not run a model and it does not own a queue: a worker is a task, and a task's turn is
 * claimed from the one turn queue that already exists. What the scheduler owns is the decision to
 * start the next worker, which the run's own record makes for it. Nothing here holds a count in
 * memory that a crash could lose.
 */

export interface FarmDeps {
  store: FarmStore;
  /** Creates one worker the way a task started from chat is created, and returns its turn. */
  startWorker(item: FarmItem, run: FarmRun): Promise<{ taskId: string; turnId: string }>;
  /** Resolves when that worker's turn stops changing, whatever it ended as. */
  awaitWorker(turnId: string, signal: AbortSignal): Promise<void>;
  /** Stops the run's workers that are queued or already in flight. */
  stopWorkers(run: FarmRun): Promise<void>;
  now(): number;
}

export interface FarmRequest {
  threadId: string;
  items: readonly FarmItem[];
  bounds: RunBounds;
  medianTaskUsd?: number;
}

export interface FarmOutcome {
  answer: FarmAnswer;
  /** Set when the farm refused before it started anything. */
  refused?: string;
}

/**
 * Runs one farm, and answers once.
 *
 * A refusal is a result, not an error: the farm says why the work should not be split and the owner
 * decides. Once it starts, it claims one item at a time, starts that worker, and stops the run the
 * moment its own record says stop.
 */
export async function runFarm(deps: FarmDeps, request: FarmRequest): Promise<FarmOutcome> {
  const refused = fanOutRefusal({
    items: request.items,
    bounds: request.bounds,
    medianTaskUsd: request.medianTaskUsd ?? 0,
  });
  if (refused)
    return {
      answer: farmReport(
        {
          id: '',
          state: 'stopped',
          startedAt: deps.now(),
          finishedAt: deps.now(),
          stoppedBy: refused,
          budgetUsd: request.bounds.budgetUsd,
        },
        [],
        deps.now(),
      ),
      refused,
    };

  const run = await deps.store.create({
    threadId: request.threadId,
    items: request.items,
    bounds: request.bounds,
  });
  const lockMs = 30_000;
  if (!(await deps.store.lockRun(run.id, lockMs))) {
    const held = 'This run already has a scheduler working on it.';
    return {
      answer: farmReport(
        { ...run, state: 'stopped', stoppedBy: held, finishedAt: deps.now() },
        await deps.store.workers(run.id),
        deps.now(),
      ),
      refused: held,
    };
  }

  const controller = new AbortController();
  const renewal = setInterval(() => {
    void deps.store
      .renewLock(run.id, lockMs)
      .then((held) => {
        if (!held) controller.abort();
      })
      .catch(() => {});
  }, lockMs / 3);
  // The owner's stop lands in the run's row, and a scheduler waiting on a worker has to see it:
  // waiting for the next worker to finish would keep a stopped run spending.
  const watcher = setInterval(() => {
    void deps.store
      .read(run.id)
      .then((current) => {
        if (!current || current.state !== 'running') controller.abort();
      })
      .catch(() => {});
  }, 1_000);
  const deadline = setTimeout(() => controller.abort(), Math.max(0, run.deadlineAt - deps.now()));
  const pending = new Map<string, Promise<void>>();
  let stopping = false;

  const stop = async (reason: string) => {
    if (stopping) return;
    stopping = true;
    await deps.store.requestStop(run.id, reason);
    controller.abort();
    await deps.store.finish(run.id, 'stopped');
    await deps.stopWorkers(run);
  };

  try {
    for (;;) {
      if (!stopping) {
        const item = await deps.store.claim(run.id);
        if (item) {
          const worker = await deps.startWorker(item, run);
          await deps.store.attach(run.id, item.id, worker.taskId);
          pending.set(
            worker.taskId,
            deps
              .awaitWorker(worker.turnId, controller.signal)
              .catch(() => undefined)
              .finally(() => pending.delete(worker.taskId)),
          );
          continue;
        }
        const current = await deps.store.read(run.id);
        if (!current) break;
        const spend = await deps.store.spend(run.id);
        const refusal = startRefusal(
          {
            budgetUsd: current.budgetUsd,
            workers: current.workers,
            deadlineAt: current.deadlineAt,
          },
          {
            spentUsd: spend.spentUsd,
            unpricedCalls: spend.unpricedCalls,
            started: current.started,
            items: current.items,
            now: deps.now(),
          },
          current.state === 'running' ? 'running' : 'stopping',
        );
        // A full lane or a full item list is a reason to wait for a slot; the other four are
        // reasons the run must stop taking work.
        if (refusal && refusal !== 'full') {
          await stop(
            refusal === 'stopped'
              ? (current.stoppedBy ?? 'The run was stopped.')
              : refusalLine(
                  refusal,
                  {
                    budgetUsd: current.budgetUsd,
                    workers: current.workers,
                    deadlineAt: current.deadlineAt,
                  },
                  spend.unpricedCalls,
                ),
          );
        }
      }
      if (!pending.size) break;
      await Promise.race(pending.values());
    }
  } finally {
    clearInterval(watcher);
    clearInterval(renewal);
    clearTimeout(deadline);
    const finished = await deps.store.read(run.id);
    if (finished && finished.state === 'running') await deps.store.finish(run.id, 'done');
    await deps.store.unlockRun(run.id);
  }

  const final = (await deps.store.read(run.id)) ?? run;
  return { answer: farmReport(final, await deps.store.workers(run.id), deps.now()) };
}

/** Stops a run from outside the scheduler, for the owner's stop. */
export async function stopFarm(
  deps: Pick<FarmDeps, 'store' | 'stopWorkers'>,
  runId: string,
  reason: string,
): Promise<FarmAnswer | undefined> {
  const run = await deps.store.requestStop(runId, reason);
  if (!run) return undefined;
  await deps.stopWorkers(run);
  await deps.store.finish(runId, 'stopped');
  const final = (await deps.store.read(runId)) ?? run;
  return farmReport(final, await deps.store.workers(runId), Date.now());
}
