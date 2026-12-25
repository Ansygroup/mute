import {
  assertFarmBounds,
  fanOutRefusal,
  farmDailyPoolCalls,
  farmEstimateCallsPerWorker,
  refusalLine,
  startRefusal,
  type FarmItem,
  type RunBounds,
} from './bounds.ts';
import { farmReport, runTerminalState, type FarmAnswer } from './report.ts';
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
  startWorker(
    item: FarmItem,
    run: FarmRun,
    signal?: AbortSignal,
  ): Promise<{ taskId: string; turnId: string }>;
  /** Resolves when that worker's turn stops changing, whatever it ended as. */
  awaitWorker(turnId: string, signal: AbortSignal): Promise<void>;
  /**
   * Stops the run's workers that are queued or already in flight. Idempotent: the
   * scheduler and an outside stop can both call it for the same run, and the second
   * call must find nothing left to stop rather than stop something twice.
   */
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

  // What one worker is expected to cost is reserved when it is claimed, so the estimate
  // is settled before the run exists: the caller's median when there is one, otherwise
  // the ceiling split across the items. Both are estimates, not measurements.
  const bounds: RunBounds = {
    ...request.bounds,
    estimateUsdPerWorker:
      request.bounds.estimateUsdPerWorker ??
      (request.medianTaskUsd && request.medianTaskUsd > 0
        ? request.medianTaskUsd
        : request.bounds.budgetUsd / request.items.length),
    estimateCallsPerWorker:
      request.bounds.estimateCallsPerWorker ?? farmEstimateCallsPerWorker,
    dailyPoolCalls: Math.min(
      request.bounds.dailyPoolCalls ?? farmDailyPoolCalls,
      farmDailyPoolCalls,
    ),
  };
  assertFarmBounds(bounds);
  const run = await deps.store.create({
    threadId: request.threadId,
    items: request.items,
    bounds,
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

  const stop = async (reason: string, outcome: 'stopped' | 'failed' = 'stopped') => {
    if (stopping) return;
    stopping = true;
    try {
      // Durable first, signal second, closed last: the row says stopping before any
      // worker is signalled, so no claim can start behind the stop, and the run is only
      // recorded closed after its workers have actually been stopped. A budget or
      // deadline refusal closes failed, not stopped: only the owner's stop is stopped.
      await deps.store.requestStop(run.id, reason);
      controller.abort();
      await deps.stopWorkers(run);
      await deps.store.finish(run.id, outcome, reason);
    } catch (error) {
      stopping = false;
      throw error;
    }
  };

  try {
    for (;;) {
      if (!stopping) {
        const item = await deps.store.claim(run.id);
        if (item) {
          // A stop that landed after the claim must not let a new worker start
          // behind it. The signal goes to the starter as well, so turn creation
          // itself can refuse once the stop has fired.
          const beforeStart = await deps.store.read(run.id);
          if (!beforeStart || beforeStart.state !== 'running') {
            await deps.store.settleReservation(run.id, item.id).catch(() => undefined);
            continue;
          }
          let worker: { taskId: string; turnId: string };
          try {
            worker = await deps.startWorker(item, run, controller.signal);
          } catch {
            // The item is claimed and no worker exists for it: release its reservation
            // and let the answer name it as needing the owner. The other items are
            // independent, so one worker that could not start does not stop them.
            await deps.store.settleReservation(run.id, item.id).catch(() => undefined);
            continue;
          }
          await deps.store.attach(run.id, item.id, worker.taskId).catch(() => undefined);
          pending.set(
            worker.taskId,
            deps
              .awaitWorker(worker.turnId, controller.signal)
              .catch(() => undefined)
              .finally(async () => {
                // Settling releases the estimate; what the worker actually spent is
                // read from model_usage, so the next claim sees the real number.
                await deps.store.settleReservation(run.id, item.id).catch(() => undefined);
                pending.delete(worker.taskId);
              }),
          );
          continue;
        }
        const current = await deps.store.read(run.id);
        if (!current) break;
        const refusal = startRefusal(
          { ...bounds, budgetUsd: current.budgetUsd, deadlineAt: current.deadlineAt },
          {
            spentUsd: await deps.store.spentUsd(run.id),
            reservedUsd: await deps.store.reservedUsd(run.id),
            reservedCallsToday: await deps.store.reservedCallsToday(),
            started: current.started,
            items: current.items,
            now: deps.now(),
          },
          current.state === 'running' ? 'running' : 'stopping',
        );
        // A full lane is a reason to wait for a slot. A budget refusal while workers
        // are still in flight is also a reason to wait: dollar reservations settle at
        // what they actually spent, which may leave room the estimate did not, and
        // workers already running are not killed for a refusal about new work. Only a
        // refusal with nobody in flight is final. The rest stop the run taking work.
        const budgetWait =
          (refusal === 'spent' || refusal === 'daily-pool') && pending.size > 0;
        if (refusal && refusal !== 'full' && !budgetWait) {
          await stop(
            refusal === 'stopped'
              ? (current.stoppedBy ?? 'The run was stopped.')
              : refusalLine(refusal, { ...bounds, deadlineAt: current.deadlineAt }),
            refusal === 'stopped' ? 'stopped' : 'failed',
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
    try {
      const finished = await deps.store.read(run.id);
      // The closing state is computed from the workers, never assumed: a run whose
      // worker fell closes failed, not done. A run still stopping belongs to whoever
      // is stopping it, and a run with workers still in flight is not at quiescence,
      // so both are left open rather than closed over live work.
      if (finished && finished.state === 'running' && pending.size === 0)
        await deps.store.finish(
          run.id,
          runTerminalState(finished, await deps.store.workers(run.id), deps.now()),
        );
    } finally {
      await deps.store.unlockRun(run.id);
    }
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
  // A run that already closed keeps its outcome: stopping a finished run must not
  // rewrite done or failed into stopped, and there is nothing left to signal.
  if (run.state === 'running' || run.state === 'stopping') {
    await deps.stopWorkers(run);
    await deps.store.finish(runId, 'stopped');
  }
  const final = (await deps.store.read(runId)) ?? run;
  return farmReport(final, await deps.store.workers(runId), Date.now());
}

/**
 * The stop that reaches the workers themselves, for whoever wires the farm up.
 *
 * Queued turns are cancelled in the record so they can never be claimed, and every
 * turn the run owns - queued or running - is handed to the turn machinery's abort,
 * which is the same signal the owner's Stop uses. The caller supplies that abort
 * (`abortTurns` in thread.ts) so this module does not reach into the turn path.
 */
export function createStopWorkers(
  store: Pick<FarmStore, 'cancelQueuedTurns' | 'workerTurnIds'>,
  abortTurns: (turnIds: string[]) => void,
): FarmDeps['stopWorkers'] {
  return async (run: FarmRun) => {
    const running = await store.workerTurnIds(run.id);
    let cancelled: string[] = [];
    try {
      cancelled = await store.cancelQueuedTurns(run.id);
    } finally {
      abortTurns([...new Set([...running, ...cancelled])]);
    }
  };
}
