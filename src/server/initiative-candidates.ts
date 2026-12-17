import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

// What the initiative layer noticed, written before it decides anything.
// A finding is keyed by the watcher and what it is about.
// The same thing seen again moves last_seen instead of piling up rows, and two things stay two.
export type Candidate = {
  id: string;
  watcher: string;
  key: string;
  firstSeen: string;
  lastSeen: string;
  evidence: unknown;
  state: string;
};

export function createInitiativeCandidates(options: { pool: Pool; ownerId: string }) {
  const { pool, ownerId } = options;

  async function initialize() {
    await transaction(async (client) => {
      await lockSetup(client, 'initiative-candidates-schema');
      await client.query(`CREATE TABLE IF NOT EXISTS initiative_candidates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id text NOT NULL,
        watcher text NOT NULL,
        key text NOT NULL,
        first_seen timestamptz NOT NULL DEFAULT now(),
        last_seen timestamptz NOT NULL DEFAULT now(),
        evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
        state text NOT NULL DEFAULT 'open',
        UNIQUE (owner_id, watcher, key))`);
    }, pool);
  }

  async function record(finding: { watcher: string; key: string; evidence: unknown }) {
    const row = (
      await pool.query(
        `INSERT INTO initiative_candidates(owner_id,watcher,key,evidence)
         VALUES($1,$2,$3,$4::jsonb)
         ON CONFLICT (owner_id,watcher,key) DO UPDATE
           SET last_seen=now(), evidence=EXCLUDED.evidence
         RETURNING id, watcher, key, first_seen, last_seen, evidence, state`,
        [ownerId, finding.watcher, finding.key, JSON.stringify(finding.evidence ?? {})],
      )
    ).rows[0];
    return toCandidate(row);
  }

  /**
   * Puts a candidate back to open. A contradicted check is the one caller: the condition it
   * reported is still true, so the matter is live again whether or not it was closed meanwhile.
   */
  async function reopen(finding: { watcher: string; key: string }): Promise<boolean> {
    const result = await pool.query(
      `UPDATE initiative_candidates SET state='open', last_seen=now()
        WHERE owner_id=$1 AND watcher=$2 AND key=$3 AND state<>'open'`,
      [ownerId, finding.watcher, finding.key],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async function list(): Promise<Candidate[]> {
    const rows = (
      await pool.query(
        `SELECT id, watcher, key, first_seen, last_seen, evidence, state
         FROM initiative_candidates WHERE owner_id=$1 ORDER BY last_seen DESC`,
        [ownerId],
      )
    ).rows;
    return rows.map(toCandidate);
  }

  return { initialize, record, reopen, list };
}

function toCandidate(row: Record<string, unknown>): Candidate {
  return {
    id: String(row.id),
    watcher: String(row.watcher),
    key: String(row.key),
    firstSeen: new Date(row.first_seen as string).toISOString(),
    lastSeen: new Date(row.last_seen as string).toISOString(),
    evidence: row.evidence,
    state: String(row.state),
  };
}
