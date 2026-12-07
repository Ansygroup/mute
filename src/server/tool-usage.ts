import type { Pool } from 'pg';
import { logFailure } from './failure-log.ts';

/**
 * How long tool usage is kept. Long enough to answer which tools a real week of turns
 * needs, short enough that a free box never holds a history of what the owner did.
 */
const retentionDays = 7;
const pruneEveryMs = 60 * 60 * 1000;

export type ToolUse = {
  name: string;
  argumentCharacters: number;
  resultCharacters: number;
};

/**
 * Counts tool calls per turn. It stores the tool name and two character counts, so the
 * always-on set can be chosen from data. Arguments, results and message text are never
 * stored, not even truncated.
 */
export function createToolUsage(options: { pool: Pool; ownerId: string }) {
  const { pool, ownerId } = options;
  let pruned = 0;

  function prune() {
    if (Date.now() - pruned < pruneEveryMs) return;
    pruned = Date.now();
    void pool
      .query(
        `DELETE FROM tool_usage WHERE owner_id=$1 AND created_at < now() - make_interval(days => $2)`,
        [ownerId, retentionDays],
      )
      .catch((error) => logFailure('tool_usage_prune', error));
  }

  return {
    record(turnId: string, entry: ToolUse) {
      prune();
      void pool
        .query(
          `INSERT INTO tool_usage(id,owner_id,turn_id,name,arguments_chars,result_chars)
           SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS (SELECT 1 FROM turns WHERE id=$3 AND owner_id=$2)`,
          [
            crypto.randomUUID(),
            ownerId,
            turnId,
            entry.name,
            entry.argumentCharacters,
            entry.resultCharacters,
          ],
        )
        .catch((error) => logFailure('tool_usage_record', error));
    },
  };
}
