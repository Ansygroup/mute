export type WorkerStatus = 'done' | 'failed' | 'dropped';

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
