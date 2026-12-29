// Structured delegate receipts: a child returns a checkable record, never an
// essay the parent must trust. The child proposes findings and artifacts; the
// server mints ids, counts budget and validates that every evidence reference
// resolves. Soft refusal is a status, not prose and not an exception. An
// invalid receipt becomes a typed failure; raw child output is quarantined by
// the caller as an artifact. Pure module, written from scratch.

import type { BudgetSpent, EffortTier } from './budget.ts';

export type DelegateStatus =
  'done' | 'partial' | 'blocked' | 'refused' | 'failed' | 'budget_exhausted';

export interface DelegateReceipt {
  schema: 'mute.delegate-receipt/1';
  receiptId: string;
  parentTurnId: string;
  delegateId: string;
  taskHash: string;
  effort: EffortTier;
  status: DelegateStatus;
  /** Human line, at most 500 chars. Display only, never the payload. */
  summary: string;
  findings: Array<{ claim: string; evidenceRef: string }>;
  artifacts: Array<{ id: string; kind: string; path?: string; sha256?: string; bytes?: number }>;
  /** Server-counted spend, never the child's self-report. */
  budgetSpent: BudgetSpent;
  approvalsUsed: string[];
  openQuestions: string[];
  refusal?: { reasonCode: string; detail: string };
  startedAt: string;
  endedAt: string;
  /** What really ran, including any provider-side reroute. */
  actualModel: { provider: string; model: string };
}

const statuses: ReadonlySet<string> = new Set([
  'done',
  'partial',
  'blocked',
  'refused',
  'failed',
  'budget_exhausted',
]);
const efforts: ReadonlySet<string> = new Set(['lookup', 'standard', 'deep']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

export type ReceiptVerdict =
  | { ok: true; receipt: DelegateReceipt }
  | { ok: false; reasonCode: 'invalid_receipt'; problems: string[] };

/** Validate a proposed receipt against the references the server knows.
 *  `knownRefs` holds every ledger/artifact id an evidenceRef may point at. */
export function validateDelegateReceipt(
  input: unknown,
  knownRefs: ReadonlySet<string>,
): ReceiptVerdict {
  const problems: string[] = [];
  if (!isRecord(input))
    return { ok: false, reasonCode: 'invalid_receipt', problems: ['not an object'] };
  if (input.schema !== 'mute.delegate-receipt/1') problems.push('schema');
  for (const field of [
    'receiptId',
    'parentTurnId',
    'delegateId',
    'taskHash',
    'startedAt',
    'endedAt',
  ])
    if (typeof input[field] !== 'string' || !input[field]) problems.push(field);
  if (typeof input.status !== 'string' || !statuses.has(input.status)) problems.push('status');
  if (typeof input.effort !== 'string' || !efforts.has(input.effort)) problems.push('effort');
  if (typeof input.summary !== 'string' || input.summary.length > 500) problems.push('summary');
  if (!Array.isArray(input.findings)) problems.push('findings');
  else
    for (const finding of input.findings) {
      if (
        !isRecord(finding) ||
        typeof finding.claim !== 'string' ||
        typeof finding.evidenceRef !== 'string'
      )
        problems.push('finding shape');
      else if (!knownRefs.has(finding.evidenceRef))
        problems.push(`dangling evidenceRef ${finding.evidenceRef}`);
    }
  if (!Array.isArray(input.artifacts)) problems.push('artifacts');
  else
    for (const artifact of input.artifacts) {
      if (
        !isRecord(artifact) ||
        typeof artifact.id !== 'string' ||
        typeof artifact.kind !== 'string'
      )
        problems.push('artifact shape');
      else if (!knownRefs.has(artifact.id)) problems.push(`dangling artifact ${artifact.id}`);
    }
  if (!isStringArray(input.approvalsUsed)) problems.push('approvalsUsed');
  if (!isStringArray(input.openQuestions)) problems.push('openQuestions');
  if (input.status === 'refused') {
    if (
      !isRecord(input.refusal) ||
      typeof input.refusal.reasonCode !== 'string' ||
      !input.refusal.reasonCode
    )
      problems.push('refusal.reasonCode required when refused');
  }
  if (
    !isRecord(input.actualModel) ||
    typeof input.actualModel.provider !== 'string' ||
    typeof input.actualModel.model !== 'string'
  )
    problems.push('actualModel');
  if (!isRecord(input.budgetSpent)) problems.push('budgetSpent');
  if (problems.length) return { ok: false, reasonCode: 'invalid_receipt', problems };
  return { ok: true, receipt: input as unknown as DelegateReceipt };
}

/** The typed failure a parent receives instead of unverifiable prose. */
export function invalidReceiptFailure(
  base: Omit<DelegateReceipt, 'status' | 'refusal' | 'findings'>,
  problems: string[],
): DelegateReceipt {
  return {
    ...base,
    status: 'failed',
    findings: [],
    refusal: { reasonCode: 'invalid_receipt', detail: problems.join('; ') },
  };
}
