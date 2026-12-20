import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Activity, Task } from '../../shared/contracts';
import type { MemoryView } from '../../shared/memory';
import { api } from '../lib/api';
import { navigate } from '../lib/navigation';
import { runningItems } from '../pages/tasks-board';

/*
 * The Work panel: what Mute is doing right now, what it is waiting on, and how much it remembers.
 *
 * Everything here is read from the app's own records: running items come from the activity the
 * server reports plus open tasks, requests are open tasks with their real state and update time,
 * and the memory count is the number of notes the memory view returns. Nothing is counted twice
 * and nothing is invented; a section with nothing in it says so.
 */

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** How long something has been running, short enough to sit beside its title. */
function shortElapsed(since: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
}

const requestStates = new Set<Task['status']>(['needs_you', 'waiting', 'scheduled']);

const stateWord: Partial<Record<Task['status'], string>> = {
  needs_you: 'Needs you',
  waiting: 'Waiting',
  scheduled: 'Scheduled',
};

export function WorkPanel({
  tasks,
  activity,
  open,
  onClose,
  onOpenTask,
}: {
  tasks: Task[];
  activity: Activity[];
  open: boolean;
  onClose(): void;
  onOpenTask(id: string): void;
}) {
  const working = runningItems(tasks, [], activity);
  const requests = tasks
    .filter((task) => requestStates.has(task.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const now = useNow(open && working.length > 0);
  const [memory, setMemory] = useState<MemoryView | null>(null);

  useEffect(() => {
    if (!open || memory) return;
    let alive = true;
    api<MemoryView>('/api/memory')
      .then((view) => {
        if (alive) setMemory(view);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, memory]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, onClose]);

  if (!open) return null;
  const remembered = memory ? memory.notes.length : null;

  return (
    <aside className="work-panel" aria-label="Work">
      <header className="work-panel-head">
        <h2>Work</h2>
        <span className="work-panel-live">live</span>
        <button type="button" aria-label="Close work panel" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </header>

      <section className="work-group" aria-labelledby="work-working">
        <h3 id="work-working">
          Working <span className="work-count">{working.length}</span>
        </h3>
        {working.length ? (
          <ul>
            {working.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => {
                    if (item.target?.type === 'task') onOpenTask(item.target.id);
                  }}
                >
                  <span className="work-dot" data-state={item.status} aria-hidden="true" />
                  <span className="work-title">{item.title}</span>
                  <span className="work-meta">
                    {item.status === 'Queued'
                      ? 'Queued'
                      : item.since
                        ? shortElapsed(item.since, now)
                        : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="work-empty">Nothing is running.</p>
        )}
      </section>

      <section className="work-group" aria-labelledby="work-requests">
        <h3 id="work-requests">
          Requests <span className="work-count">{requests.length}</span>
        </h3>
        {requests.length ? (
          <ul>
            {requests.map((task) => (
              <li key={task.id}>
                <button type="button" onClick={() => onOpenTask(task.id)}>
                  <span className="work-dot" data-state={task.status} aria-hidden="true" />
                  <span className="work-title">{task.title}</span>
                  <span className="work-meta">{stateWord[task.status] ?? task.status}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="work-empty">No request is waiting on anyone.</p>
        )}
      </section>

      <section className="work-group" aria-labelledby="work-memory">
        <h3 id="work-memory">Memory</h3>
        <button type="button" className="work-memory" onClick={() => navigate('/memory')}>
          <span className="work-title">
            {remembered === null
              ? 'What Mute remembers'
              : `${remembered} ${remembered === 1 ? 'note' : 'notes'} kept`}
          </span>
          <span className="work-meta">Open</span>
        </button>
      </section>
    </aside>
  );
}
