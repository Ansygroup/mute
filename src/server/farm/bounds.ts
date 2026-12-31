/*
 * What a farm run may spend, how long it may take, and when it must refuse to fan out.
 *
 * The farm's win is overlap, not compute: most of a task's wall time is a worker waiting on the
 * model, and waiting overlaps. What does not overlap is tokens. So every bound here is about
 * spend, and the one thing the farm refuses is work that would not be faster split.
 */

/** The ceiling a run was started with. A run that names none is not started. */
export interface RunBounds {
  /** Dollars this run may spend in total, read from the model_usage ledger. */
  budgetUsd: number;
  /** How many workers may be in flight at once. */
  workers: number;
  /** When the run stops taking new work, in epoch milliseconds. */
  deadlineAt: number;
}

export interface RunProgress {
  /** Dollars the run has spent so far, from model_usage. */
  spentUsd: number;
  /**
   * Model calls the run has made that recorded no price at all. Such a call adds nothing to
   * `spentUsd`, so while this is above zero the money is a floor: the run cannot be measured
   * against its ceiling and must stop rather than spend past a number nobody can see.
   */
  unpricedCalls: number;
  /** Workers started so far, including the ones that have finished. */
  started: number;
  /** How many items the run was asked to do. */
  items: number;
  now: number;
}

/** Why the run may not start another worker, or undefined when it may. */
export type StartRefusal = 'spent' | 'unpriced' | 'deadline' | 'full' | 'stopped' | undefined;

export function startRefusal(
  bounds: RunBounds,
  progress: RunProgress,
  state: 'running' | 'stopping' | 'stopped' | 'done' = 'running',
): StartRefusal {
  if (state !== 'running') return 'stopped';
  // Unknown is not zero: a run with an unpriced call cannot say what it has spent, so it stops
  // here rather than counting that call as free and passing its ceiling in silence.
  if (progress.unpricedCalls > 0) return 'unpriced';
  if (progress.spentUsd >= bounds.budgetUsd) return 'spent';
  if (progress.now >= bounds.deadlineAt) return 'deadline';
  // Every item has a worker. The cap on workers running at once is a different question, and the
  // claim answers it: a full lane means wait for a slot, not stop the run.
  if (progress.started >= progress.items) return 'full';
  return undefined;
}

/** The line the owner reads when a run stopped taking work. */
export function refusalLine(
  refusal: Exclude<StartRefusal, undefined>,
  bounds: RunBounds,
  unpricedCalls = 0,
): string {
  if (refusal === 'unpriced')
    return `The run has ${unpricedCalls} ${unpricedCalls === 1 ? 'call' : 'calls'} with no recorded price, so its spend cannot be measured against the ${dollars(bounds.budgetUsd)} ceiling.`;
  if (refusal === 'spent') return `The run reached its ${dollars(bounds.budgetUsd)} ceiling.`;
  if (refusal === 'deadline')
    return `The run reached its ${minutes(bounds.deadlineAt)} time limit.`;
  if (refusal === 'full') return 'Every item of the run has a worker.';
  return 'The run was stopped.';
}

/**
 * What the next worker costs, in the words the design has to answer.
 *
 * Up to the model lane's cap a worker adds its own spend and no wall time, because its waiting
 * happens beside everyone else's. Past the cap it still adds its own spend, and it also adds its
 * wall time to every worker queued behind it, which is why the cap is a cap and not a preference.
 */
export function marginalWorker(input: {
  laneCap: number;
  workers: number;
  medianTaskUsd: number;
  medianTaskMs: number;
}): string {
  const free = input.workers < input.laneCap;
  return free
    ? `Worker ${input.workers + 1} adds about ${dollars(input.medianTaskUsd)} and no wall time: it waits beside the others.`
    : `Worker ${input.workers + 1} adds about ${dollars(input.medianTaskUsd)} and pushes a full ${Math.round(input.medianTaskMs / 1000)}s onto every worker behind it, because the lane is full.`;
}

export interface FarmItem {
  id: string;
  title: string;
  /** Ids of items that must finish first. A farm does not order work. */
  dependsOn?: readonly string[];
}

export interface FanOutInput {
  items: readonly FarmItem[];
  bounds: RunBounds;
  /** What one task of this kind has cost lately, so a split that cannot finish is caught first. */
  medianTaskUsd: number;
}

/**
 * Whether the farm should refuse to fan out, and why.
 *
 * A farm given work that does not split is slower than one agent: the coordination is real and the
 * overlap is not. This is a rule rather than an operator's judgement so that the same request gets
 * the same answer every time, and so the reason is in the owner's report when it refuses.
 */
export function fanOutRefusal(input: FanOutInput): string | undefined {
  if (input.items.length < 2)
    return 'One item is one task. The farm only adds coordination to that, so it runs it as a task instead.';
  const chain = input.items.filter((item) => (item.dependsOn ?? []).length > 0);
  if (chain.length)
    return `${chain.length} of these items wait on another item, so they are a chain rather than a split. The farm would run them in the wrong order.`;
  if (input.medianTaskUsd > 0 && input.bounds.budgetUsd / input.items.length < input.medianTaskUsd)
    return `At ${dollars(input.bounds.budgetUsd)} for ${input.items.length} items the ceiling would cut workers off before they finish, which is worse than not starting them. Raise the ceiling or send fewer items.`;
  return undefined;
}

export function dollars(value: number): string {
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.01) return `${(value * 100).toFixed(1)} cents`;
  return `$${value.toFixed(4)}`;
}

function minutes(deadlineAt: number): string {
  const left = Math.max(0, deadlineAt - Date.now());
  const total = Math.round(left / 60_000);
  return `${total} minute${total === 1 ? '' : 's'}`;
}
