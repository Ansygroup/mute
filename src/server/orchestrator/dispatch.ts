import { runTotals, type RunTotals, type WorkerReport } from './accounting.ts';
import { createWorkerPool } from './pool.ts';

export interface TaskSpec {
  id: string;
  title: string;
  approach: string;
}

export interface WorkerOutcome {
  wallMs: number;
  promptTokens: number;
  completionTokens: number;
  summary: string;
}

export type RunWorker = (
  task: TaskSpec,
  attempt: number,
  signal: AbortSignal,
) => Promise<WorkerOutcome>;

export interface DispatchOptions {
  maxLive: number;
  run: RunWorker;
  maxAttempts?: number;
  timeoutMs?: number;
  onReport?: (report: WorkerReport) => void;
}

export interface DispatchResult {
  reports: WorkerReport[];
  totals: RunTotals;
}

const defaultTimeoutMs = 10 * 60 * 1000;

function withTimeout<T>(work: Promise<T>, timeoutMs: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`The worker passed ${Math.round(timeoutMs / 1000)}s and was stopped.`));
    }, timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('The worker was stopped.'));
    });
  });
}

/**
 * One dispatcher, one task per worker. A worker that fails is tried once more
 * with a different approach; if that fails too it is dropped with a reason and
 * the rest of the run continues.
 */
export async function dispatch(
  tasks: readonly TaskSpec[],
  options: DispatchOptions,
): Promise<DispatchResult> {
  const pool = createWorkerPool(options.maxLive);
  const maxAttempts = options.maxAttempts ?? 2;
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;

  const reports = await Promise.all(
    tasks.map((task, index) =>
      pool.run(async (): Promise<{ index: number; report: WorkerReport }> => {
        let lastReason = 'The worker did not report.';
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          const controller = new AbortController();
          const started = Date.now();
          const current: TaskSpec =
            attempt === 1
              ? task
              : { ...task, approach: `${task.approach} Try a different approach: ${lastReason}` };
          try {
            const outcome = await withTimeout(
              options.run(current, attempt, controller.signal),
              timeoutMs,
              controller.signal,
            );
            return {
              index,
              report: {
                workerId: `${task.id}-${attempt}`,
                taskId: task.id,
                attempts: attempt,
                status: 'done',
                wallMs: outcome.wallMs,
                promptTokens: outcome.promptTokens,
                completionTokens: outcome.completionTokens,
                summary: outcome.summary,
              },
            };
          } catch (error) {
            lastReason = error instanceof Error ? error.message : String(error);
            if (attempt === maxAttempts) {
              return {
                index,
                report: {
                  workerId: `${task.id}-${attempt}`,
                  taskId: task.id,
                  attempts: attempt,
                  status: 'dropped',
                  wallMs: Date.now() - started,
                  promptTokens: 0,
                  completionTokens: 0,
                  summary: `The worker stopped after ${attempt} attempts.`,
                  reason: lastReason,
                },
              };
            }
          }
        }
        /* c8 ignore next */
        throw new Error('The dispatcher left a task without a report.');
      }),
    ),
  );

  const ordered = reports.sort((a, b) => a.index - b.index).map((entry) => entry.report);
  for (const report of ordered) options.onReport?.(report);
  return { reports: ordered, totals: runTotals(ordered) };
}
