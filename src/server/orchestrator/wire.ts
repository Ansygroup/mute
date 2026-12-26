import type { TaskSpec } from './dispatch.ts';
import type { EvidenceResult } from './accounting.ts';
import type { WorkspaceCommandRecord } from '../../shared/execution.ts';
import { orchestratorEnabled } from './flag.ts';
import { countingSlots, tokenCeiling, withTokenCeiling } from './limits.ts';
import { laneSlots } from './slots.ts';
import type { Lanes } from '../lanes.ts';
import { orchestrate, type OrchestratedRun } from './run.ts';

/**
 * What one worker's turn reported back.
 *
 * The caller supplies the turn machinery: a worker is a turn, so the orchestrator gets an id from
 * `enqueue` and reads what the turn said from `awaitTurn`, instead of holding a second copy of the
 * runtime here.
 */
/**
 * One thing a turn recorded it did, as the row holds it: the kind, the summary the runtime wrote,
 * the detail behind it and how it ended. Evidence is resolved against these rather than against the
 * worker's own sentence about itself - a resolver that has to parse a summary is the same defect one
 * layer up.
 */
export interface TurnActivity {
  type: string;
  summary: string;
  detail: string | null;
  outcome: string | null;
  /**
   * The command's own record, when the event was a shell call: `{command}` on the row that started
   * it, `{exitCode, output}` on the row that finished it. The exit code is the only structured
   * success a row carries, which is why evidence of done is checked against it and never against
   * the prose in `outcome`.
   */
  command?: WorkspaceCommandRecord;
  /** Ties a command's start row to the completion that recorded its exit code. */
  callId?: string;
  at: string;
}

export interface TurnOutcome {
  /**
   * The status the turn's row ended on. Only `succeeded` is a worker that did its task; the words
   * Of a turn that failed, was stopped or is waiting for the owner are not a result.
   */
  status: string;
  promptTokens: number;
  completionTokens: number;
  /** What the turn answered, which is the worker's report. */
  text: string;
  /** True when the turn reported no usage at all, which is not the same as spending nothing. */
  unmeasured?: boolean;
  /** What the turn recorded it did, read from its own events. Empty when it recorded none. */
  did?: readonly TurnActivity[];
}

export interface WireOptions {
  /** This run's identity, so every worker's turn has a source id of its own. */
  runId: string;
  tasks: readonly TaskSpec[];
  /** The directory this run owns; every worker gets a tree under it. */
  runRoot: string;
  enqueue: (task: TaskSpec, attempt: number, sourceId: string) => Promise<string>;
  awaitTurn: (turnId: string, signal: AbortSignal) => Promise<TurnOutcome>;
  /**
   * The deployment's lanes. A worker's slot is a lane lease, so the lane caps bound how many
   * Workers run at once and a worker waits behind the owner's own turn, not ahead of it.
   */
  lanes: Lanes;
  env?: NodeJS.ProcessEnv;
  /** Workers at once for this run; composes with the lane caps, never raises them. */
  maxWorkers?: number;
  /** The caller's stop signal, propagated into every worker's turn. */
  signal?: AbortSignal;
  /**
   * Called with each worker's outcome before it is reported, for cost settlement. What it returns is
   * carried onto the report, which is how the evidence verdict and the pairs it resolved reach the
   * reader: the gate's knowledge must not stop at a task id in a list.
   */
  onOutcome?: (task: TaskSpec, attempt: number, outcome: TurnOutcome) => EvidenceResult | undefined;
}

/**
 * Runs the tasks as turns, inside the run's bounds.
 *
 * The bounds are checked before a turn is enqueued: a refused worker never writes a row, so a run
 * that has spent its ceiling or filled its slots leaves no empty turn behind. The spend is known
 * only once a worker answers, so a run can start as many workers as it has slots before the first
 * one reports; the ceiling stops the workers that were waiting for a slot.
 */
export async function runOrchestrated(options: WireOptions): Promise<OrchestratedRun> {
  if (!orchestratorEnabled(options.env))
    throw new Error('The orchestrator is off: set MUTE_ORCHESTRATOR=on to run workers.');
  const budgeted = withTokenCeiling(async (task, attempt, signal) => {
    const sourceId = `orchestrator:${options.runId}:${task.id}:${attempt}`;
    const started = Date.now();
    if (options.signal?.aborted) throw new Error('The run was stopped by its caller.');
    const turnId = await options.enqueue(task, attempt, sourceId);
    const combined = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
    const outcome = await options.awaitTurn(turnId, combined);
    const evidence = options.onOutcome?.(task, attempt, outcome);
    return {
      wallMs: Date.now() - started,
      status: outcome.status,
      promptTokens: outcome.promptTokens,
      completionTokens: outcome.completionTokens,
      summary: outcome.text,
      ...(evidence ? { evidence } : {}),
    };
  }, tokenCeiling(options.env));
  return orchestrate({
    tasks: options.tasks,
    runRoot: options.runRoot,
    slots: cappedSlots(
      laneSlots({ lanes: options.lanes, holder: `orchestrator:${options.runId}` }),
      options.maxWorkers,
    ),
    run: budgeted.run,
    env: options.env,
  });
}

/** Both gates must admit a worker: the run's own ceiling and the deployment's lanes. */
function cappedSlots(
  lanes: ReturnType<typeof laneSlots>,
  maxWorkers: number | undefined,
): ReturnType<typeof laneSlots> {
  if (maxWorkers === undefined) return lanes;
  const cap = countingSlots(maxWorkers);
  return {
    acquire: async () => {
      const releaseCap = await cap.acquire();
      try {
        const releaseLane = await lanes.acquire();
        return () => {
          releaseLane();
          releaseCap();
        };
      } catch (error) {
        releaseCap();
        throw error;
      }
    },
  };
}
