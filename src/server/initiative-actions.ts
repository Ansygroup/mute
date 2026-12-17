import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

/*
 * C1: what an initiative action expected to be true when it finished, written before it starts.
 *
 * The point of this table is the order of two facts. `expected` is what the action says the world
 * will look like if it worked; `started_at` is when it began. A row that can acquire its expectation
 * after it ran is a row that can be made to look right in hindsight, so the guarantee is in the
 * database and not in the caller: `expected` is NOT NULL at insert, and a trigger refuses any later
 * change to it. No code path can fill it in afterwards, including a migration written by hand.
 *
 * Nothing calls this yet. The action runner that will use it is C2's work; this is the record it must
 * write first.
 */

export type InitiativeActionVerdict = 'confirmed' | 'contradicted' | 'unknown';

export interface InitiativeAction {
  id: string;
  candidateId: string | null;
  watcher: string;
  key: string;
  action: string;
  expected: unknown;
  startedAt: string;
  verdict: InitiativeActionVerdict | null;
  checkedAt: string | null;
  evidence: unknown;
}

/** The table, and the trigger that freezes `expected` once the row exists. */
export const initiativeActionsSchema = `
  CREATE TABLE IF NOT EXISTS initiative_actions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL,
    candidate_id uuid,
    watcher text NOT NULL,
    key text NOT NULL,
    action text NOT NULL,
    expected jsonb NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    verdict text CHECK (verdict IN ('confirmed','contradicted','unknown')),
    checked_at timestamptz,
    evidence jsonb NOT NULL DEFAULT '{}'::jsonb
  )`;

export const initiativeActionsTrigger = `
  CREATE OR REPLACE FUNCTION initiative_actions_expected_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.expected IS DISTINCT FROM OLD.expected THEN
      RAISE EXCEPTION 'an action cannot acquire or change its expectation after it started';
    END IF;
    RETURN NEW;
  END $$;
  DROP TRIGGER IF EXISTS initiative_actions_expected_frozen ON initiative_actions;
  CREATE TRIGGER initiative_actions_expected_frozen
    BEFORE UPDATE ON initiative_actions
    FOR EACH ROW EXECUTE FUNCTION initiative_actions_expected_frozen()`;

/** The one statement that starts an action: the expectation is part of the insert or there is none. */
export const startActionSql = `
  INSERT INTO initiative_actions(owner_id,candidate_id,watcher,key,action,expected)
  VALUES($1,$2,$3,$4,$5,$6::jsonb)
  RETURNING id, candidate_id, watcher, key, action, expected, started_at`;

/** A verdict is a reading of the world, never an edit of what was expected. */
export const recordVerdictSql = `
  UPDATE initiative_actions
     SET verdict=$2, checked_at=now(), evidence=$3::jsonb
   WHERE id=$1 AND owner_id=$4
   RETURNING id, verdict, checked_at`;

/** The parameters of the start statement, built here so a test can read them without a database. */
export function startActionValues(
  ownerId: string,
  input: {
    watcher: string;
    key: string;
    action: string;
    expected: unknown;
    candidateId?: string | null;
  },
): unknown[] {
  return [
    ownerId,
    input.candidateId ?? null,
    input.watcher,
    input.key,
    input.action,
    JSON.stringify(input.expected ?? {}),
  ];
}

type Rows = {
  query(text: string, values: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

const toAction = (row: Record<string, unknown>): InitiativeAction => ({
  id: String(row.id),
  candidateId: row.candidate_id ? String(row.candidate_id) : null,
  watcher: String(row.watcher),
  key: String(row.key),
  action: String(row.action),
  expected: row.expected,
  startedAt: row.started_at instanceof Date ? row.started_at.toISOString() : String(row.started_at),
  verdict: (row.verdict as InitiativeActionVerdict | null) ?? null,
  checkedAt: row.checked_at instanceof Date ? row.checked_at.toISOString() : null,
  evidence: row.evidence ?? {},
});

export function createInitiativeActions(options: { pool: Pool; ownerId: string }) {
  const { pool, ownerId } = options;
  let initialized: Promise<unknown> | undefined;

  const ready = async () => {
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'initiative-actions');
      await client.query(initiativeActionsSchema);
      await client.query(initiativeActionsTrigger);
      await client.query(
        'CREATE INDEX IF NOT EXISTS initiative_actions_owner ON initiative_actions(owner_id, started_at DESC)',
      );
    }, pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  };

  return {
    ready,
    /** Starts an action and its expectation together, or starts nothing. */
    async start(input: {
      watcher: string;
      key: string;
      action: string;
      expected: unknown;
      candidateId?: string | null;
    }): Promise<InitiativeAction> {
      await ready();
      const { rows } = await pool.query(startActionSql, startActionValues(ownerId, input));
      return toAction(rows[0]!);
    },
    async recordVerdict(
      id: string,
      verdict: InitiativeActionVerdict,
      evidence: unknown,
    ): Promise<InitiativeAction | undefined> {
      await ready();
      const { rows } = await pool.query(recordVerdictSql, [
        id,
        verdict,
        JSON.stringify(evidence ?? {}),
        ownerId,
      ]);
      return rows[0]
        ? toAction({ ...rows[0], watcher: '', key: '', action: '', expected: {} })
        : undefined;
    },
    async list(): Promise<InitiativeAction[]> {
      await ready();
      const { rows } = await pool.query(
        `SELECT id, candidate_id, watcher, key, action, expected, started_at, verdict, checked_at, evidence
           FROM initiative_actions WHERE owner_id=$1 ORDER BY started_at DESC LIMIT 200`,
        [ownerId],
      );
      return rows.map(toAction);
    },
  };
}

export type InitiativeActions = ReturnType<typeof createInitiativeActions>;

export type { Rows as InitiativeActionRows };
