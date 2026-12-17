import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

/*
 * D1: the reserved slice, and the flag that stands in front of everything in this layer.
 *
 * Initiative may spend at most N model calls a day - ten of the free tier's hundred by default - so
 * noticing can never eat the allowance a person's answer needs. The answer's own slot is protected
 * separately and already: every model request carries a lane (`request-priority.ts`), the answer runs
 * in `answer` and everything internal behind it, so an initiative call can queue but cannot jump.
 * This file limits how many there are at all.
 *
 * The flag is `MUTE_INITIATIVE`, off unless it is exactly `1`. Nothing in the layer runs on its own
 * until it is set: the sweep has a manual route and no timer, and the timer that would use this slice
 * is the owner's decision, not a default.
 */

export const initiativeFlag = 'MUTE_INITIATIVE';

/** Off unless the variable is exactly `1`: a truthy string is not a decision. */
export function initiativeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[initiativeFlag] === '1';
}

/** Ten of the free tier's hundred calls a day, by the design's own default. */
export const dailyCallSlice = 10;

const schema = `
  CREATE TABLE IF NOT EXISTS initiative_calls (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL,
    ts timestamptz NOT NULL DEFAULT now())`;

/*
 * One statement, so two callers cannot both see a free slot: the insert happens only if the day's
 * count is still under the slice, and no row comes back when it is not.
 */
export const admitSql = `
  INSERT INTO initiative_calls(owner_id)
  SELECT $1
   WHERE (SELECT count(*) FROM initiative_calls
           WHERE owner_id=$1
             AND ts >= date_trunc('day', now() AT TIME ZONE COALESCE($3::text,'UTC'))
                        AT TIME ZONE COALESCE($3::text,'UTC'))
         < $2::int
  RETURNING id`;

export const spentSql = `
  SELECT count(*)::int AS calls FROM initiative_calls
   WHERE owner_id=$1
     AND ts >= date_trunc('day', now() AT TIME ZONE COALESCE($2::text,'UTC'))
                AT TIME ZONE COALESCE($2::text,'UTC')`;

type Rows = {
  query(
    text: string,
    values: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
};

export interface SliceDecision {
  ok: boolean;
  reason?: 'slice-spent' | 'flag-off';
  calls: number;
}

export function createInitiativeSlice(options: {
  pool: Pool | Rows;
  ownerId: string;
  dailyCalls?: number;
  timeZone?: string;
  enabled?: () => boolean;
}) {
  const { pool, ownerId } = options;
  const dailyCalls = options.dailyCalls ?? dailyCallSlice;
  const enabled = options.enabled ?? (() => initiativeEnabled());
  let initialized: Promise<unknown> | undefined;
  const ready = async () => {
    // A test double has no transaction support, so the table setup is skipped there.
    if (!(pool as Pool).connect) return;
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'initiative-calls');
      await client.query(schema);
      await client.query(
        'CREATE INDEX IF NOT EXISTS initiative_calls_day ON initiative_calls(owner_id, ts DESC)',
      );
    }, pool as Pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  };
  return {
    ready,
    /** Whether one more initiative call may be spent today, and how many already were. */
    async admit(): Promise<SliceDecision> {
      if (!enabled()) return { ok: false, reason: 'flag-off', calls: 0 };
      await ready();
      const inserted = await pool.query(admitSql, [ownerId, dailyCalls, options.timeZone ?? null]);
      const spent = await pool.query(spentSql, [ownerId, options.timeZone ?? null]);
      const calls = Number((spent.rows[0]?.calls as number | undefined) ?? 0);
      return inserted.rows.length
        ? { ok: true, calls }
        : { ok: false, reason: 'slice-spent', calls };
    },
    async spent(): Promise<number> {
      await ready();
      const spent = await pool.query(spentSql, [ownerId, options.timeZone ?? null]);
      return Number((spent.rows[0]?.calls as number | undefined) ?? 0);
    },
  };
}

export type InitiativeSlice = ReturnType<typeof createInitiativeSlice>;
