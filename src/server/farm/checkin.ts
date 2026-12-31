import type { FarmStore } from './store.ts';

/**
 * The ceiling, where the spend actually happens.
 *
 * A scheduler that stops starting workers still lets the workers it started run to the end of their
 * turns, so a run whose scheduler has died could spend without limit. This is read by the turn
 * itself: the run's whole budget against everything the run has spent so far, which the runtime
 * already knows how to stop on mid-turn. The ceiling therefore holds even when nothing is watching.
 */
export async function farmCheckIn(
  store: Pick<FarmStore, 'read' | 'spend'>,
  runId: string,
): Promise<{ budgetUsd: number; spentUsd: number; unpriced: number } | undefined> {
  const run = await store.read(runId);
  if (!run) return undefined;
  const spend = await store.spend(runId);
  return { budgetUsd: run.budgetUsd, spentUsd: spend.spentUsd, unpriced: spend.unpricedCalls };
}
