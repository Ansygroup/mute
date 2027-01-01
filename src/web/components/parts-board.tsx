import type { TaskDetail } from '../../shared/contracts';
import boardStyles from './parts-board.css?inline';

/**
 * The parts of one task, as the task's own events hold them.
 *
 * The split is read from the plan event the turn wrote when it started, so a part that has not
 * started yet is visible as waiting rather than missing; each part's line is then the last thing
 * that part's agent recorded. One agent per part, and the merge agent last: what the owner sees is
 * who is working where, not a spinner.
 */
type Row = { id: string; title: string; agent: string | null; status: string };

const statusLine: Record<string, string> = {
  queued: 'Waiting',
  planned: 'Waiting',
  running: 'Running',
  'needs-you': 'Needs you',
  done: 'Done',
  failed: 'Failed',
};

function rowsFrom(events: TaskDetail['events']): Row[] {
  const plan = [...events].reverse().find((event) => event.type === 'parts_plan');
  const rows = new Map<string, Row>();
  if (plan?.detail) {
    try {
      const parsed = JSON.parse(plan.detail) as { parts?: Array<{ id: string; title: string }> };
      for (const part of parsed.parts ?? [])
        rows.set(part.id, { id: part.id, title: part.title, agent: null, status: 'queued' });
    } catch {
      // A plan this build cannot read shows the parts that started, which is better than an error
      // in the middle of a task the owner is watching.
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
  return [...rows.values()];
}

export function PartsBoard({ events }: { events: TaskDetail['events'] }) {
  const rows = rowsFrom(events);
  if (rows.length < 2) return null;
  const running = rows.filter((row) => row.status === 'running').length;
  return (
    <section className="parts-board" aria-label="Parts of this task">
      <style>{boardStyles}</style>
      <p className="parts-board-head">
        {rows.length} parts{rows.length > 1 ? ', one merge agent at the end' : ''}
        {running ? ` · ${running} running now` : ''}
      </p>
      <ol role="list">
        {rows.map((row) => (
          <li key={row.id} data-status={row.status}>
            <span className="parts-board-agent">
              {row.agent ? `Agent ${row.agent.slice(0, 8)}` : 'No agent yet'}
            </span>
            <span className="parts-board-title">{row.title}</span>
            <span className="parts-board-status">{statusLine[row.status] ?? row.status}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
