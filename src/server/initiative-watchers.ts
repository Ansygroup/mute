import type { Pool } from 'pg';
import { stalledFor } from './loop-guard.ts';

/*
 * Stage B watchers: what the initiative layer notices with no model, no message and no budget.
 *
 * A watcher reads rows we already wrote and returns findings. It writes nothing but a candidate,
 * and the sweep (B6) is what records them; nothing here decides, prepares or speaks. Design:
 * /workspace/mute/initiative-layer-design.md stage B.
 */

/** One thing a watcher noticed. The key says what it is about, so seeing it again moves last_seen. */
export interface WatcherFinding {
  watcher: string;
  key: string;
  evidence: Record<string, unknown>;
}

/*
 * B2, A1: a turn that ended unfinished and nobody came back to.
 *
 * The turn record is the evidence: thread.ts marks a reply that only promises the work, and one
 * that stops with the work still open, as failed with the phrase that gave it away. Those are the
 * two errors this reads. A later turn in the same thread means the owner or the next message moved
 * on, so the finding is stale by definition and the anti-join drops it: one open matter per thread.
 */
export const unfinishedTurnSql = `
  SELECT u.id AS turn_id, u.thread_id, u.error, u.finished_at
    FROM turns u
   WHERE u.owner_id = $1
     AND u.status = 'failed'
     AND (u.error LIKE 'The turn ended with a promise instead of a result:%'
          OR u.error LIKE 'The turn ended unfinished:%')
     AND NOT EXISTS (
       SELECT 1 FROM turns l
        WHERE l.owner_id = u.owner_id
          AND l.thread_id = u.thread_id
          AND (l.created_at, l.id) > (u.created_at, u.id))
   ORDER BY u.finished_at DESC NULLS LAST
   LIMIT $2`;

export const unfinishedTurnWatcher = 'unfinished-turn';

type Rows = {
  query(text: string, values: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

export async function findUnfinishedTurns(
  pool: Pool | Rows,
  ownerId: string,
  limit = 20,
): Promise<WatcherFinding[]> {
  const { rows } = await pool.query(unfinishedTurnSql, [ownerId, limit]);
  return rows.map((row) => ({
    watcher: unfinishedTurnWatcher,
    key: `thread:${String(row.thread_id)}`,
    evidence: {
      turnId: String(row.turn_id),
      threadId: String(row.thread_id),
      error: typeof row.error === 'string' ? row.error : '',
      finishedAt: row.finished_at instanceof Date ? row.finished_at.toISOString() : null,
    },
  }));
}

/*
 * B3, A2: a task whose check time has passed and nobody has looked.
 *
 * `next_check` is the time the work itself said it would be worth looking again, so a value in the
 * past means the moment came and nothing happened. A task with no check time is not due: it is
 * waiting on a person, not on the clock.
 */
export const dueTaskSql = `
  SELECT id, title, next_check, session_id
    FROM tasks
   WHERE owner_id = $1
     AND state = 'open'
     AND next_check IS NOT NULL
     AND next_check < now()
   ORDER BY next_check
   LIMIT $2`;

export const dueTaskWatcher = 'due-task';

export async function findDueTasks(
  pool: Pool | Rows,
  ownerId: string,
  limit = 20,
): Promise<WatcherFinding[]> {
  const { rows } = await pool.query(dueTaskSql, [ownerId, limit]);
  return rows.map((row) => ({
    watcher: dueTaskWatcher,
    key: `task:${String(row.id)}`,
    evidence: {
      taskId: String(row.id),
      title: typeof row.title === 'string' ? row.title : '',
      nextCheck: row.next_check instanceof Date ? row.next_check.toISOString() : null,
      sessionId:
        row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    },
  }));
}

/*
 * B3, A3: a schedule run whose turn failed.
 *
 * The link is direct and already there: `startRun` enqueues the run's turn and stores that turn's id
 * in `schedule_runs.turn_id` (schedules.ts), and the same turn carries `source_id`
 * 'schedule:<scheduleId>:<jobId>'. So the run's own turn is `turns.id = schedule_runs.turn_id`; the
 * `u.session_id = r.turn_id` comparisons elsewhere in the loop are there to catch later turns in
 * the run's session, not because the run's turn is unknown. No schema change is needed.
 *
 * `since` is the watermark the sweep keeps: a failed run older than the last sweep has already been
 * looked at, and re-reporting it would make one failure permanent noise.
 */
export const failedScheduleRunSql = `
  SELECT r.id AS run_id, r.schedule_id, r.title, r.turn_id, r.scheduled_for, r.created_at,
         u.error, u.source_id
    FROM schedule_runs r
    JOIN turns u ON u.id = r.turn_id AND u.owner_id = r.owner_id
   WHERE r.owner_id = $1
     AND u.status = 'failed'
     AND r.created_at >= $2
   ORDER BY r.created_at DESC
   LIMIT $3`;

export const failedScheduleRunWatcher = 'failed-schedule-run';

export async function findFailedScheduleRuns(
  pool: Pool | Rows,
  ownerId: string,
  since: Date,
  limit = 20,
): Promise<WatcherFinding[]> {
  const { rows } = await pool.query(failedScheduleRunSql, [ownerId, since, limit]);
  return rows.map((row) => ({
    watcher: failedScheduleRunWatcher,
    key: `schedule-run:${String(row.run_id)}`,
    evidence: {
      runId: String(row.run_id),
      scheduleId: String(row.schedule_id),
      title: typeof row.title === 'string' ? row.title : '',
      turnId: String(row.turn_id),
      scheduledFor: row.scheduled_for instanceof Date ? row.scheduled_for.toISOString() : null,
      error: typeof row.error === 'string' ? row.error : '',
      turnSourceId: typeof row.source_id === 'string' ? row.source_id : null,
    },
  }));
}

/*
 * B4, A4: the loop stopped passing and nobody noticed.
 *
 * `stalledFor` is the same rule the loop guard already uses, imported rather than copied: a pass
 * that has not come for two intervals plus a minute is stalled. A loop that has never ticked is not
 * stalled - it was never started, and a fresh install must not wake up to a complaint about itself.
 */
export const stalledLoopSql = `
  SELECT max(ts) AS last_tick
    FROM loop_events
   WHERE owner_id = $1 AND kind = 'tick'`;

export const stalledLoopWatcher = 'stalled-loop';

export async function findStalledLoop(
  pool: Pool | Rows,
  ownerId: string,
  now: number,
  tickMs: number,
): Promise<WatcherFinding[]> {
  const { rows } = await pool.query(stalledLoopSql, [ownerId]);
  const last = rows[0]?.last_tick;
  if (!(last instanceof Date)) return [];
  if (!stalledFor(last.getTime(), now, tickMs)) return [];
  return [
    {
      watcher: stalledLoopWatcher,
      key: 'loop',
      evidence: {
        lastTick: last.toISOString(),
        minutes: Math.round((now - last.getTime()) / 60_000),
        tickMs,
      },
    },
  ];
}

/*
 * B4, A5: a project item nobody has touched and nothing is waiting on.
 *
 * Only items that could move: a task or an idea, still open or in progress, and not blocked on the
 * owner - an approval, money or a secret is a wait on him, and nagging about his own queue is not a
 * finding. An item that named a wake time in the future has said when to look, so it is left alone.
 */
export const untouchedProjectItemSql = `
  SELECT id, project, title, status, updated_at
    FROM project_memory
   WHERE owner_id = $1
     AND kind IN ('task', 'idea')
     AND status IN ('open', 'in_progress')
     AND blocked_by IS NULL
     AND updated_at < now() - ($2::int * interval '1 millisecond')
     AND (wake_at IS NULL OR wake_at < now())
   ORDER BY updated_at
   LIMIT $3`;

export const untouchedProjectItemWatcher = 'untouched-project-item';

export async function findUntouchedProjectItems(
  pool: Pool | Rows,
  ownerId: string,
  staleAfterMs: number,
  limit = 20,
): Promise<WatcherFinding[]> {
  const { rows } = await pool.query(untouchedProjectItemSql, [ownerId, staleAfterMs, limit]);
  return rows.map((row) => ({
    watcher: untouchedProjectItemWatcher,
    key: `project:${String(row.project)}:${String(row.id)}`,
    evidence: {
      entryId: String(row.id),
      project: String(row.project),
      title: typeof row.title === 'string' ? row.title : '',
      status: typeof row.status === 'string' ? row.status : null,
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : null,
    },
  }));
}

/*
 * B5, A7: an owner message nothing answered.
 *
 * The test is not "a reply is missing" - a turn in progress has no reply yet - but "nothing at all
 * came after it, and it is older than the interval the sweep waits": the newest message in the
 * thread is the owner's, and it has been that way for longer than a pass. A hidden message is not
 * evidence either way, so it is left out of both sides of the comparison.
 */
export const unansweredOwnerMessageSql = `
  SELECT m.thread_id, m.id AS message_id, m.created_at
    FROM messages m
   WHERE m.owner_id = $1
     AND m.role = 'user'
     AND m.hidden_at IS NULL
     AND m.created_at < now() - ($2::int * interval '1 millisecond')
     AND NOT EXISTS (
       SELECT 1 FROM messages a
        WHERE a.owner_id = m.owner_id
          AND a.thread_id = m.thread_id
          AND a.role = 'assistant'
          AND a.hidden_at IS NULL
          AND (a.created_at, a.id) > (m.created_at, m.id))
     AND NOT EXISTS (
       SELECT 1 FROM messages n
        WHERE n.owner_id = m.owner_id
          AND n.thread_id = m.thread_id
          AND n.hidden_at IS NULL
          AND (n.created_at, n.id) > (m.created_at, m.id))
   ORDER BY m.created_at
   LIMIT $3`;

export const unansweredOwnerMessageWatcher = 'unanswered-owner-message';

export async function findUnansweredOwnerMessages(
  pool: Pool | Rows,
  ownerId: string,
  olderThanMs: number,
  limit = 20,
): Promise<WatcherFinding[]> {
  const { rows } = await pool.query(unansweredOwnerMessageSql, [ownerId, olderThanMs, limit]);
  return rows.map((row) => ({
    watcher: unansweredOwnerMessageWatcher,
    key: `thread:${String(row.thread_id)}`,
    evidence: {
      messageId: String(row.message_id),
      threadId: String(row.thread_id),
      sentAt: row.created_at instanceof Date ? row.created_at.toISOString() : null,
    },
  }));
}

/*
 * The other half of B5: this watcher closes its own candidate when the condition stops being true.
 *
 * An answer that arrived, or a newer message from the owner, makes the finding stale; leaving it
 * open would put a permanent complaint in the table about a thread that is being served. The
 * condition is the same one `findUnansweredOwnerMessages` uses, negated, so the two cannot disagree
 * about what "answered" means.
 */
export const closeAnsweredOwnerMessagesSql = `
  UPDATE initiative_candidates c
     SET state = 'closed'
   WHERE c.owner_id = $1
     AND c.watcher = $2
     AND c.state = 'open'
     AND NOT EXISTS (
       SELECT 1 FROM messages m
        WHERE m.owner_id = c.owner_id
          AND 'thread:' || m.thread_id::text = c.key
          AND m.role = 'user'
          AND m.hidden_at IS NULL
          AND m.created_at < now() - ($3::int * interval '1 millisecond')
          AND NOT EXISTS (
            SELECT 1 FROM messages a
             WHERE a.owner_id = m.owner_id
               AND a.thread_id = m.thread_id
               AND a.role = 'assistant'
               AND a.hidden_at IS NULL
               AND (a.created_at, a.id) > (m.created_at, m.id))
          AND NOT EXISTS (
            SELECT 1 FROM messages n
             WHERE n.owner_id = m.owner_id
               AND n.thread_id = m.thread_id
               AND n.hidden_at IS NULL
               AND (n.created_at, n.id) > (m.created_at, m.id)))
   RETURNING c.key`;

export async function closeAnsweredOwnerMessages(
  pool: Pool | Rows,
  ownerId: string,
  olderThanMs: number,
): Promise<string[]> {
  const { rows } = await pool.query(closeAnsweredOwnerMessagesSql, [
    ownerId,
    unansweredOwnerMessageWatcher,
    olderThanMs,
  ]);
  return rows.map((row) => String(row.key));
}
