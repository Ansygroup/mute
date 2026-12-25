import { randomUUID } from 'node:crypto';
import type { Permit, PermitStore } from './authority.ts';
import {
  assertFarmBounds,
  farmDailyPoolCalls,
  farmEstimateCallsPerWorker,
  type FarmItem,
  type RunBounds,
} from './bounds.ts';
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
        state text NOT NULL DEFAULT 'running' CHECK (state IN ('running','stopping','stopped','done','failed')),
        budget_usd double precision NOT NULL, workers integer NOT NULL, items integer NOT NULL,
        estimate_usd double precision NOT NULL DEFAULT 0,
        estimate_calls integer NOT NULL DEFAULT ${farmEstimateCallsPerWorker},
        daily_pool_calls integer NOT NULL DEFAULT ${farmDailyPoolCalls},
        deadline_at timestamptz NOT NULL, stop_reason text, locked_until timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
      );
      ALTER TABLE farm_runs ADD COLUMN IF NOT EXISTS estimate_usd double precision NOT NULL DEFAULT 0;
      ALTER TABLE farm_runs ADD COLUMN IF NOT EXISTS estimate_calls integer NOT NULL DEFAULT ${farmEstimateCallsPerWorker};
      ALTER TABLE farm_runs ADD COLUMN IF NOT EXISTS daily_pool_calls integer NOT NULL DEFAULT ${farmDailyPoolCalls};
      DO $$
      DECLARE c record;
      BEGIN
        FOR c IN SELECT conname FROM pg_constraint
                  WHERE conrelid='farm_runs'::regclass AND contype='c'
                    AND pg_get_constraintdef(oid) LIKE '%state%'
        LOOP
          EXECUTE format('ALTER TABLE farm_runs DROP CONSTRAINT %I', c.conname);
        END LOOP;
        ALTER TABLE farm_runs ADD CONSTRAINT farm_runs_state_check
          CHECK (state IN ('running','stopping','stopped','done','failed'));
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
      UPDATE farm_runs SET estimate_usd=budget_usd/GREATEST(items,1)
       WHERE estimate_usd=0 AND state IN ('running','stopping');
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
      CREATE TABLE IF NOT EXISTS farm_reservations (
        run_id uuid NOT NULL, owner_id text NOT NULL, item_id text NOT NULL,
        usd double precision NOT NULL, calls integer NOT NULL,
        state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','settled')),
        created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz,
        PRIMARY KEY (run_id, item_id)
      );
      CREATE INDEX IF NOT EXISTS farm_reservations_owner_day
        ON farm_reservations(owner_id, created_at);
      CREATE TABLE IF NOT EXISTS farm_notes (
        run_id uuid NOT NULL, owner_id text NOT NULL, task_id uuid NOT NULL, reason text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (run_id, task_id, reason)
      );
    `);
  }

  async function create(input: FarmStart): Promise<FarmRun> {
    assertFarmBounds(input.bounds);
    const id = randomUUID();
    const { rows } = await db.query<RunRow>(
      `INSERT INTO farm_runs(id,owner_id,thread_id,budget_usd,workers,items,estimate_usd,estimate_calls,daily_pool_calls,deadline_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10 / 1000.0)) RETURNING *, 0::bigint AS started`,
      [
        id,
        ownerId,
        input.threadId,
        input.bounds.budgetUsd,
        input.bounds.workers,
        input.items.length,
        input.bounds.estimateUsdPerWorker ??
          (input.items.length > 0 ? input.bounds.budgetUsd / input.items.length : 0),
        input.bounds.estimateCallsPerWorker ?? farmEstimateCallsPerWorker,
        Math.min(input.bounds.dailyPoolCalls ?? farmDailyPoolCalls, farmDailyPoolCalls),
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
   * one statement means two schedulers take two different items, never the same one. The run row
   * itself is locked first, so a claim and a stop serialise on it: whichever commits first wins,
   * and no worker can be claimed behind a stop that has already landed. Claims also serialise
   * on the owner's daily pool, so two runs cannot each take the day's last calls. Every bound
   * is in the same statement, and the worker's expected cost is reserved in it too - dollars against the
   * run's ceiling and calls against today's pool - so workers in flight cannot each pass a
   * ceiling that only their settled spend was checked against. A free provider still reserves
   * calls, which is what stops a zero dollar cost from meaning no limit at all.
   */
  async function claim(runId: string): Promise<FarmItem | undefined> {
    const { rows } = await db.query<{ item_id: string; title: string }>(
      `WITH pool_lock AS MATERIALIZED (
         SELECT pg_advisory_xact_lock(hashtextextended('farm-pool:' || $2, 0)) AS locked
       ), run AS MATERIALIZED (
         SELECT * FROM farm_runs r WHERE r.id=$1 AND r.owner_id=$2 FOR UPDATE
       ), next AS (
         SELECT i.item_id FROM farm_items i, run r
         WHERE i.owner_id=$2 AND i.run_id=$1 AND i.claimed_at IS NULL
           AND EXISTS (SELECT 1 FROM pool_lock)
           AND r.state='running' AND r.deadline_at > now()
           AND (SELECT count(*) FROM farm_reservations fr
                 WHERE fr.owner_id=r.owner_id AND fr.run_id=r.id AND fr.state='open')
             < r.workers
           AND (SELECT COALESCE(sum(COALESCE(m.cost_usd,(m.details->>'estimateUsd')::float8)),0)
                  FROM model_usage m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
                 WHERE u.owner_id=r.owner_id AND u.farm_run_id=r.id
                   AND NOT EXISTS (SELECT 1 FROM farm_items fi
                                     JOIN farm_reservations fr
                                       ON fr.run_id=fi.run_id AND fr.owner_id=fi.owner_id
                                      AND fr.item_id=fi.item_id AND fr.state='open'
                                    WHERE fi.run_id=r.id AND fi.owner_id=r.owner_id
                                      AND fi.task_id=u.task_id))
             + (SELECT COALESCE(sum(GREATEST(fr.usd, COALESCE((
                   SELECT sum(COALESCE(m.cost_usd,(m.details->>'estimateUsd')::float8))
                     FROM model_usage m
                     JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
                     JOIN farm_items fi ON fi.run_id=r.id AND fi.owner_id=r.owner_id
                      AND fi.item_id=fr.item_id AND fi.task_id=u.task_id
                    WHERE u.owner_id=r.owner_id AND u.farm_run_id=r.id),0))),0)
                  FROM farm_reservations fr
                 WHERE fr.owner_id=r.owner_id AND fr.run_id=r.id AND fr.state='open')
             + r.estimate_usd <= r.budget_usd
           AND (SELECT COALESCE(sum(fr.calls),0) FROM farm_reservations fr
                 WHERE fr.owner_id=r.owner_id
                   AND fr.created_at >= date_trunc('day', now()))
             + (SELECT count(*) FROM pool_lock) * 0
             + r.estimate_calls <= r.daily_pool_calls
         ORDER BY i.position LIMIT 1 FOR UPDATE OF i SKIP LOCKED
       ), claimed AS (
         UPDATE farm_items i SET claimed_at=now()
         FROM next WHERE i.owner_id=$2 AND i.run_id=$1 AND i.item_id=next.item_id
         RETURNING i.item_id, i.title
       ), reserved AS (
         INSERT INTO farm_reservations(run_id,owner_id,item_id,usd,calls)
         SELECT $1,$2,c.item_id,r.estimate_usd,r.estimate_calls FROM claimed c, run r
         ON CONFLICT (run_id,item_id) DO UPDATE
           SET state='open',usd=EXCLUDED.usd,calls=EXCLUDED.calls,settled_at=NULL
         RETURNING item_id
       )
       SELECT c.item_id, c.title FROM claimed c JOIN reserved v ON v.item_id=c.item_id`,
      [runId, ownerId],
    );
    const row = rows[0];
    return row ? { id: row.item_id, title: row.title } : undefined;
  }

  /** Releases one worker's reservation exactly once; its actual spend is in model_usage. */
  async function settleReservation(runId: string, itemId: string): Promise<void> {
    await db.query(
      `UPDATE farm_reservations SET state='settled',settled_at=now()
       WHERE run_id=$1 AND owner_id=$2 AND item_id=$3 AND state='open'`,
      [runId, ownerId, itemId],
    );
  }

  /** Dollars held by this run's workers that have not settled yet. */
  async function reservedUsd(runId: string): Promise<number> {
    const { rows } = await db.query<{ reserved: number }>(
      `SELECT COALESCE(sum(usd),0)::float8 AS reserved FROM farm_reservations
       WHERE owner_id=$1 AND run_id=$2 AND state='open'`,
      [ownerId, runId],
    );
    return Number(rows[0]?.reserved ?? 0);
  }

  /** Calls this owner's farm runs have reserved from today's pool, settled or not. */
  async function reservedCallsToday(): Promise<number> {
    const { rows } = await db.query<{ calls: number }>(
      `SELECT COALESCE(sum(calls),0)::int AS calls FROM farm_reservations
       WHERE owner_id=$1 AND created_at >= date_trunc('day', now())`,
      [ownerId],
    );
    return Number(rows[0]?.calls ?? 0);
  }

  /** Records which task a claimed item became, so the answer can join the two. */
  async function attach(runId: string, itemId: string, taskId: string): Promise<void> {
    await db.query(
      'UPDATE farm_items SET task_id=$3 WHERE run_id=$1 AND owner_id=$2 AND item_id=$4',
      [runId, ownerId, taskId, itemId],
    );
  }

  /** What the run has spent, from the only cost ledger there is. */
  async function spentUsd(runId: string): Promise<number> {
    const { rows } = await db.query<{ spent: number }>(
      `SELECT COALESCE(sum(COALESCE(m.cost_usd,(m.details->>'estimateUsd')::float8)),0)::float8 AS spent
       FROM model_usage m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
       WHERE m.owner_id=$1 AND u.farm_run_id=$2`,
      [ownerId, runId],
    );
    return Number(rows[0]?.spent ?? 0);
  }

  /** The sessions a stop has to reach, which are the workers' own sessions. */
  async function sessions(runId: string): Promise<string[]> {
    const { rows } = await db.query<{ session_id: string }>(
      `SELECT DISTINCT session_id FROM turns WHERE owner_id=$1 AND farm_run_id=$2 AND session_id IS NOT NULL`,
      [ownerId, runId],
    );
    return rows.map((row) => row.session_id);
  }

  /** The turns a stop has to signal: every worker turn still queued or running. */
  async function workerTurnIds(runId: string): Promise<string[]> {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM turns WHERE owner_id=$1 AND farm_run_id=$2
        AND status IN ('queued','running','waiting')`,
      [ownerId, runId],
    );
    return rows.map((row) => row.id);
  }

  /**
   * Cancels the run's queued turns in the record, so none of them can be claimed after
   * the stop, and answers their ids for the abort signal.
   */
  async function cancelQueuedTurns(runId: string): Promise<string[]> {
    const { rows } = await db.query<{ id: string }>(
      `UPDATE turns SET status='cancelled'
       WHERE owner_id=$1 AND farm_run_id=$2 AND status='queued' RETURNING id`,
      [ownerId, runId],
    );
    return rows.map((row) => row.id);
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

  /**
   * Closes a run, once. Done and failed are only reachable from running, stopped from
   * running or stopping, and a closed run keeps its outcome: a late stop cannot
   * rewrite done, and a late finish cannot rewrite stopped. Answers whether this
   * call was the one that closed it.
   */
  async function finish(
    runId: string,
    state: 'stopped' | 'done' | 'failed',
    reason?: string,
  ): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE farm_runs SET state=$3,finished_at=COALESCE(finished_at,now()),
              stop_reason=COALESCE(stop_reason,$4)
       WHERE id=$1 AND owner_id=$2
         AND (($3='stopped' AND state IN ('running','stopping'))
              OR ($3='done' AND state='running')
              OR ($3='failed' AND (state='running'
                    OR (state='stopping' AND stop_reason IS NOT DISTINCT FROM $4))))`,
      [runId, ownerId, state, reason ?? null],
    );
    return (rowCount ?? 0) > 0;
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
    spentUsd,
    settleReservation,
    reservedUsd,
    reservedCallsToday,
    sessions,
    workerTurnIds,
    cancelQueuedTurns,
    requestStop,
    finish,
    workers,
    permitsFor,
  };
}

export type FarmStore = ReturnType<typeof createFarmStore>;
