/**
 * The parts of a task, rebuilt from the events its turn wrote.
 *
 * One owner for the reading: the screen asks this module what the parts are, instead of walking the
 * event list itself, so a change to what a part event means is one edit and it has a test.
 */
export interface PartEvent {
  type: string;
  summary: string;
  detail: string | null;
  outcome: string | null;
  runId: string | null;
}

export interface PartRow {
  id: string;
  title: string;
  /** The agent running this part: its own session and its own browser. */
  agent: string | null;
  status: string;
}

/** The id the merge agent's row is filed under, so it is never mistaken for a part. */
export const mergeRowId = 'merge';

/**
 * The rows for a task's parts, in plan order, then the merge agent last.
 *
 * The plan event is read first so a part that has not started is shown as waiting rather than
 * missing; each part's row is then the last thing its agent recorded. An unreadable plan falls back
 * to the parts that started, because a task the owner is watching should not turn into an error.
 */
export function partRows(events: readonly PartEvent[]): PartRow[] {
  const plan = [...events].reverse().find((event) => event.type === 'parts_plan');
  const rows = new Map<string, PartRow>();
  let mergeTitle: string | null = null;
  if (plan?.detail) {
    try {
      const parsed = JSON.parse(plan.detail) as {
        parts?: Array<{ id: string; title: string }>;
        merge?: string;
      };
      for (const part of parsed.parts ?? [])
        rows.set(part.id, { id: part.id, title: part.title, agent: null, status: 'queued' });
      mergeTitle = parsed.merge ?? null;
    } catch {
      mergeTitle = null;
    }
  }
  for (const event of events) {
    if (event.type !== 'part_status' || !event.detail) continue;
    const known = rows.get(event.detail);
    rows.set(event.detail, {
      id: event.detail,
      title: event.summary,
      agent: event.runId ?? known?.agent ?? null,
      status: event.outcome ?? known?.status ?? 'queued',
    });
  }
  if (mergeTitle)
    rows.set(mergeRowId, {
      id: mergeRowId,
      title: mergeTitle,
      agent: rows.get(mergeRowId)?.agent ?? null,
      status: rows.get(mergeRowId)?.status ?? 'queued',
    });
  return [...rows.values()];
}
