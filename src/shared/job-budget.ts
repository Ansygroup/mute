/**
 * How many model calls a saved job has left, and which limit stopped it.
 *
 * A turn's cap is per turn, so a long job that spans several turns has no ceiling of its own:
 * every turn starts again with a full allowance and the job can run for ever. This is the number
 * that belongs to the job: what its own budget has left, and what the day's shared pool has left
 * for jobs after the owner's turns are set aside.
 *
 * Pure on purpose. The counting and the reservation live in `src/server/job-calls.ts`, which asks
 * this for the number and never decides one itself.
 */

/** Which limit ran out: the job's own budget, the day's pool for jobs, or neither. */
export type JobStop = 'none' | 'job' | 'pool';

export interface JobCap {
  /** Calls this job may still make. Zero means the next call is refused. */
  readonly cap: number;
  readonly stop: JobStop;
}

export function jobCap(input: {
  /** The job's own allowance, from `tasks.call_budget`. */
  budget: number;
  /** Calls this job has already made, counted from `job_calls`. */
  spent: number;
  /** Calls left in the day's pool for jobs, after the owner's reserved floor. */
  poolRemaining: number;
}): JobCap {
  const own = Math.max(0, Math.floor(input.budget) - Math.floor(input.spent));
  const pool = Math.max(0, Math.floor(input.poolRemaining));
  const cap = Math.min(own, pool);
  return { cap, stop: cap > 0 ? 'none' : own === 0 ? 'job' : 'pool' };
}
