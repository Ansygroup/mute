import type { TaskDetail } from '../../shared/contracts';
import { partRows } from '../../shared/parts-events';
import boardStyles from './parts-board.css?inline';

/**
 * The parts of one task, as the task's own events hold them.
 *
 * The reading lives in `src/shared/parts-events.ts`, tested on its own. What this file owns is the
 * look: one row per part with its agent, its title and its state, and the merge agent last, so the
 * owner sees who is working where.
 */
const statusLine: Record<string, string> = {
  queued: 'Waiting',
  planned: 'Waiting',
  running: 'Running',
  'needs-you': 'Needs you',
  done: 'Done',
  failed: 'Failed',
};

export function PartsBoard({ events }: { events: TaskDetail['events'] }) {
  const rows = partRows(events);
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
