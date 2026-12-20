import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';
import { jobCap, type JobCap } from '../shared/job-budget.ts';

/*
 * The model calls a saved job may make, counted and reserved in one place.
 *
 * A turn's cap (`src/providers/pi/turn-calls.ts`) stops one turn. A job outlives its turns, so
 * without a counter of its own it starts every turn with a fresh allowance and a long job can run
 * for ever. This is that counter: one row per call, written before the call is made, so a call that
 * never comes back still counts and two turns of the same job cannot both take the last slot.
 *
 * The daily pool is shared with the owner's own turns, and the owner's floor is set aside for them:
 * jobs may draw at most `dailyLimit - ownerFloor` calls a day, so a long job can never leave the
 * owner without an answer. The reservation is the insert, not an update afterwards.
 */

/** The free tier's own daily count, and the owner's reserved floor inside it. */
export const dailyCallLimit = 100;
export const ownerCallFloor = 20;

const schema = `
  CREATE TABLE IF NOT EXISTS job_calls (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL,
    task_id uuid NOT NULL,
    turn_id uuid NOT NULL,
    at timestamptz NOT NULL DEFAULT now())`;

const indexes = `
  CREATE INDEX IF NOT EXISTS job_calls_day ON job_calls(owner_id, at);
  CREATE INDEX IF NOT EXISTS job_calls_task ON job_calls(task_id)`;

/*
 * One statement, so two turns of the same job cannot both take the last slot: the row is inserted
 * only while the job is under its own budget and the day is under the pool, and nothing comes back
 * when either is spent.
 */
export const claimSql = `
  INSERT INTO job_calls(owner_id, task_id, turn_id)
  SELECT $1, u.task_id, u.id
    FROM turns u
   WHERE u.id = $2::uuid
     AND u.owner_id = $1
     AND u.task_id IS NOT NULL
     AND (SELECT count(*) FROM job_calls c WHERE c.task_id = u.task_id)
         < COALESCE((SELECT t.call_budget FROM tasks t WHERE t.id = u.task_id), 0)
     AND (SELECT count(*) FROM job_calls d
           WHERE d.owner_id = $1
             AND d.at >= date_trunc('day', now() AT TIME ZONE COALESCE($3::text,'UTC'))
                          AT TIME ZONE COALESCE($3::text,'UTC'))
         < $4::int
  RETURNING id`;

/**
 * The same limits as `claimSql`, for the whole allowance a turn reserves up front. The row
 * number `n` is what keeps the statement honest: it stops at the job's budget and at the day's
 * pool instead of taking every slot asked for.
 */
export const reserveSql = `
  INSERT INTO job_calls(owner_id, task_id, turn_id)
  SELECT $1, u.task_id, u.id
    FROM turns u, generate_series(1, $5::int) AS n
   WHERE u.id = $2::uuid
     AND u.owner_id = $1
     AND u.task_id IS NOT NULL
     AND (SELECT count(*) FROM job_calls c WHERE c.task_id = u.task_id) + n
         <= COALESCE((SELECT t.call_budget FROM tasks t WHERE t.id = u.task_id), 0)
     AND (SELECT count(*) FROM job_calls d
           WHERE d.owner_id = $1
             AND d.at >= date_trunc('day', now() AT TIME ZONE COALESCE($3::text,'UTC'))
                          AT TIME ZONE COALESCE($3::text,'UTC')) + n
         <= $4::int
  RETURNING id`;

/** The reservations a turn did not spend, newest first, so a finished turn leaves no trace. */
export const releaseSql = `
  DELETE FROM job_calls
   WHERE id IN (
     SELECT id FROM job_calls
      WHERE owner_id = $1 AND turn_id = $2::uuid
      ORDER BY at DESC
      LIMIT $3::int)`;

export const spentForTaskSql = `SELECT count(*)::int AS calls FROM job_calls WHERE task_id=$1`;

export const poolSpentSql = `
  SELECT count(*)::int AS calls FROM job_calls
   WHERE owner_id=$1
     AND at >= date_trunc('day', now() AT TIME ZONE COALESCE($2::text,'UTC'))
                AT TIME ZONE COALESCE($2::text,'UTC')`;

/** The job a turn belongs to, its budget, and what it has spent, read in one round trip. */
export const remainingSql = `
  SELECT u.task_id AS "taskId",
         COALESCE(t.call_budget, 0) AS "budget",
         (SELECT count(*)::int FROM job_calls c WHERE c.task_id = u.task_id) AS "spent"
    FROM turns u LEFT JOIN tasks t ON t.id = u.task_id
   WHERE u.id = $2::uuid AND u.owner_id = $1`;

type Rows = {
  query(
    text: string,
    values: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
};

export function createJobCalls(options: {
  pool: Pool | Rows;
  ownerId: string;
  dailyLimit?: number;
  ownerFloor?: number;
  timeZone?: string;
}) {
  const { pool, ownerId } = options;
  const dailyLimit = options.dailyLimit ?? dailyCallLimit;
  const ownerFloor = options.ownerFloor ?? ownerCallFloor;
  const poolLimit = Math.max(0, dailyLimit - ownerFloor);
  let initialized: Promise<unknown> | undefined;
  const ready = async () => {
    // A test double has no transaction support, so the table setup is skipped there.
    if (!(pool as Pool).connect) return;
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'job-calls');
      await client.query(schema);
      await client.query(indexes);
    }, pool as Pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  };
  const poolSpent = async () => {
    const spent = await pool.query(poolSpentSql, [ownerId, options.timeZone ?? null]);
    return Number((spent.rows[0]?.calls as number | undefined) ?? 0);
  };
  return {
    ready,
    /** Reserve one call for this turn's job. False when the job or the pool has nothing left. */
    async claim(turnId: string): Promise<boolean> {
      await ready();
      const inserted = await pool.query(claimSql, [
        ownerId,
        turnId,
        options.timeZone ?? null,
        poolLimit,
      ]);
      return inserted.rows.length > 0;
    },
    /** What this turn's job has left, or undefined when the turn belongs to no job. */
    async remaining(turnId: string): Promise<JobCap | undefined> {
      await ready();
      const row = (await pool.query(remainingSql, [ownerId, turnId])).rows[0] as
        | { taskId?: string | null; budget?: number; spent?: number }
        | undefined;
      if (!row?.taskId) return undefined;
      return jobCap({
        budget: Number(row.budget ?? 0),
        spent: Number(row.spent ?? 0),
        poolRemaining: poolLimit - (await poolSpent()),
      });
    },
    /**
     * Reserve `count` calls for this turn at once, so a turn that needs several calls does not
     * race another turn for the last slot. Only what the job and the day still hold is granted,
     * and the unused part goes back with `release` when the turn ends.
     */
    async reserve(turnId: string, count: number): Promise<number> {
      if (count < 1) return 0;
      await ready();
      const inserted = await pool.query(reserveSql, [
        ownerId,
        turnId,
        options.timeZone ?? null,
        poolLimit,
        count,
      ]);
      return inserted.rows.length;
    },
    /** Give back the reservations a turn did not spend. */
    async release(turnId: string, count: number): Promise<void> {
      if (count < 1) return;
      await pool.query(releaseSql, [ownerId, turnId, count]);
    },
    async spentFor(taskId: string): Promise<number> {
      await ready();
      const spent = await pool.query(spentForTaskSql, [taskId]);
      return Number((spent.rows[0]?.calls as number | undefined) ?? 0);
    },
  };
}

export type JobCalls = ReturnType<typeof createJobCalls>;
