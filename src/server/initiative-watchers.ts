import type { Pool } from 'pg';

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
