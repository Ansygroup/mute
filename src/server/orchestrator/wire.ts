import type { TaskSpec } from './dispatch.ts';
import { orchestratorEnabled } from './flag.ts';
import { tokenCeiling, withTokenCeiling } from './limits.ts';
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
    const turnId = await options.enqueue(task, attempt, sourceId);
    const outcome = await options.awaitTurn(turnId, signal);
    return {
      wallMs: Date.now() - started,
      status: outcome.status,
      promptTokens: outcome.promptTokens,
      completionTokens: outcome.completionTokens,
      summary: outcome.text,
    };
  }, tokenCeiling(options.env));
  return orchestrate({
    tasks: options.tasks,
    runRoot: options.runRoot,
    slots: laneSlots({ lanes: options.lanes, holder: `orchestrator:${options.runId}` }),
    run: budgeted.run,
    env: options.env,
  });
}
