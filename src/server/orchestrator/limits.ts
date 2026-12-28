import { agentLimits } from '../../shared/agent-limits.ts';
import type { RunWorker, SlotGate } from './dispatch.ts';

/**
 * The bounds a multi-worker run stays inside.
 *
 * Three workers at a time is the cap because this deployment runs on one core: a fourth does not
 * finish sooner, it only makes the other three slower. The token ceiling exists because a run
 * that spends without one can eat a day's model quota in a minute and leave the rest of the day
 * without a model, so a worker is not started once the run has spent its ceiling.
 */
export const maxParallelWorkers = agentLimits.parallelParts;

/**
 * Workers at once, from `MUTE_ORCHESTRATOR_WORKERS`, clamped to 1..8.
 *
 * Three is the honest default for the single-core deployment this ships on; a bigger
 * machine may raise it, and the clamp keeps a typo from starting a hundred workers.
 * The lane caps still apply underneath: this ceiling can only lower concurrency.
 */
export function parallelWorkers(env: NodeJS.ProcessEnv = process.env): number {
  const given = Number(env.MUTE_ORCHESTRATOR_WORKERS);
  if (!Number.isFinite(given) || given <= 0) return maxParallelWorkers;
  return Math.min(8, Math.max(1, Math.floor(given)));
}

/**
 * What a run may spend when the deployment does not say.
 *
 * This is 60% of the free Groq allowance, not a measurement of a run:
 * `src/server/free-tier/providers.ts:124-126` records 200,000 tokens per day for that key, read on
 * 2026-12-07, and the remaining 40% is left to the owner's own work. The ceiling is per run; the
 * daily quota is per key per day, and what stops a day is the router comparing `tokenDayCount`
 * against the day's allowance (`src/server/free-tier/router.ts:199`), not this number.
 */
export const defaultTokenCeiling = agentLimits.runTokens;

/** The run's token ceiling, from `MUTE_ORCHESTRATOR_TOKENS`, or the default. */
export function tokenCeiling(env: NodeJS.ProcessEnv = process.env): number {
  const given = Number(env.MUTE_ORCHESTRATOR_TOKENS);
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
      // A waiting caller is handed the slot its releaser gave up.
      // The count therefore never dips between a release and the next caller's increment.
      // While it dipped, a third caller could take the free slot too, one over the cap.
      if (inUse >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
      else inUse += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const next = waiting.shift();
        if (next) next();
        else inUse -= 1;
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
