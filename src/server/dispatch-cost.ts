import type { Pool } from 'pg';

/**
 * What one worker of a dispatch cost and how long it took.
 *
 * The numbers are read, not tracked again: a task already owns its turns, a turn already records
 * when it started and finished, and every model call already records what it cost and how many
 * tokens it was billed for. This module is the one place that puts them side by side, because a
 * dispatcher that cannot say what each worker spent is a dispatcher the owner has to check by hand.
 */
export interface WorkerTokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  total: number;
}

export interface WorkerCost {
  id: string;
  title: string;
  state: string;
  turns: number;
  wallMs: number;
  costUsd: number;
  /**
   * How many of this worker's model calls recorded no cost. `costUsd` adds up recorded money only,
   * so a call that recorded none adds nothing to it and is counted here instead: a reader given the
   * money alone would budget against a figure that is too low and would not know it. A call with
   * only a plan estimate is counted too, because this report does not count estimates as money.
   */
  unpriced: number;
  /**
   * What this worker was billed in tokens, by kind. A task spends mostly prompt tokens, so one
   * total would not say whether it went on fresh input, on cache reads or on what the model wrote.
   * Cache reads are cheaper than input, not free.
   */
  tokens: WorkerTokens;
  /** Whether any of this worker's turns is still running, so the total is not final yet. */
  running: boolean;
}

export interface DispatchCost {
  workers: WorkerCost[];
  total: Omit<WorkerCost, 'id' | 'title' | 'state'>;
}

export interface CostRow {
  id: string;
  title: string;
  state: string;
  turns: string;
  wall_ms: string | null;
  cost_usd: string | null;
  unpriced_calls: string | null;
  input_tokens: string | null;
  cache_read_tokens: string | null;
  cache_write_tokens: string | null;
  output_tokens: string | null;
  running: string;
}

const number = (value: string | null | undefined) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

function tokensOf(row: CostRow): WorkerTokens {
  const input = number(row.input_tokens);
  const cacheRead = number(row.cache_read_tokens);
  const cacheWrite = number(row.cache_write_tokens);
  const output = number(row.output_tokens);
  return { input, cacheRead, cacheWrite, output, total: input + cacheRead + cacheWrite + output };
}

/** The report from the rows the one statement returns. Pure, so the arithmetic is testable. */
export function dispatchCostOf(rows: CostRow[]): DispatchCost {
  const workers = rows.map((row) => ({
    id: row.id,
    title: row.title,
    state: row.state,
    turns: number(row.turns),
    wallMs: Math.round(number(row.wall_ms)),
    costUsd: number(row.cost_usd),
    unpriced: number(row.unpriced_calls),
    tokens: tokensOf(row),
    running: number(row.running) > 0,
  }));
  const sum = (pick: (worker: WorkerCost) => number) =>
    workers.reduce((total, worker) => total + pick(worker), 0);
  return {
    workers,
    total: {
      turns: sum((worker) => worker.turns),
      wallMs: sum((worker) => worker.wallMs),
      costUsd: sum((worker) => worker.costUsd),
      unpriced: sum((worker) => worker.unpriced),
      tokens: {
        input: sum((worker) => worker.tokens.input),
        cacheRead: sum((worker) => worker.tokens.cacheRead),
        cacheWrite: sum((worker) => worker.tokens.cacheWrite),
        output: sum((worker) => worker.tokens.output),
        total: sum((worker) => worker.tokens.total),
      },
      running: workers.some((worker) => worker.running),
    },
  };
}

export function createDispatchCost(pool: Pool, ownerId: string) {
  return async function cost(ids: string[]): Promise<DispatchCost> {
    if (!ids.length) return dispatchCostOf([]);
    // One statement for the whole crew: a query per worker would read the same tables N times and
    // Still report a total another turn could have moved between the reads. The token fields are
    // The provider's own record on the model call, so a field that is not a number adds nothing
    // Instead of failing the whole report. A call that recorded no price is counted beside the
    // money rather than read as free, so a spend that is missing calls says how many.
    const { rows } = await pool.query<CostRow>(
      `SELECT t.id, t.title, t.state,
         count(DISTINCT u.id) AS turns,
         COALESCE(sum(EXTRACT(EPOCH FROM (u.finished_at - u.started_at)) * 1000), 0) AS wall_ms,
         COALESCE(sum(m.cost_usd), 0) AS cost_usd,
         count(m.id) FILTER (WHERE m.cost_usd IS NULL) AS unpriced_calls,
         COALESCE(sum(CASE WHEN jsonb_typeof(m.details->'inputTokens')='number'
           THEN (m.details->>'inputTokens')::float8 ELSE 0 END), 0) AS input_tokens,
         COALESCE(sum(CASE WHEN jsonb_typeof(m.details->'cacheReadTokens')='number'
           THEN (m.details->>'cacheReadTokens')::float8 ELSE 0 END), 0) AS cache_read_tokens,
         COALESCE(sum(CASE WHEN jsonb_typeof(m.details->'cacheWriteTokens')='number'
           THEN (m.details->>'cacheWriteTokens')::float8 ELSE 0 END), 0) AS cache_write_tokens,
         COALESCE(sum(CASE WHEN jsonb_typeof(m.details->'outputTokens')='number'
           THEN (m.details->>'outputTokens')::float8 ELSE 0 END), 0) AS output_tokens,
         count(DISTINCT u.id) FILTER (WHERE u.finished_at IS NULL) AS running
       FROM tasks t
       LEFT JOIN turns u ON u.task_id = t.id
       LEFT JOIN model_usage m ON m.turn_id = u.id AND m.owner_id = t.owner_id
       WHERE t.owner_id = $1 AND t.id = ANY($2::uuid[])
       GROUP BY t.id, t.title, t.state
       ORDER BY t.created_at, t.id`,
      [ownerId, ids],
    );
    return dispatchCostOf(rows);
  };
}
