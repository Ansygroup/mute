// Commitment planning layer over tracked items (reservations, deliveries,
// trips, projects): reminder timing, overdue escalation, duplicate guard,
// and optional link to a goal. Pure logic; caller owns persistence/sending.
// Extends the sprint-18 commitments unit, does not replace it.

export type CommitmentState = 'open' | 'resolved' | 'cancelled';

export interface PlannedCommitment {
  id: string;
  title: string;
  state: CommitmentState;
  dueAt: number | null;
  goalId: string | null;
  remindedAt: number[];
}

const HOUR = 3_600_000;
export const REMINDER_LEADS_MS = [24 * HOUR, HOUR] as const;

export function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function findDuplicateOpen(
  items: PlannedCommitment[],
  candidate: { title: string; dueAt: number | null },
): PlannedCommitment | null {
  const title = normalizeTitle(candidate.title);
  return (
    items.find(
      (i) => i.state === 'open' && normalizeTitle(i.title) === title && i.dueAt === candidate.dueAt,
    ) ?? null
  );
}

/** Reminder instants still in the future and not already sent. */
export function pendingReminders(item: PlannedCommitment, now: number): number[] {
  if (item.state !== 'open' || item.dueAt === null) return [];
  return REMINDER_LEADS_MS.map((lead) => item.dueAt! - lead).filter(
    (at) => at > now && !item.remindedAt.includes(at),
  );
}

export function dueReminderNow(item: PlannedCommitment, now: number): boolean {
  if (item.state !== 'open' || item.dueAt === null) return false;
  return REMINDER_LEADS_MS.some((lead) => {
    const at = item.dueAt! - lead;
    return at <= now && now < item.dueAt! && !item.remindedAt.includes(at);
  });
}

export type Urgency = 'none' | 'upcoming' | 'due-soon' | 'overdue' | 'overdue-critical';

export function urgency(item: PlannedCommitment, now: number): Urgency {
  if (item.state !== 'open' || item.dueAt === null) return 'none';
  const delta = item.dueAt - now;
  if (delta < -24 * HOUR) return 'overdue-critical';
  if (delta < 0) return 'overdue';
  if (delta <= HOUR) return 'due-soon';
  return 'upcoming';
}

export function sortByUrgency(items: PlannedCommitment[], now: number): PlannedCommitment[] {
  const rank: Record<Urgency, number> = {
    'overdue-critical': 0,
    overdue: 1,
    'due-soon': 2,
    upcoming: 3,
    none: 4,
  };
  return [...items].sort((a, b) => {
    const r = rank[urgency(a, now)] - rank[urgency(b, now)];
    if (r !== 0) return r;
    return (a.dueAt ?? Number.POSITIVE_INFINITY) - (b.dueAt ?? Number.POSITIVE_INFINITY);
  });
}

export function commitmentsForGoal(items: PlannedCommitment[], goalId: string): PlannedCommitment[] {
  return items.filter((i) => i.goalId === goalId);
}
