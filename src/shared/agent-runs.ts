/**
 * One run of an internal agent, as evidence. A record is only worth reading if it carries a
 * claim that can be checked against the world (a number or an id) and the hash of the inputs
 * it was computed from; a verdict with neither is a signature, not a witness.
 */
export type AgentVerdict = 'pass' | 'fail' | 'blocked' | 'abstain';

export interface AgentRunCost {
  /** Model requests the run made. Zero for a run that only read files. */
  requests: number;
  /** Tokens those requests carried, as the provider reported them. */
  tokens: number;
  /** Wall clock the run took, so a watcher that costs more than it finds can be seen. */
  runtimeMs: number;
}

export interface AgentRunRecord {
  agent: string;
  commitSha: string | null;
  inputsHash: string;
  verdict: AgentVerdict;
  claims: Record<string, unknown>;
  evidence: Record<string, unknown>;
  /** What the run could not read. A record with anything here never reads as a pass. */
  missing: string[];
  cost: AgentRunCost;
  startedAt: string;
  finishedAt: string;
}

const verdicts: AgentVerdict[] = ['pass', 'fail', 'blocked', 'abstain'];

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A claim counts only when it is a number, a non-empty string, or an array of them. */
function falsifiable(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0 && value.every((item) => falsifiable(item));
  return false;
}

/** Everything wrong with a record. An empty list means the record can be read as evidence. */
export function agentRunProblems(record: Partial<AgentRunRecord> | null | undefined): string[] {
  const problems: string[] = [];
  if (!record || typeof record !== 'object') return ['not a record'];
  if (typeof record.agent !== 'string' || !record.agent.trim()) problems.push('no agent name');
  if (typeof record.inputsHash !== 'string' || record.inputsHash.trim().length < 8)
    problems.push('no input hash');
  if (!verdicts.includes(record.verdict as AgentVerdict)) problems.push('no valid verdict');
  if (!record.claims || typeof record.claims !== 'object') problems.push('no claims');
  if (!record.evidence || typeof record.evidence !== 'object') problems.push('no evidence');
  if (!Array.isArray(record.missing)) problems.push('missing list is not a list');
  const cost = record.cost;
  if (!cost || !isCount(cost.requests) || !isCount(cost.tokens) || !isCount(cost.runtimeMs))
    problems.push('cost is not three counts');
  for (const field of ['startedAt', 'finishedAt'] as const)
    if (typeof record[field] !== 'string' || !record[field]) problems.push(`no ${field}`);
  if (record.verdict === 'pass') {
    if (!record.claims || !Object.values(record.claims).some((value) => falsifiable(value)))
      problems.push('a pass with no falsifiable claim');
    if (Array.isArray(record.missing) && record.missing.length > 0)
      problems.push('a pass while inputs were missing');
  }
  return problems;
}

export function isAgentRunRecord(value: unknown): value is AgentRunRecord {
  return agentRunProblems(value as Partial<AgentRunRecord>).length === 0;
}
