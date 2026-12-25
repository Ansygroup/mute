// Commitment tracking: concrete plans the owner cares about beyond one
// conversation (reservations, deliveries, reminders, trips, projects).
// Pure logic, no I/O: the caller owns persistence. Logging progress never
// closes an item; only resolve() with evidence does, and reopening is an
// explicit owner decision, never a side effect.

export type CommitmentKind = 'reservation' | 'delivery' | 'reminder' | 'trip' | 'project' | 'other';
export type CommitmentStatus = 'open' | 'resolved' | 'cancelled';

export interface Commitment {
  id: string;
  kind: CommitmentKind;
  title: string;
  status: CommitmentStatus;
  dueAt: number | null;
  createdAt: number;
  updatedAt: number;
  log: { at: number; note: string }[];
  resolution: { at: number; evidence: string } | null;
}

const KINDS: CommitmentKind[] = ['reservation', 'delivery', 'reminder', 'trip', 'project', 'other'];

export function createCommitment(
  input: { id: string; kind: string; title: string; dueAt?: number | null },
  now: number,
): Commitment {
  const title = input.title.trim();
  if (!input.id.trim()) throw new Error('commitment id is required');
  if (!title) throw new Error('commitment title is required');
  if (!KINDS.includes(input.kind as CommitmentKind))
    throw new Error(`unknown commitment kind: ${input.kind}`);
  if (input.dueAt != null && !Number.isFinite(input.dueAt))
    throw new Error('dueAt must be a finite timestamp or null');
  return {
    id: input.id,
    kind: input.kind as CommitmentKind,
    title,
    status: 'open',
    dueAt: input.dueAt ?? null,
    createdAt: now,
    updatedAt: now,
    log: [],
    resolution: null,
  };
}

/** Progress is recorded, never treated as completion. */
export function logProgress(item: Commitment, note: string, now: number): Commitment {
  if (item.status !== 'open') throw new Error(`cannot log progress on a ${item.status} commitment`);
  const text = note.trim();
  if (!text) throw new Error('progress note is required');
  return { ...item, updatedAt: now, log: [...item.log, { at: now, note: text }] };
}

/** Closing requires evidence of the outcome (delivered, cancelled, done). */
export function resolveCommitment(
  item: Commitment,
  outcome: 'resolved' | 'cancelled',
  evidence: string,
  now: number,
): Commitment {
  if (item.status !== 'open') throw new Error(`commitment is already ${item.status}`);
  const text = evidence.trim();
  if (!text) throw new Error('resolution evidence is required');
  return { ...item, status: outcome, updatedAt: now, resolution: { at: now, evidence: text } };
}

/** Only an explicit restart reopens a closed item; history is kept. */
export function reopenCommitment(item: Commitment, now: number): Commitment {
  if (item.status === 'open') throw new Error('commitment is already open');
  return {
    ...item,
    status: 'open',
    updatedAt: now,
    resolution: null,
    log: [...item.log, { at: now, note: 'Reopened by the owner.' }],
  };
}

/** Open items due within the window (or overdue), soonest first. */
export function dueCommitments(
  items: readonly Commitment[],
  now: number,
  withinMs: number,
): Commitment[] {
  return items
    .filter((i) => i.status === 'open' && i.dueAt != null && i.dueAt <= now + withinMs)
    .sort((a, b) => (a.dueAt as number) - (b.dueAt as number));
}

/** One open item per id: re-adding the same commitment returns the existing one. */
export function upsertCommitment(
  items: readonly Commitment[],
  next: Commitment,
): { items: Commitment[]; created: boolean } {
  const existing = items.find((i) => i.id === next.id && i.status === 'open');
  if (existing) return { items: [...items], created: false };
  return { items: [...items, next], created: true };
}
