import type { Pool } from 'pg';
import type { EnqueueTurnOptions } from '../thread.ts';
import type { WorkspaceCommandRecord } from '../../shared/execution.ts';
import type { TaskSpec } from './dispatch.ts';
import type { TurnActivity, TurnOutcome } from './wire.ts';

/**
 * What one worker is asked, and how its turn is read back.
 *
 * A worker is an ordinary turn, so nothing here runs a model itself: the turn is enqueued through
 * the same path a scheduled turn uses, and this module only watches the row it creates.
 */
export function workerPrompt(task: TaskSpec, attempt: number): string {
  const retry =
    attempt > 1
      ? `\n\nThis is attempt ${attempt}: the previous attempt did not finish, so try a different approach.`
      : '';
  return `${task.title}\n\n${task.approach}${retry}\n\nWrite what you found, and say plainly what you could not check.`;
}

/** Enqueues a turn and returns its id, as `enqueueTurn` does. */
export type EnqueueWorker = (prompt: string, options: EnqueueTurnOptions) => Promise<string>;

/**
 * The options a worker's turn is created with: an ordinary task turn, named after its worker and
 * running in a session of its own.
 *
 * The session is not optional. A turn without one belongs to the thread's own lane, so the workers
 * of a run would queue behind the owner's chat one at a time instead of running beside each other,
 * and their messages would land in the chat they were not written for.
 */
export function workerTurnOptions(sourceId: string, sessionId: string): EnqueueTurnOptions {
  return { source: 'task', sourceId, sessionId, channel: 'task', background: true };
}

/**
 * Enqueues one worker's turn.
 *
 * The source id is the run, task and attempt, so a worker that is enqueued twice for the same
 * attempt lands on the same row instead of running twice. The session is the worker's own: one per
 * task, so a retry continues in the session its first attempt wrote to rather than starting blank.
 */
export async function enqueueWorkerTurn(
  prompt: string,
  sourceId: string,
  sessionId: string,
  enqueue: EnqueueWorker,
): Promise<string> {
  if (!sourceId.trim()) throw new Error('A worker turn needs a source id of its own.');
  if (!sessionId.trim()) throw new Error('A worker turn needs a session of its own.');
  return enqueue(prompt, workerTurnOptions(sourceId, sessionId));
}

/** The statuses after which a turn will not change again. */
export const finishedStatuses = ['succeeded', 'failed', 'cancelled', 'waiting'] as const;

export interface AwaitOptions {
  /** How often the row is read. */
  intervalMs?: number;
  /** How long to watch before giving up, so a stuck turn cannot hold a slot forever. */
  timeoutMs?: number;
}

/**
 * Watches a turn until it stops changing, then reports how it ended, what it said and its spend.
 *
 * The status comes from the same row as the text, because a turn that ended `failed`, `cancelled`
 * or `waiting` still has a last assistant message: the worker's report is the status, not a guess
 * made from the words it left behind.
 *
 * The tokens come from the two columns the turn writes when it finishes; when the provider
 * reported none they stay null, and this reports that plainly rather than as zero, so a run can
 * refuse to price a turn it cannot measure.
 */
export async function awaitWorkerTurn(
  pool: Pool,
  turnId: string,
  signal: AbortSignal,
  options: AwaitOptions = {},
): Promise<TurnOutcome> {
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + (options.timeoutMs ?? 10 * 60 * 1000);
  for (;;) {
    const row = (
      await pool.query<{
        status: string;
        prompt_tokens: number | null;
        completion_tokens: number | null;
        text: string | null;
      }>(
        `SELECT t.status, t.prompt_tokens, t.completion_tokens,
                (SELECT m.text FROM messages m WHERE m.turn_id = t.id AND m.role = 'assistant'
                  ORDER BY m.created_at DESC LIMIT 1) AS text
           FROM turns t WHERE t.id = $1`,
        [turnId],
      )
    ).rows[0];
    if (!row) throw new Error(`No turn ${turnId} to read.`);
    if ((finishedStatuses as readonly string[]).includes(row.status)) {
      const measured = row.prompt_tokens !== null || row.completion_tokens !== null;
      return {
        status: row.status,
        text: row.text ?? '',
        promptTokens: row.prompt_tokens ?? 0,
        completionTokens: row.completion_tokens ?? 0,
        ...(measured ? {} : { unmeasured: true }),
        did: await recordedActivity(pool, turnId),
      };
    }
    if (signal.aborted) throw new Error(`The turn ${turnId} was stopped while it was running.`);
    if (Date.now() > deadline) throw new Error(`The turn ${turnId} did not finish in time.`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * What the turn recorded it did, as its own events hold it. This is the record a claim is checked
 * against: the file a tool call wrote, the command it ran, the step it reached. A turn that recorded
 * nothing returns an empty list rather than nothing at all, so a consumer can tell "it did nothing"
 * from "nobody asked".
 *
 * `command` and `call_id` come along because a claim about a test run is checked against the exit
 * code, and the row that carries the command line is not the row that carries the exit code: the
 * call id is what ties the start to the completion.
 */
async function recordedActivity(pool: Pool, turnId: string): Promise<TurnActivity[]> {
  const { rows } = await pool.query<{
    type: string;
    summary: string;
    detail: string | null;
    outcome: string | null;
    command: WorkspaceCommandRecord | null;
    call_id: string | null;
    created_at: Date | null;
  }>(
    `SELECT type,summary,detail,outcome,command,call_id,created_at FROM turn_events
     WHERE turn_id=$1 ORDER BY created_at,id`,
    [turnId],
  );
  return rows.map((row) => ({
    type: row.type,
    summary: row.summary,
    detail: row.detail,
    outcome: row.outcome,
    ...(row.command ? { command: row.command } : {}),
    ...(row.call_id ? { callId: row.call_id } : {}),
    at: row.created_at ? new Date(row.created_at).toISOString() : '',
  }));
}
