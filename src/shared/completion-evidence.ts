import { createHash } from 'node:crypto';
import { argsDigest, canonicalArgs } from './args-digest.ts';

/*
 * No completion without evidence.
 *
 * A task is a list of explicit requirements. A requirement closes only by citing an
 * Observation recorded during the run, and the citation is checked, not trusted:
 * The observation must exist, must belong to that requirement, must be fresh, and
 * Must not be contradicted by another fresh observation. Anything else is a named
 * State the owner can see, never a silent "done".
 *
 * Approvals bind to the exact call and to the observation (id and version) the
 * Owner saw. If the world moved since the card, the approval is void, and an
 * Approval spends exactly once.
 *
 * Every decision, refusals included, can be appended to a hash-chained log so a
 * Later reader can tell whether a line was removed or rewritten.
 *
 * Pure and provider-free: time is injected, nothing here reads a clock, a file,
 * Or a network. Wiring this into a turn is a separate, reviewed step.
 */

export interface Requirement {
  id: string;
  description: string;
  /** Closing this requirement also needs an approval bound to the cited observation. */
  needsApproval?: boolean;
}

export interface Observation {
  id: string;
  requirementId: string;
  /** Bumps whenever the observed target changes; approvals pin the version they saw. */
  version: number;
  /** Epoch milliseconds, supplied by the caller that recorded it. */
  observedAt: number;
  verdict: 'supports' | 'contradicts';
  /** Where it came from, e.g. a tool name. Free text, shown to the owner as-is. */
  source: string;
}

export interface Citation {
  requirementId: string;
  observationId: string;
}

export interface ApprovalGrant {
  id: string;
  /** Digest of the exact call that was approved; see argsDigest. */
  callDigest: string;
  observationId: string;
  observationVersion: number;
  used: boolean;
}

export type RequirementStatus =
  'satisfied' | 'missing' | 'stale' | 'conflict' | 'awaiting-approval';

export interface RequirementResult {
  id: string;
  status: RequirementStatus;
  reasons: string[];
}

export type CompletionState = 'READY' | 'NEEDS_EVIDENCE' | 'CONFLICT' | 'APPROVAL_REQUIRED';

export interface CompletionDecision {
  state: CompletionState;
  requirements: RequirementResult[];
  /** Deterministic hash of requirements, citations and cited observation versions. */
  proofHash: string;
}

export interface CompletionInput {
  requirements: Requirement[];
  observations: Observation[];
  citations: Citation[];
  approvals?: ApprovalGrant[];
  /**
   * The exact call being completed. An approval-gated requirement only closes
   * when an unused grant's callDigest matches this call; omitting it fails
   * closed (awaiting-approval), never READY on observation binding alone.
   */
  call?: unknown;
  /** Epoch milliseconds "now", injected so decisions are reproducible. */
  now: number;
  /** Observations older than this do not close anything. Omit for no age limit. */
  maxAgeMs?: number;
}

function isFresh(observation: Observation, now: number, maxAgeMs: number | undefined): boolean {
  if (observation.observedAt > now) return false;
  return maxAgeMs === undefined || now - observation.observedAt <= maxAgeMs;
}

export function evaluateCompletion(input: CompletionInput): CompletionDecision {
  const byId = new Map(input.observations.map((observation) => [observation.id, observation]));
  const results: RequirementResult[] = input.requirements.map((requirement) => {
    const reasons: string[] = [];
    const cited = input.citations
      .filter((citation) => citation.requirementId === requirement.id)
      .map((citation) => byId.get(citation.observationId))
      .filter((observation) => observation !== undefined);

    const foreign = cited.filter((observation) => observation.requirementId !== requirement.id);
    for (const observation of foreign) {
      reasons.push(
        `observation ${observation.id} is about ${observation.requirementId}, not ${requirement.id}`,
      );
    }
    const own = cited.filter((observation) => observation.requirementId === requirement.id);
    const fresh = own.filter((observation) => isFresh(observation, input.now, input.maxAgeMs));
    const supporting = fresh.filter((observation) => observation.verdict === 'supports');

    // A fresh contradiction counts even when nobody cited it: hiding it is the failure mode.
    const contradictions = input.observations.filter(
      (observation) =>
        observation.requirementId === requirement.id &&
        observation.verdict === 'contradicts' &&
        isFresh(observation, input.now, input.maxAgeMs),
    );
    if (contradictions.length > 0) {
      for (const observation of contradictions) {
        reasons.push(`observation ${observation.id} from ${observation.source} contradicts it`);
      }
      return { id: requirement.id, status: 'conflict', reasons };
    }

    if (supporting.length === 0) {
      if (own.length > 0 && fresh.length === 0) {
        reasons.push('every cited observation is stale or dated in the future');
        return { id: requirement.id, status: 'stale', reasons };
      }
      reasons.push('no fresh supporting observation is cited');
      return { id: requirement.id, status: 'missing', reasons };
    }

    if (requirement.needsApproval) {
      const approved =
        input.call !== undefined &&
        (input.approvals ?? []).some(
          (grant) =>
            !grant.used &&
            grant.callDigest === argsDigest(input.call) &&
            supporting.some(
              (observation) =>
                grant.observationId === observation.id &&
                grant.observationVersion === observation.version,
            ),
        );
      if (!approved) {
        reasons.push(
          'no unused approval is bound to this exact call and a cited observation version',
        );
        return { id: requirement.id, status: 'awaiting-approval', reasons };
      }
    }

    return { id: requirement.id, status: 'satisfied', reasons };
  });

  // An empty requirement list proves nothing: never READY by vacuity.
  const state: CompletionState =
    results.length === 0
      ? 'NEEDS_EVIDENCE'
      : results.some((result) => result.status === 'conflict')
        ? 'CONFLICT'
        : results.some((result) => result.status === 'missing' || result.status === 'stale')
          ? 'NEEDS_EVIDENCE'
          : results.some((result) => result.status === 'awaiting-approval')
            ? 'APPROVAL_REQUIRED'
            : 'READY';

  const proofHash = argsDigest({
    requirements: input.requirements.map((requirement) => requirement.id),
    citations: input.citations.map((citation) => {
      const observation = byId.get(citation.observationId);
      return {
        requirementId: citation.requirementId,
        observationId: citation.observationId,
        version: observation?.version ?? null,
      };
    }),
    callDigest: input.call === undefined ? null : argsDigest(input.call),
    state,
  });

  return { state, requirements: results, proofHash };
}

export type ApprovalCheck =
  { ok: true } | { ok: false; reason: 'already-used' | 'call-changed' | 'observation-changed' };

/** An approval covers the exact call and the exact observation version that were shown. */
export function checkApproval(
  grant: ApprovalGrant,
  call: unknown,
  observation: Observation,
): ApprovalCheck {
  if (grant.used) return { ok: false, reason: 'already-used' };
  if (grant.callDigest !== argsDigest(call)) return { ok: false, reason: 'call-changed' };
  if (grant.observationId !== observation.id || grant.observationVersion !== observation.version) {
    return { ok: false, reason: 'observation-changed' };
  }
  return { ok: true };
}

/** Spends the grant once. Returns the spent grant, or the refusal reason; never mutates. */
export function consumeApproval(
  grant: ApprovalGrant,
  call: unknown,
  observation: Observation,
): { grant: ApprovalGrant } | { refused: ApprovalCheck & { ok: false } } {
  const check = checkApproval(grant, call, observation);
  if (!check.ok) return { refused: check };
  return { grant: { ...grant, used: true } };
}

export interface LogEntry {
  seq: number;
  /** Epoch milliseconds, injected by the caller. */
  at: number;
  kind: 'decision' | 'refusal' | 'approval';
  summary: string;
  proofHash?: string;
  prevHash: string;
  hash: string;
}

const GENESIS = '0'.repeat(64);

function entryHash(entry: Omit<LogEntry, 'hash'>): string {
  return createHash('sha256').update(canonicalArgs(entry)).digest('hex');
}

/** Appends one entry, refusals included, chained to the previous entry's hash. */
export function appendLog(
  entries: readonly LogEntry[],
  next: { at: number; kind: LogEntry['kind']; summary: string; proofHash?: string },
): LogEntry[] {
  const prevHash = entries.length === 0 ? GENESIS : entries[entries.length - 1].hash;
  const draft: Omit<LogEntry, 'hash'> = {
    seq: entries.length,
    at: next.at,
    kind: next.kind,
    summary: next.summary,
    ...(next.proofHash === undefined ? {} : { proofHash: next.proofHash }),
    prevHash,
  };
  return [...entries, { ...draft, hash: entryHash(draft) }];
}

/** True only if sequence, links and hashes all still agree, line by line. */
export function verifyLog(entries: readonly LogEntry[]): boolean {
  let prevHash = GENESIS;
  for (const [index, entry] of entries.entries()) {
    if (entry.seq !== index || entry.prevHash !== prevHash) return false;
    const { hash, ...rest } = entry;
    if (entryHash(rest) !== hash) return false;
    prevHash = hash;
  }
  return true;
}
