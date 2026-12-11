import type { RunWorker, SlotGate } from './dispatch.ts';

/**
 * The bounds a multi-worker run stays inside.
 *
 * Three workers at a time is the cap because this deployment runs on one core: a fourth does not
 * finish sooner, it only makes the other three slower. The token ceiling exists because a run
 * that spends without one can eat a day's model quota in a minute and leave the rest of the day
 * without a model, so a worker is not started once the run has spent its ceiling.
 */
export const maxParallelWorkers = 3;

/** What a run may spend when the deployment does not say. */
export const defaultTokenCeiling = 120_000;

/** The run's token ceiling, from `NOD_ORCHESTRATOR_TOKENS`, or the default. */
export function tokenCeiling(env: NodeJS.ProcessEnv = process.env): number {
  const given = Number(env.NOD_ORCHESTRATOR_TOKENS);
  return Number.isFinite(given) && given > 0 ? Math.floor(given) : defaultTokenCeiling;
}

/**
 * A slot gate that lets at most `limit` workers in at once.
 *
 * The dispatcher takes a slot and gives it back; this is the gate for a run that is not sitting
 * on the lane leases, and it is what makes the parallel cap a fact rather than a hope.
 */
export function countingSlots(limit: number = maxParallelWorkers): SlotGate {
  let inUse = 0;
  const waiting: Array<() => void> = [];
  return {
    async acquire() {
      if (inUse >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
      inUse += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        inUse -= 1;
        waiting.shift()?.();
      };
    },
  };
}

export interface BudgetedRun {
  run: RunWorker;
  /** What the run has spent so far, in tokens, as the workers reported it. */
  spent(): number;
  /** True once the ceiling is met, so nothing else may start. */
  exhausted(): boolean;
  /** False once a worker reported no tokens, which means the run cannot price itself. */
  measurable(): boolean;
}

/**
 * Wraps a worker so a run stops starting work once it has spent its ceiling.
 *
 * The check is before a worker starts: a run can pass its ceiling by the one worker already
 * running, and that worker is allowed to finish, because killing it would waste the tokens it
 * has already spent and lose the result it was about to write.
 */
export function withTokenCeiling(run: RunWorker, ceiling: number): BudgetedRun {
  let spent = 0;
  let unmeasurable: string | undefined;
  return {
    spent: () => spent,
    exhausted: () => spent >= ceiling,
    measurable: () => unmeasurable === undefined,
    run: async (task, attempt, signal) => {
      if (unmeasurable !== undefined) throw new Error(unmeasurable);
      if (spent >= ceiling)
        throw new Error(
          `The run spent its ${ceiling} tokens, so the worker for ${task.id} was not started.`,
        );
      const outcome = await run(task, attempt, signal);
      const used = outcome.promptTokens + outcome.completionTokens;
      // A worker that reports no tokens is a worker this run cannot price, and a ceiling that
      // Counts zeros is a ceiling that never stops: the run fails closed instead.
      if (used <= 0) {
        unmeasurable = `The worker for ${task.id} reported no tokens, so the run cannot measure what it spends.`;
        throw new Error(unmeasurable);
      }
      spent += used;
      return outcome;
    },
  };
}
