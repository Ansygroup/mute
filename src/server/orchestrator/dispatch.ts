import { runTotals, type EvidenceResult, type RunTotals, type WorkerReport } from './accounting.ts';

export interface TaskSpec {
  id: string;
  title: string;
  approach: string;
}

export interface WorkerOutcome {
  wallMs: number;
  /** The status the worker's turn ended on, so the report says how it ended. */
  status: string;
  promptTokens: number;
  completionTokens: number;
  summary: string;
  /** The evidence verdict the caller computed, if any, so it survives as far as the report. */
  evidence?: EvidenceResult;
}

export type RunWorker = (
  task: TaskSpec,
  attempt: number,
  signal: AbortSignal,
) => Promise<WorkerOutcome>;

/**
 * One place a worker may run. The dispatcher only takes a slot and gives it back.
 *
 * A deployment that has lane leases (`src/server/lanes.ts`) passes them and they are the gate;
 * `countingSlots` in `limits.ts` is the default a run uses when nothing is deployed, which is what
 * `wire.ts` supplies. Neither of them starts a model call.
 */
export interface SlotGate {
  acquire(): Promise<() => void>;
}

export interface DispatchOptions {
  slots: SlotGate;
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

function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  controller: AbortController,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      // Stop the worker, not only the wait: a rejected promise left the worker running, spending
      // Tokens and writing files after the run had reported it stopped.
      controller.abort();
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
    controller.signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('The worker was stopped.'));
    });
  });
}

/**
 * One dispatcher, one task per worker, every worker inside a slot the deployment
 * already caps. A worker that fails is tried once more with a different approach;
 * if that fails too it is dropped with a reason and the rest of the run continues.
 */
export async function dispatch(
  tasks: readonly TaskSpec[],
  options: DispatchOptions,
): Promise<DispatchResult> {
  const maxAttempts = options.maxAttempts ?? 2;
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;

  const reports = await Promise.all(
    tasks.map((task, index) =>
      (async (): Promise<{ index: number; report: WorkerReport }> => {
        const release = await options.slots.acquire();
        try {
          let lastReason = 'The worker did not report.';
          const began = Date.now();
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
                controller,
              );
              // A turn that ended any other way than `succeeded` is a worker that did not do its
              // Task, whatever text it left behind: the run reports it as failed with that status.
              if (outcome.status !== 'succeeded') {
                const ended =
                  outcome.status === 'waiting' ? 'waiting for the owner' : outcome.status;
                return {
                  index,
                  report: {
                    workerId: `${task.id}-${attempt}`,
                    taskId: task.id,
                    attempts: attempt,
                    status: 'failed',
                    wallMs: outcome.wallMs,
                    promptTokens: outcome.promptTokens,
                    completionTokens: outcome.completionTokens,
                    summary: outcome.summary,
                    reason: `The worker's turn ended ${ended}.`,
                  },
                };
              }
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
                  ...(outcome.evidence ? { evidence: outcome.evidence } : {}),
                },
              };
            } catch (error) {
              // An attempt that failed is stopped before the next one starts, so the same task is
              // Never run twice at once: the first worker was still writing while the retry ran.
              controller.abort();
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
          return {
            index,
            report: {
              workerId: `${task.id}-${maxAttempts}`,
              taskId: task.id,
              attempts: maxAttempts,
              status: 'dropped',
              wallMs: Date.now() - began,
              promptTokens: 0,
              completionTokens: 0,
              summary: 'The dispatcher produced no report for this task.',
              reason: lastReason,
            },
          };
        } finally {
          release();
        }
      })(),
    ),
  );

  const ordered = reports.sort((a, b) => a.index - b.index).map((entry) => entry.report);
  for (const report of ordered) options.onReport?.(report);
  return { reports: ordered, totals: runTotals(ordered) };
}
