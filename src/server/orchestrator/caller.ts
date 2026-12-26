import type { TaskSpec } from './dispatch.ts';
import {
  CostGate,
  evidenceGate,
  type CostCeilings,
  type CostEstimate,
  type Reservation,
} from './cost-gate.ts';
import { parallelWorkers } from './limits.ts';
import { runOrchestrated, type TurnOutcome, type WireOptions } from './wire.ts';
import type { OrchestratedRun } from './run.ts';

/**
 * The one caller of the orchestrator.
 *
 * `runOrchestrated` had no production caller: the dispatcher, bounds and wire existed and
 * nothing started them. This is the single entry point a route or a turn calls. It puts
 * the cost gate in front (reserve dollars, calls and tokens per worker before its turn
 * is enqueued, settle against reported usage), lists workers that reported done
 * without evidence in `unverified` (their dispatcher report still says done, so
 * consumers must check that list), and propagates the caller's stop signal into
 * every worker. The worker ceiling is a parameter with an honest default, not a
 * constant buried in the dispatcher.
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
  /**
   * Task ids whose worker reported done without evidence. Their dispatcher report
   * still carries status `done`; this list is the evidence verdict, and a consumer
   * that ignores it has not checked evidence.
   */
  unverified: string[];
}

export async function runGatedOrchestration(options: GatedRunOptions): Promise<GatedRun> {
  // A negative or non-finite price would settle as unmeasurable dollars and stop
  // the gate with the wrong reason; refuse it before any worker starts.
  if (
    options.dollarsPerToken !== undefined &&
    (!Number.isFinite(options.dollarsPerToken) || options.dollarsPerToken < 0)
  )
    throw new Error(
      `dollarsPerToken is ${options.dollarsPerToken}, not a finite number of zero or more, so the run was not started.`,
    );
  const gate = new CostGate(options.ceilings);
  const unverified: string[] = [];
  // Reservations by the turn they were enqueued as, so a turn whose wait throws
  // (timeout, stop, a failed read) can give its reservation back. Without this the
  // reservation leaked: settle only happens in `onOutcome`, which a thrown wait
  // never reaches, and the dispatcher's retry was refused at the ceiling even
  // though the failed attempt settled nothing. A list per turn id, because a
  // faulty enqueue returning the same id twice must not orphan the first hold.
  const heldByTurn = new Map<string, Reservation[]>();
  const forgetTurn = (turnId: string): Reservation | undefined => {
    const held = heldByTurn.get(turnId);
    const reservation = held?.shift();
    if (held && held.length === 0) heldByTurn.delete(turnId);
    return reservation;
  };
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
        const reservation = gate.reserve(`${task.id}:${attempt}`, options.estimatePerWorker);
        try {
          const turnId = await options.enqueue(task, attempt, sourceId);
          const held = heldByTurn.get(turnId) ?? [];
          held.push(reservation);
          heldByTurn.set(turnId, held);
          return turnId;
        } catch (error) {
          gate.release(reservation);
          throw error;
        }
      },
      awaitTurn: async (turnId, signal) => {
        try {
          const outcome = await options.awaitTurn(turnId, signal);
          // Settled by `onOutcome` under its task:attempt id; the turn binding
          // has done its job once the wait answered.
          forgetTurn(turnId);
          return outcome;
        } catch (error) {
          // No outcome will reach `onOutcome`, so nothing settles this attempt:
          // release its reservation or the retry is refused for a hold nobody
          // spent against. When the caller stopped the run the gate is already
          // stopped, so releasing cannot reopen it.
          const reservation = forgetTurn(turnId);
          if (reservation) gate.release(reservation);
          throw error;
        }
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
          /*
           * The worker's own words are the candidate list, never the verdict: each reference is
           * resolved against what the turn recorded it did, so a worker that writes the word
           * Evidence and nothing else is unverified rather than done.
           */
          const verdict = evidenceGate({
            summary: outcome.text,
            evidence: options.evidenceOf?.(task, outcome) ?? [],
            did: outcome.did ?? [],
          });
          if (verdict.status !== 'done') unverified.push(task.id);
          // Returned, not dropped: the verdict and the events it resolved against are what the
          // report file prints under the summary, so the reader sees the outcome beside the claim
          // and a refusal keeps the reason it was given.
          return verdict;
        }
        return undefined;
      },
    });
    return { ...result, spent: gate.spent(), unverified };
  } finally {
    options.signal?.removeEventListener('abort', onStop);
  }
}
