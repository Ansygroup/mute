import type { TaskSpec } from './dispatch.ts';
import { CostGate, evidenceGate, type CostCeilings, type CostEstimate } from './cost-gate.ts';
import { parallelWorkers } from './limits.ts';
import { runOrchestrated, type TurnOutcome, type WireOptions } from './wire.ts';
import type { OrchestratedRun } from './run.ts';

/**
 * The one caller of the orchestrator.
 *
 * `runOrchestrated` had no production caller: the dispatcher, bounds and wire existed and
 * nothing started them. This is the single entry point a route or a turn calls. It puts
 * the cost gate in front (reserve dollars, calls and tokens per worker before its turn
 * is enqueued, settle against reported usage), requires evidence before a worker counts
 * as done, and propagates the caller's stop signal into every worker. The worker ceiling
 * is a parameter with an honest default, not a constant buried in the dispatcher.
 */

export interface GatedRunOptions extends Omit<WireOptions, 'enqueue' | 'awaitTurn'> {
  enqueue: WireOptions['enqueue'];
  awaitTurn: WireOptions['awaitTurn'];
  ceilings: CostCeilings;
  /** Estimated cost of one worker, reserved before it starts. */
  estimatePerWorker: CostEstimate;
  /** Dollars one token costs on the chosen route; zero on a free route. */
  dollarsPerToken?: number;
  /** Evidence references a finished worker must name, read from its report text. */
  evidenceOf?: (task: TaskSpec, outcome: TurnOutcome) => readonly string[];
  /** Workers at once; defaults to `MUTE_ORCHESTRATOR_WORKERS` or the shared limit. */
  maxWorkers?: number;
  signal?: AbortSignal;
}

export interface GatedRun extends OrchestratedRun {
  spent: CostEstimate;
  /** Task ids reported done without evidence; never counted as done. */
  unverified: string[];
}

export async function runGatedOrchestration(options: GatedRunOptions): Promise<GatedRun> {
  const gate = new CostGate(options.ceilings);
  const unverified: string[] = [];
  const onStop = () => gate.stop('the caller stopped the run');
  if (options.signal?.aborted) onStop();
  options.signal?.addEventListener('abort', onStop, { once: true });
  try {
    const result = await runOrchestrated({
      runId: options.runId,
      tasks: options.tasks,
      runRoot: options.runRoot,
      lanes: options.lanes,
      env: options.env,
      maxWorkers: options.maxWorkers ?? parallelWorkers(options.env),
      signal: options.signal,
      enqueue: async (task, attempt, sourceId) => {
        // Reserve before the turn exists: a refused worker leaves no row behind.
        gate.reserve(`${task.id}:${attempt}`, options.estimatePerWorker);
        try {
          return await options.enqueue(task, attempt, sourceId);
        } catch (error) {
          gate.release({ id: `${task.id}:${attempt}`, estimate: options.estimatePerWorker });
          throw error;
        }
      },
      awaitTurn: async (turnId, signal) => {
        const outcome = await options.awaitTurn(turnId, signal);
        return outcome;
      },
      onOutcome: (task, attempt, outcome) => {
        const tokens = outcome.promptTokens + outcome.completionTokens;
        gate.settle(
          { id: `${task.id}:${attempt}`, estimate: options.estimatePerWorker },
          outcome.unmeasured || tokens <= 0
            ? undefined
            : {
                dollars: tokens * (options.dollarsPerToken ?? 0),
                calls: 1,
                tokens,
              },
        );
        if (outcome.status === 'succeeded') {
          const verdict = evidenceGate({
            summary: outcome.text,
            evidence: options.evidenceOf?.(task, outcome) ?? [],
          });
          if (verdict.status !== 'done') unverified.push(task.id);
        }
      },
    });
    return { ...result, spent: gate.spent(), unverified };
  } finally {
    options.signal?.removeEventListener('abort', onStop);
  }
}
