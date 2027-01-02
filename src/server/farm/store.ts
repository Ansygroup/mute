import { randomUUID } from 'node:crypto';
import type { Permit, PermitStore } from './authority.ts';
import type { FarmItem, RunBounds } from './bounds.ts';
import type { FarmRunFact, WorkerFact } from './report.ts';

/*
 * The farm's own record.
 *
 * Three things are true by construction here rather than by a scheduler remembering them. An item
 * is claimed by one statement that also checks the ceiling, the deadline and the cap, so two
 * schedulers cannot run one item twice and neither can start a worker the run cannot pay for. What
 * a run has spent and how many workers it has in flight are read from `model_usage` and `turns`,
 * never counted in a variable, so a scheduler that dies leaves no number to go stale. And a permit
 * is taken with a single conditional update, so a hundred workers asking for one permission get
 * exactly one yes.
 */

export interface Queryable {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface FarmRun extends FarmRunFact {
  threadId: string;
  workers: number;
  items: number;
  /** Items that have a worker, which is not the same as items that are done. */
  started: number;
  deadlineAt: number;
}

export interface FarmStart {
  threadId: string;
  items: readonly FarmItem[];
  bounds: RunBounds;
  permits?: readonly Omit<Permit, 'expiresAt'>[];
  permitExpiresAt?: number;
}

type RunRow = {
  id: string;
  thread_id: string;
  state: FarmRun['state'];
  budget_usd: number;
  workers: number;
  items: number;
  started: string;
  deadline_at: Date;
  stop_reason: string | null;
  created_at: Date;
  finished_at: Date | null;
};

const toRun = (row: RunRow): FarmRun => ({
  id: row.id,
  threadId: row.thread_id,
  state: row.state,
  budgetUsd: row.budget_usd,
  workers: row.workers,
  items: row.items,
  started: Number(row.started ?? 0),
  deadlineAt: new Date(row.deadline_at).getTime(),
  startedAt: new Date(row.created_at).getTime(),
  finishedAt: row.finished_at ? new Date(row.finished_at).getTime() : null,
  ...(row.stop_reason ? { stoppedBy: row.stop_reason } : {}),
});

const runColumns = `r.*,
  (SELECT count(*) FROM farm_items i WHERE i.owner_id=r.owner_id AND i.run_id=r.id AND i.claimed_at IS NOT NULL) AS started`;

export function createFarmStore(db: Queryable, ownerId: string) {
  async function initialize() {
    await db.query(`
      CREATE TABLE IF NOT EXISTS farm_runs (
        id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid NOT NULL,
        state text NOT NULL DEFAULT 'running' CHECK (state IN ('running','stopping','stopped','done')),
        budget_usd double precision NOT NULL, workers integer NOT NULL, items integer NOT NULL,
        deadline_at timestamptz NOT NULL, stop_reason text, locked_until timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS farm_runs_owner_open ON farm_runs(owner_id,created_at DESC) WHERE state IN ('running','stopping');
      CREATE TABLE IF NOT EXISTS farm_items (
        run_id uuid NOT NULL, owner_id text NOT NULL, position integer NOT NULL,
        item_id text NOT NULL, title text NOT NULL, task_id uuid, claimed_at timestamptz,
        PRIMARY KEY (run_id, item_id)
      );
      CREATE TABLE IF NOT EXISTS farm_permits (
        run_id uuid NOT NULL, owner_id text NOT NULL, action text NOT NULL, target text NOT NULL,
        remaining integer NOT NULL CHECK (remaining >= 0), expires_at timestamptz NOT NULL,
        PRIMARY KEY (run_id, action, target)
      );
      CREATE TABLE IF NOT EXISTS farm_notes (
        run_id uuid NOT NULL, owner_id text NOT NULL, task_id uuid NOT NULL, reason text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (run_id, task_id, reason)
      );
    `);
  }

  async function create(input: FarmStart): Promise<FarmRun> {
    const id = randomUUID();
    const { rows } = await db.query<RunRow>(
      `INSERT INTO farm_runs(id,owner_id,thread_id,budget_usd,workers,items,deadline_at)
       VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7 / 1000.0)) RETURNING *, 0::bigint AS started`,
      [
        id,
        ownerId,
        input.threadId,
        input.bounds.budgetUsd,
        input.bounds.workers,
        input.items.length,
        input.bounds.deadlineAt,
      ],
    );
    for (const [position, item] of input.items.entries())
      await db.query(
        `INSERT INTO farm_items(run_id,owner_id,position,item_id,title) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT DO NOTHING`,
        [id, ownerId, position, item.id, item.title],
      );
    for (const permit of input.permits ?? [])
      await db.query(
        `INSERT INTO farm_permits(run_id,owner_id,action,target,remaining,expires_at)
         VALUES($1,$2,$3,$4,$5,to_timestamp($6 / 1000.0))
         ON CONFLICT (run_id,action,target) DO UPDATE SET remaining=GREATEST(farm_permits.remaining,EXCLUDED.remaining)`,
        [
          id,
          ownerId,
          permit.action,
          permit.target,
          permit.remaining,
          input.permitExpiresAt ?? input.bounds.deadlineAt,
        ],
      );
    return toRun(rows[0]!);
  }

  /**
   * Takes the right to schedule this run, for a while.
   *
   * A lease rather than an advisory lock, because a pool hands out a different connection for the
   * next statement: the same reason a turn's claim is a row and not a lock. A scheduler that dies
   * holds the run for one lease and no longer.
   */
  async function lockRun(runId: string, ms: number): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE farm_runs SET locked_until=now()+($3::bigint * interval '1 millisecond')
       WHERE id=$1 AND owner_id=$2 AND (locked_until IS NULL OR locked_until < now())`,
      [runId, ownerId, ms],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Holds the lease on, and says false when another scheduler has taken the run. */
  async function renewLock(runId: string, ms: number): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE farm_runs SET locked_until=now()+($3::bigint * interval '1 millisecond')
       WHERE id=$1 AND owner_id=$2`,
      [runId, ownerId, ms],
    );
    return (rowCount ?? 0) > 0;
  }

  async function unlockRun(runId: string): Promise<void> {
    await db.query('UPDATE farm_runs SET locked_until=NULL WHERE id=$1 AND owner_id=$2', [
      runId,
      ownerId,
    ]);
  }

  async function read(runId: string): Promise<FarmRun | undefined> {
    const { rows } = await db.query<RunRow>(
      `SELECT ${runColumns} FROM farm_runs r WHERE r.id=$1 AND r.owner_id=$2`,
      [runId, ownerId],
    );
    return rows[0] ? toRun(rows[0]) : undefined;
  }

  /**
   * Claims the next item of the run, or answers nothing.
   *
   * The item is claimed exactly once because the row is the claim: `FOR UPDATE SKIP LOCKED` inside
   * one statement means two schedulers take two different items, never the same one. Every bound
   * is in the same statement, so a run cannot pass its ceiling, its deadline or its cap by starting
   * two workers at the same instant.
   *
   * The ceiling is the owner's, not the run's: the sum covers every farm turn this owner has, which
   * is every turn whose `farm_run_id` is set. A run that stopped still spent, and a ceiling a new
   * run starts fresh is a ceiling the same money can pass twice without it ever seeing it. Ordinary
   * turns are not farm turns and are not counted here.
   */
  async function claim(runId: string): Promise<FarmItem | undefined> {
    const { rows } = await db.query<{ item_id: string; title: string }>(
      `WITH next AS (
         SELECT i.item_id FROM farm_items i
         WHERE i.owner_id=$2 AND i.run_id=$1 AND i.claimed_at IS NULL
           AND EXISTS (
             SELECT 1 FROM farm_runs r
             WHERE r.id=$1 AND r.owner_id=$2 AND r.state='running' AND r.deadline_at > now()
               AND (SELECT count(*) FROM turns u WHERE u.owner_id=r.owner_id AND u.farm_run_id=r.id
                      AND u.status IN ('queued','running')) < r.workers
               AND (SELECT COALESCE(sum(COALESCE(m.cost_usd,(m.details->>'estimateUsd')::float8)),0)
                      FROM model_usage m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
                     WHERE u.owner_id=r.owner_id AND u.farm_run_id IS NOT NULL) < r.budget_usd
               AND (SELECT count(*)
                      FROM model_usage m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
                     WHERE u.owner_id=r.owner_id AND u.farm_run_id=r.id
                       AND m.cost_usd IS NULL AND (m.details->>'estimateUsd')::float8 IS NULL) = 0)
         ORDER BY i.position LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       UPDATE farm_items i SET claimed_at=now()
       WHERE i.owner_id=$2 AND i.run_id=$1 AND i.item_id=(SELECT item_id FROM next)
       RETURNING i.item_id, i.title`,
      [runId, ownerId],
    );
    const row = rows[0];
    return row ? { id: row.item_id, title: row.title } : undefined;
  }

  /** Records which task a claimed item became, so the answer can join the two. */
  async function attach(runId: string, itemId: string, taskId: string): Promise<void> {
    await db.query(
      'UPDATE farm_items SET task_id=$3 WHERE run_id=$1 AND owner_id=$2 AND item_id=$4',
      [runId, ownerId, taskId, itemId],
    );
  }

  /**
   * What the farm has spent for this owner, and how many of this run's calls could not be priced.
   *
   * The money is the owner's across every farm run, for the same reason the claim's ceiling is:
   * `farm_run_id` attributes a call to a run for reporting, and stops being the unit the budget is
   * counted in. The unpriced count stays the run's own, because it is the run that stops when its
   * measurement has a hole.
   *
   * The money adds up only the calls that recorded a price or an estimate, so it is a floor while
   * `unpricedCalls` is above zero. A call is counted here only when it has neither, because an
   * estimate is money to this budget: `dispatch-cost.ts` counts recorded cost alone, so the same
   * call is unpriced there. One word, two figures that count different money, and a reader who
   * needs the other rule should read that file's comment.
   */
  async function spend(runId: string): Promise<{ spentUsd: number; unpricedCalls: number }> {
    const { rows } = await db.query<{ spent: number; unpriced: string }>(
      `SELECT COALESCE(sum(COALESCE(m.cost_usd,(m.details->>'estimateUsd')::float8)),0)::float8 AS spent,
         count(*) FILTER (
           WHERE u.farm_run_id=$2
             AND m.cost_usd IS NULL AND (m.details->>'estimateUsd')::float8 IS NULL
         ) AS unpriced
       FROM model_usage m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
       WHERE m.owner_id=$1 AND u.farm_run_id IS NOT NULL`,
      [ownerId, runId],
    );
    return { spentUsd: Number(rows[0]?.spent ?? 0), unpricedCalls: Number(rows[0]?.unpriced ?? 0) };
  }

  /** The sessions a stop has to reach, which are the workers' own sessions. */
  async function sessions(runId: string): Promise<string[]> {
    const { rows } = await db.query<{ session_id: string }>(
      `SELECT DISTINCT session_id FROM turns WHERE owner_id=$1 AND farm_run_id=$2 AND session_id IS NOT NULL`,
      [ownerId, runId],
    );
    return rows.map((row) => row.session_id);
  }

  async function requestStop(runId: string, reason: string): Promise<FarmRun | undefined> {
    const { rows } = await db.query<RunRow>(
      `UPDATE farm_runs SET state='stopping',stop_reason=COALESCE(stop_reason,$3)
       WHERE id=$1 AND owner_id=$2 AND state='running' RETURNING *, 0::bigint AS started`,
      [runId, ownerId, reason],
    );
    if (rows[0]) return toRun(rows[0]);
    return read(runId);
  }

  async function finish(runId: string, state: 'stopped' | 'done'): Promise<void> {
    await db.query(
      `UPDATE farm_runs SET state=$3,finished_at=COALESCE(finished_at,now()) WHERE id=$1 AND owner_id=$2`,
      [runId, ownerId, state],
    );
  }

  /**
   * Every item of the run with what its task, its last turn and the ledger say about it.
   *
   * It starts from the run's own items, not from its tasks: an item that never got a worker is
   * still something the owner asked for, and the answer has to name it.
   */
  async function workers(runId: string): Promise<WorkerFact[]> {
    const { rows } = await db.query<{
      item_id: string;
      title: string;
      task_id: string | null;
      task_state: string | null;
      result: string | null;
      turn_status: string | null;
      started_at: Date | null;
      finished_at: Date | null;
      prompt_tokens: number | null;
      completion_tokens: number | null;
      error: string | null;
      cost_usd: number | null;
      note: string | null;
    }>(
      `SELECT i.item_id,i.title,i.task_id,
         t.state AS task_state,t.result,
         u.status AS turn_status,u.started_at,u.finished_at,u.prompt_tokens,u.completion_tokens,u.error,
         (SELECT COALESCE(sum(COALESCE(m.cost_usd,(m.details->>'estimateUsd')::float8)),0)::float8
            FROM model_usage m JOIN turns w ON w.id=m.turn_id AND w.owner_id=m.owner_id
           WHERE w.owner_id=i.owner_id AND w.task_id=i.task_id) AS cost_usd,
         (SELECT n.reason FROM farm_notes n WHERE n.run_id=i.run_id AND n.task_id=i.task_id
           ORDER BY n.created_at LIMIT 1) AS note
       FROM farm_items i
       LEFT JOIN tasks t ON t.id=i.task_id AND t.owner_id=i.owner_id
       LEFT JOIN LATERAL (SELECT * FROM turns x WHERE x.owner_id=i.owner_id AND x.task_id=i.task_id
         ORDER BY x.created_at DESC LIMIT 1) u ON true
       WHERE i.owner_id=$1 AND i.run_id=$2
       ORDER BY i.position`,
      [ownerId, runId],
    );
    return rows.map((row) => ({
      taskId: row.task_id ?? row.item_id,
      title: row.title,
      taskState: row.task_state ?? 'open',
      ...(row.result ? { result: row.result } : {}),
      ...(row.turn_status
        ? {
            turn: {
              status: row.turn_status,
              startedAt: row.started_at ? new Date(row.started_at).getTime() : null,
              finishedAt: row.finished_at ? new Date(row.finished_at).getTime() : null,
              promptTokens: row.prompt_tokens,
              completionTokens: row.completion_tokens,
              error: row.error,
            },
          }
        : {}),
      costUsd: Number(row.cost_usd ?? 0),
      ...(row.note ? { needsOwner: row.note } : {}),
    }));
  }

  /** The permits one worker may spend from, bound to the run and to that worker's row. */
  function permitsFor(runId: string, taskId: string): PermitStore {
    return {
      async take(action, target, now) {
        const { rows } = await db.query<{ expires_at: Date }>(
          `UPDATE farm_permits SET remaining=remaining-1
           WHERE run_id=$1 AND owner_id=$2 AND action=$3 AND target=$4
             AND remaining > 0 AND expires_at > to_timestamp($5 / 1000.0)
           RETURNING expires_at`,
          [runId, ownerId, action, target, now],
        );
        return rows[0] ? { expiresAt: new Date(rows[0].expires_at).getTime() } : undefined;
      },
      async note({ action, target, reason }) {
        // One row per worker and reason: a hundred workers hitting the same wall is one line for
        // the owner, not a hundred.
        await db.query(
          `INSERT INTO farm_notes(run_id,owner_id,task_id,reason) VALUES($1,$2,$3,$4)
           ON CONFLICT DO NOTHING`,
          [runId, ownerId, taskId, `${reason} (${action} on ${target || 'no target'})`],
        );
      },
    };
  }

  return {
    initialize,
    create,
    read,
    claim,
    attach,
    lockRun,
    renewLock,
    unlockRun,
    spend,
    sessions,
    requestStop,
    finish,
    workers,
    permitsFor,
  };
}

export type FarmStore = ReturnType<typeof createFarmStore>;
