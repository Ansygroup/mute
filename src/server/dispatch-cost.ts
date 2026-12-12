import type { Pool } from 'pg';

/**
 * What one worker of a dispatch cost and how long it took.
 *
 * The numbers are read, not tracked again: a task already owns its turns, a turn already records
 * when it started and finished, and every model call already records what it cost. This module is
 * the one place that puts them side by side, because a dispatcher that cannot say what each worker
 * spent is a dispatcher the owner has to check by hand.
 */
export interface WorkerCost {
  id: string;
  title: string;
  state: string;
  turns: number;
  wallMs: number;
  costUsd: number;
  /** Whether any of this worker's turns is still running, so the total is not final yet. */
  running: boolean;
}

export interface DispatchCost {
  workers: WorkerCost[];
  total: Omit<WorkerCost, 'id' | 'title' | 'state'>;
}

interface Row {
  id: string;
  title: string;
  state: string;
  turns: string;
  wall_ms: string | null;
  cost_usd: string | null;
  running: string;
}

const number = (value: string | null | undefined) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function createDispatchCost(pool: Pool, ownerId: string) {
  return async function cost(ids: string[]): Promise<DispatchCost> {
    if (!ids.length)
      return { workers: [], total: { turns: 0, wallMs: 0, costUsd: 0, running: false } };
    // One statement for the whole crew: a query per worker would read the same tables N times and
    // Still report a total that another turn could have moved between the reads.
    const { rows } = await pool.query<Row>(
      `SELECT t.id, t.title, t.state,
         count(DISTINCT u.id) AS turns,
         COALESCE(sum(EXTRACT(EPOCH FROM (u.finished_at - u.started_at)) * 1000), 0) AS wall_ms,
         COALESCE(sum(m.cost_usd), 0) AS cost_usd,
         count(DISTINCT u.id) FILTER (WHERE u.finished_at IS NULL) AS running
       FROM tasks t
       LEFT JOIN turns u ON u.task_id = t.id
       LEFT JOIN model_usage m ON m.turn_id = u.id AND m.owner_id = t.owner_id
       WHERE t.owner_id = $1 AND t.id = ANY($2::uuid[])
       GROUP BY t.id, t.title, t.state
       ORDER BY t.created_at, t.id`,
      [ownerId, ids],
    );
    const workers = rows.map((row) => ({
      id: row.id,
      title: row.title,
      state: row.state,
      turns: number(row.turns),
      wallMs: Math.round(number(row.wall_ms)),
      costUsd: number(row.cost_usd),
      running: number(row.running) > 0,
    }));
    return {
      workers,
      total: {
        turns: workers.reduce((sum, worker) => sum + worker.turns, 0),
        wallMs: workers.reduce((sum, worker) => sum + worker.wallMs, 0),
        costUsd: workers.reduce((sum, worker) => sum + worker.costUsd, 0),
        running: workers.some((worker) => worker.running),
      },
    };
  };
}
