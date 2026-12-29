export type WorkerStatus = 'done' | 'failed' | 'dropped';

/**
 * One reference and the recorded event it resolved against: what the evidence gate checked, in the
 * line a reader sees. `detail` is the recorded fact - the command, the file - never the worker's own
 * sentence about itself, and `outcome` is how that event ended.
 */
export interface ResolvedEvidence {
  reference: string;
  detail: string;
  outcome: string;
  /** False when the record shows the reference ran and did not succeed: a failure cited as done. */
  succeeded: boolean;
}

/**
 * The evidence gate's verdict on one worker, carried as far as the report file so a reader cannot see
 * a claim without the outcome it resolved against, and so a refusal keeps the reason it was given
 * instead of being reduced to a task id in a list.
 */
export interface EvidenceResult {
  status: 'done' | 'unverified';
  reason?: string;
  /** What each reference resolved against. Empty when nothing resolved. */
  resolved?: readonly ResolvedEvidence[];
}

export interface WorkerReport {
  workerId: string;
  taskId: string;
  attempts: number;
  status: WorkerStatus;
  wallMs: number;
  promptTokens: number;
  completionTokens: number;
  summary: string;
  reason?: string;
  /** The evidence verdict, when the caller computed one. Printed under the summary in `result.md`. */
  evidence?: EvidenceResult;
}

export interface RunTotals {
  workers: number;
  done: number;
  failed: number;
  dropped: number;
  wallMs: number;
  longestWorkerMs: number;
  promptTokens: number;
  completionTokens: number;
  tokens: number;
}

/** The run's cost is the sum of what each worker reported, never an estimate. */
export function runTotals(reports: readonly WorkerReport[]): RunTotals {
  let wallMs = 0;
  let longestWorkerMs = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let done = 0;
  let failed = 0;
  let dropped = 0;
  for (const report of reports) {
    wallMs += report.wallMs;
    longestWorkerMs = Math.max(longestWorkerMs, report.wallMs);
    promptTokens += report.promptTokens;
    completionTokens += report.completionTokens;
    if (report.status === 'done') done++;
    if (report.status === 'failed') failed++;
    if (report.status === 'dropped') dropped++;
  }
  return {
    workers: reports.length,
    done,
    failed,
    dropped,
    wallMs,
    longestWorkerMs,
    promptTokens,
    completionTokens,
    tokens: promptTokens + completionTokens,
  };
}
