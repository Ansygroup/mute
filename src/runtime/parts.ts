import { randomUUID } from 'node:crypto';
import {
  mergePrompt,
  partPrompt,
  planWaves,
  type PartRecord,
  type PartSpec,
  type PartsPlan,
} from '../shared/parts-plan.ts';

/**
 * Runs one task's parts at the same time, then one merge agent over all of them.
 *
 * What this module is responsible for, and what it is not: it does not call a model and does not
 * know what a part is about. It decides the order (from the plan's dependencies), starts the parts
 * that can start together, carries each part's result into the context the next parts and the merge
 * agent read, and reports how long the whole thing took against what the same parts cost one at a
 * time. `runPart` and `runMerge` are the caller's, so a test drives this with fake parts and the
 * runtime drives it with real subagents.
 */

/** What one part's agent ended with. */
export interface PartOutcome {
  status: 'done' | 'needs-you' | 'failed';
  /** What it found, in its own words. */
  text: string;
  /** Why it stopped, when it did not finish. */
  reason?: string;
  /** The agent that ran it: its own session and its own browser, so its work can be watched. */
  agent?: string;
}

/**
 * Runs one part. `agent` is the identity this part runs under: its own session and its own
 * browser, chosen by the runner so a part has an identity from the moment it starts rather than
 * only once it answers. That is what lets a screen show which agent is on which part.
 */
export type RunPart = (
  part: PartSpec,
  prompt: string,
  signal: AbortSignal,
  agent: string,
) => Promise<PartOutcome>;

export interface PartsRunOptions {
  plan: PartsPlan;
  runPart: RunPart;
  /** The one agent that merges every part into the single answer the owner reads. */
  runMerge: (prompt: string, signal: AbortSignal, agent: string) => Promise<PartOutcome>;
  /** Called as each part changes state, so a screen can show who is working and who is done. */
  onStatus?: (record: PartRecord) => void;
  signal?: AbortSignal;
  /** Injected so a test measures its own clock rather than the wall clock. */
  now?: () => number;
  /** Injected so a test names the agents instead of taking random ids. */
  newAgentId?: () => string;
}

export interface PartsRun {
  /** Every part, in the order the plan lists them, with what it ended on. */
  records: PartRecord[];
  /** The merge agent's answer: the one result the owner reads. */
  merged: PartOutcome;
  /** How long the run took, measured at this module's edges. */
  wallMs: number;
  /** What the same parts cost one at a time: the sum of the parts plus the merge. */
  serialMs: number;
  /** The most parts that were running at the same moment. */
  parallel: number;
  /**
   * What coordinating the parts cost: the run's wall time beyond its slowest part, which is the
   * merge agent plus the handoffs. A run whose parts take 3 s each finishes in about 3 s plus this.
   */
  coordinationMs: number;
}

export async function runParts(options: PartsRunOptions): Promise<PartsRun> {
  const now = options.now ?? (() => Date.now());
  const newAgentId = options.newAgentId ?? (() => randomUUID());
  const waves = planWaves(options.plan);
  const records = new Map<string, PartRecord>(
    options.plan.parts.map((part) => [
      part.id,
      { id: part.id, title: part.title, agent: null, status: 'queued', text: '', wallMs: 0 },
    ]),
  );
  const ordered = () => options.plan.parts.map((part) => records.get(part.id)!);
  const publish = (record: PartRecord) => {
    records.set(record.id, record);
    options.onStatus?.(record);
  };

  const began = now();
  let running = 0;
  let parallel = 0;
  let partWallMs = 0;

  for (const wave of waves) {
    if (options.signal?.aborted) throw new Error('The parts run was stopped before it finished.');
    await Promise.all(
      wave.map(async (part) => {
        const started = now();
        const agent = newAgentId();
        running += 1;
        parallel = Math.max(parallel, running);
        publish({ ...records.get(part.id)!, status: 'running', agent });
        let outcome: PartOutcome;
        try {
          outcome = await options.runPart(
            part,
            partPrompt(options.plan, part, ordered()),
            options.signal ?? new AbortController().signal,
            agent,
          );
        } catch (error) {
          /*
           * One part failing is that part's outcome, not the run's: the other parts keep going and
           * the merge agent reads the reason, so the owner gets one answer that names the gap
           * instead of a run that stops at the first failure.
           */
          outcome = {
            status: 'failed',
            text: '',
            reason: error instanceof Error ? error.message : String(error),
          };
        }
        const wallMs = now() - started;
        partWallMs += wallMs;
        running -= 1;
        publish({
          id: part.id,
          title: part.title,
          agent: outcome.agent ?? agent,
          status: outcome.status,
          text: outcome.text,
          ...(outcome.reason ? { reason: outcome.reason } : {}),
          wallMs,
        });
      }),
    );
  }

  if (options.signal?.aborted) throw new Error('The parts run was stopped before it merged.');
  const mergeStarted = now();
  const mergeAgent = newAgentId();
  let merged: PartOutcome;
  try {
    merged = await options.runMerge(
      mergePrompt(options.plan, ordered()),
      options.signal ?? new AbortController().signal,
      mergeAgent,
    );
  } catch (error) {
    merged = {
      status: 'failed',
      text: '',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  const mergeWallMs = now() - mergeStarted;

  const slowest = Math.max(0, ...ordered().map((record) => record.wallMs));
  return {
    records: ordered(),
    merged,
    wallMs: now() - began,
    serialMs: partWallMs + mergeWallMs,
    parallel,
    // Measured, not modelled: what the run cost beyond its slowest part is the merge and the waits
    // between waves, and that is the number a second split has to beat.
    coordinationMs: Math.max(0, now() - began - slowest),
  };
}
