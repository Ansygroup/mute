/*
 * Section 7: what initiative can actually see, and what it is quiet about.
 *
 * A watcher that is quiet because it has no source looks exactly like a watcher that is quiet because
 * there is nothing to report. This file makes the difference visible: every watcher is listed as live
 * or dormant-and-why, and the deadlines initiative can see are listed with where each came from.
 *
 * The deadline rule is the design's own, and it is a rule rather than a store: a deadline initiative
 * can see lives in `tasks.next_check`, or arrives from a connected calendar when one exists. A
 * deadline that only ever lived in a chat message is invisible here, and saying otherwise would be a
 * lie. No calendar table is invented, and no deadline is inferred from prose.
 */

export interface WatcherState {
  name: string;
  state: 'live' | 'dormant';
  /** Why it is dormant, in one line the owner can read. Absent when live. */
  why?: string;
  /** What it needs before it can speak, named so "dormant" is actionable. */
  needs?: string;
}

export interface Deadline {
  title: string;
  at: string;
  /** Where this deadline came from: the only place it can come from today. */
  source: 'task' | 'calendar';
}

export interface PolicyView {
  watchers: WatcherState[];
  deadlines: Deadline[];
  /** How many watchers can speak at all, and how many cannot and why. */
  live: number;
  dormant: number;
}

/** The watchers that read tables this tree always has. */
export const tableWatchers = [
  'unfinished-turn',
  'due-task',
  'failed-schedule-run',
  'stalled-loop',
  'untouched-project-item',
  'unanswered-owner-message',
] as const;

/** A6, the deadline watcher: real only when a calendar is connected. */
export const deadlineWatcher = 'deadline';

export function composeWatcherPolicy(input: {
  calendars: string[];
  deadlines: Deadline[];
}): PolicyView {
  const watchers: WatcherState[] = tableWatchers.map((name) => ({ name, state: 'live' }));
  const calendars = input.calendars.filter((calendar) => calendar.trim().length > 0);
  watchers.push(
    calendars.length
      ? { name: deadlineWatcher, state: 'live' }
      : {
          name: deadlineWatcher,
          state: 'dormant',
          why: 'no calendar connected, so it cannot see a deadline that arrives from one',
          needs: 'a connected calendar source',
        },
  );
  const deadlines = [...input.deadlines].sort((a, b) => a.at.localeCompare(b.at));
  return {
    watchers,
    deadlines,
    live: watchers.filter((watcher) => watcher.state === 'live').length,
    dormant: watchers.filter((watcher) => watcher.state === 'dormant').length,
  };
}

/** The one line the design asks for: which deadlines initiative is watching, and where each came from. */
export function deadlineLine(view: PolicyView): string {
  if (!view.deadlines.length) return 'No deadline is visible to initiative right now.';
  return view.deadlines
    .map((deadline) => `${deadline.title} at ${deadline.at} (from ${deadline.source})`)
    .join('; ');
}

/** The deadlines this tree can see today: open tasks with a check time, and nothing else. */
export const visibleDeadlinesSql = `
  SELECT title, next_check FROM tasks
   WHERE owner_id = $1 AND state = 'open' AND next_check IS NOT NULL
   ORDER BY next_check
   LIMIT 100`;

type Rows = {
  query(text: string, values: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

export function createInitiativePolicy(options: { pool: Rows; ownerId: string }) {
  const { pool, ownerId } = options;
  return {
    async view(input: { calendars: string[] }): Promise<PolicyView> {
      const { rows } = await pool.query(visibleDeadlinesSql, [ownerId]);
      return composeWatcherPolicy({
        calendars: input.calendars,
        deadlines: rows.map((row) => ({
          title: String(row.title),
          at:
            row.next_check instanceof Date ? row.next_check.toISOString() : String(row.next_check),
          source: 'task' as const,
        })),
      });
    },
  };
}

export type InitiativePolicy = ReturnType<typeof createInitiativePolicy>;
