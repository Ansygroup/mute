// Step ledger: the user-visible record of what a run actually did, in
// order, so "show me" renders facts instead of a summary invented after
// the fact. Pure logic, no I/O and no rendering: the caller owns
// persistence, and whoever owns the UI renders these steps. A step is
// only "done" with evidence attached; a failed or blocked step is never
// rewritten into a success — a retry is a new step that points back.

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'blocked' | 'skipped';

export interface LedgerStep {
  id: string;
  seq: number;
  title: string;
  status: StepStatus;
  parentId: string | null;
  retryOf: string | null;
  startedAt: number | null;
  endedAt: number | null;
  /** Evidence for done, the reason for failed/blocked/skipped. */
  note: string | null;
}

export interface StepLedger {
  runId: string;
  createdAt: number;
  updatedAt: number;
  steps: LedgerStep[];
}

const TERMINAL: StepStatus[] = ['done', 'failed', 'skipped'];
const MAX_TITLE = 200;

export function createLedger(runId: string, now: number): StepLedger {
  if (!runId.trim()) throw new Error('run id is required');
  return { runId, createdAt: now, updatedAt: now, steps: [] };
}

function cleanTitle(title: string): string {
  const text = title.trim();
  if (!text) throw new Error('step title is required');
  if (text.length > MAX_TITLE) throw new Error(`step title exceeds ${MAX_TITLE} characters`);
  return text;
}

function findStep(ledger: StepLedger, id: string): LedgerStep {
  const step = ledger.steps.find((s) => s.id === id);
  if (!step) throw new Error(`unknown step: ${id}`);
  return step;
}

function replace(ledger: StepLedger, next: LedgerStep, now: number): StepLedger {
  return {
    ...ledger,
    updatedAt: now,
    steps: ledger.steps.map((s) => (s.id === next.id ? next : s)),
  };
}

/**
 * Append a pending step. Re-adding the same id with the same title is an
 * idempotent no-op (agent retries must not duplicate history); the same
 * id with a different title is a conflict and is refused.
 */
export function addStep(
  ledger: StepLedger,
  input: { id: string; title: string; parentId?: string | null },
  now: number,
): StepLedger {
  if (!input.id.trim()) throw new Error('step id is required');
  const title = cleanTitle(input.title);
  const existing = ledger.steps.find((s) => s.id === input.id);
  if (existing) {
    if (existing.title !== title) throw new Error(`step id conflict: ${input.id}`);
    return ledger;
  }
  const parentId = input.parentId ?? null;
  if (parentId !== null) findStep(ledger, parentId);
  const seq = ledger.steps.length === 0 ? 1 : ledger.steps[ledger.steps.length - 1].seq + 1;
  const step: LedgerStep = {
    id: input.id,
    seq,
    title,
    status: 'pending',
    parentId,
    retryOf: null,
    startedAt: null,
    endedAt: null,
    note: null,
  };
  return { ...ledger, updatedAt: now, steps: [...ledger.steps, step] };
}

/** Parallel steps may run at once (sub-agents); a blocked step may resume. */
export function startStep(ledger: StepLedger, id: string, now: number): StepLedger {
  const step = findStep(ledger, id);
  if (step.status !== 'pending' && step.status !== 'blocked')
    throw new Error(`cannot start a ${step.status} step`);
  return replace(
    ledger,
    { ...step, status: 'running', startedAt: step.startedAt ?? now, note: null },
    now,
  );
}

/** Done requires evidence of the outcome; it is never a bare claim. */
export function completeStep(
  ledger: StepLedger,
  id: string,
  evidence: string,
  now: number,
): StepLedger {
  const step = findStep(ledger, id);
  if (TERMINAL.includes(step.status)) throw new Error(`step is already ${step.status}`);
  const text = evidence.trim();
  if (!text) throw new Error('completion evidence is required');
  return replace(
    ledger,
    {
      ...step,
      status: 'done',
      startedAt: step.startedAt ?? now,
      endedAt: now,
      note: text,
    },
    now,
  );
}

function closeWithReason(
  ledger: StepLedger,
  id: string,
  status: 'failed' | 'blocked' | 'skipped',
  reason: string,
  now: number,
): StepLedger {
  const step = findStep(ledger, id);
  if (TERMINAL.includes(step.status)) throw new Error(`step is already ${step.status}`);
  const text = reason.trim();
  if (!text) throw new Error(`a reason is required to mark a step ${status}`);
  return replace(
    ledger,
    {
      ...step,
      status,
      endedAt: status === 'blocked' ? null : now,
      note: text,
    },
    now,
  );
}

export function failStep(ledger: StepLedger, id: string, reason: string, now: number): StepLedger {
  return closeWithReason(ledger, id, 'failed', reason, now);
}

export function blockStep(ledger: StepLedger, id: string, reason: string, now: number): StepLedger {
  return closeWithReason(ledger, id, 'blocked', reason, now);
}

export function skipStep(ledger: StepLedger, id: string, reason: string, now: number): StepLedger {
  return closeWithReason(ledger, id, 'skipped', reason, now);
}

/**
 * Retrying never rewrites history: the failed/blocked step stays as it
 * was and a new pending step, linked by retryOf, carries the next try.
 */
export function retryStep(
  ledger: StepLedger,
  id: string,
  newId: string,
  now: number,
): StepLedger {
  const step = findStep(ledger, id);
  if (step.status !== 'failed' && step.status !== 'blocked')
    throw new Error(`only a failed or blocked step can be retried, not ${step.status}`);
  const added = addStep(ledger, { id: newId, title: step.title, parentId: step.parentId }, now);
  if (added === ledger) throw new Error(`step id conflict: ${newId}`);
  const fresh = findStep(added, newId);
  return replace(added, { ...fresh, retryOf: id }, now);
}

/** Steps after a sequence number, for incremental "show me" updates. */
export function stepsSince(ledger: StepLedger, seq: number): LedgerStep[] {
  return ledger.steps.filter((s) => s.seq > seq);
}

export interface LedgerSummary {
  total: number;
  counts: Record<StepStatus, number>;
  running: string[];
  /** True only when every step reached a terminal state. */
  finished: boolean;
  hasFailures: boolean;
  durationMs: number | null;
}

export function summarizeLedger(ledger: StepLedger): LedgerSummary {
  const counts: Record<StepStatus, number> = {
    pending: 0,
    running: 0,
    done: 0,
    failed: 0,
    blocked: 0,
    skipped: 0,
  };
  for (const step of ledger.steps) counts[step.status] += 1;
  const starts = ledger.steps.map((s) => s.startedAt).filter((t): t is number => t !== null);
  const ends = ledger.steps.map((s) => s.endedAt).filter((t): t is number => t !== null);
  return {
    total: ledger.steps.length,
    counts,
    running: ledger.steps.filter((s) => s.status === 'running').map((s) => s.id),
    finished:
      ledger.steps.length > 0 && ledger.steps.every((s) => TERMINAL.includes(s.status)),
    hasFailures: counts.failed > 0,
    durationMs:
      starts.length > 0 && ends.length > 0 ? Math.max(...ends) - Math.min(...starts) : null,
  };
}
