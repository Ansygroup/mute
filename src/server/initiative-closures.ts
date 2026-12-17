import { createHash } from 'node:crypto';
import type { Pool } from 'pg';

/*
 * C4: an owner's dismissal, kept in the one table that already stores dismissals.
 *
 * `proactive_closures` already answers "the owner said no to this matter, and here is what it looked
 * like when he did" - identity, matter key, state, the primary record and the sources with their
 * versions. An initiative candidate is the same question with a different noun, so it is stored there
 * rather than in a second table that would need its own dismissal path, its own cleanup and its own
 * meaning of "changed".
 *
 * The reopen rule is copied from proactivity's own, not reinvented: a dismissed matter comes back
 * only when the evidence behind it changed. Same version, silence; new version, the matter is live
 * again. `evidenceVersion` is what makes "changed" a value instead of an opinion.
 */

export interface ClosureFinding {
  watcher: string;
  key: string;
  evidence: unknown;
}

/** The identity a candidate's dismissal is stored under. */
export const candidateIdentity = (finding: { watcher: string; key: string }): string =>
  `initiative:${finding.watcher}:${finding.key}`;

/** A stable fingerprint of the evidence, so "changed" is a comparison and not a judgement. */
export function evidenceVersion(evidence: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, canonical(item)]),
      );
    return value;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(evidence ?? null)))
    .digest('hex')
    .slice(0, 16);
}

export interface Closure {
  state: string;
  version: string | null;
}

/**
 * Whether a candidate may be reported at all.
 *
 * No closure means yes. A dismissal with the same evidence means no: the owner has already answered
 * this exact thing. A dismissal with different evidence means yes, because the thing he dismissed is
 * not the thing that is there now.
 */
export function closureAllowsReport(closure: Closure | null, version: string): boolean {
  if (!closure) return true;
  if (closure.state !== 'dismissed' && closure.state !== 'resolved') return true;
  return closure.version !== version;
}

export const dismissSql = `
  INSERT INTO proactive_closures(owner_id,identity,state,matter_key,primary_record,sources,updated_at)
  VALUES($1,$2,'dismissed',$3,$4::jsonb,$5::jsonb,now())
  ON CONFLICT(owner_id,identity) DO UPDATE
    SET state='dismissed', matter_key=EXCLUDED.matter_key,
        primary_record=EXCLUDED.primary_record, sources=EXCLUDED.sources, updated_at=now()`;

export const closureSql = `
  SELECT state, sources FROM proactive_closures WHERE owner_id=$1 AND identity=$2`;

type Rows = {
  query(text: string, values: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

const versionOf = (row: Record<string, unknown>): string | null => {
  const sources = Array.isArray(row.sources) ? row.sources : [];
  const first = sources[0] as { version?: unknown } | undefined;
  return typeof first?.version === 'string' ? first.version : null;
};

export function createInitiativeClosures(options: { pool: Pool | Rows; ownerId: string }) {
  const { pool, ownerId } = options;
  const closure = async (finding: { watcher: string; key: string }): Promise<Closure | null> => {
    const { rows } = await pool.query(closureSql, [ownerId, candidateIdentity(finding)]);
    const row = rows[0];
    return row ? { state: String(row.state), version: versionOf(row) } : null;
  };
  return {
    /** Records the owner's dismissal of this candidate, with the evidence he saw. */
    async dismiss(finding: ClosureFinding): Promise<void> {
      const version = evidenceVersion(finding.evidence);
      await pool.query(dismissSql, [
        ownerId,
        candidateIdentity(finding),
        finding.key,
        JSON.stringify({ watcher: finding.watcher, key: finding.key }),
        JSON.stringify([{ sourceId: 'initiative', id: candidateIdentity(finding), version }]),
      ]);
    },
    closure,
    /** Whether this candidate may be reported, given what the owner already dismissed. */
    async allows(finding: ClosureFinding): Promise<boolean> {
      return closureAllowsReport(await closure(finding), evidenceVersion(finding.evidence));
    },
  };
}

export type InitiativeClosures = ReturnType<typeof createInitiativeClosures>;
