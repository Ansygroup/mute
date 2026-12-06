import { useEffect, useState } from 'react';
import type { Activity, Schedule, Task } from '../../shared/contracts';
import { navigate } from '../lib/navigation';
import { formatTime, useDateFormat } from '../lib/date-format';
import { scheduleDate, scheduleLabel } from '../lib/schedules';
import { Button } from '../components/ui';

export interface RunningItem {
  key: string;
  title: string;
  kind: 'Task' | 'Schedule' | 'Chat' | 'Background';
  status: 'Working' | 'Queued';
  since: string | null;
  target: { type: 'task' | 'schedule'; id: string } | { type: 'chat' } | null;
}

const order = (a: RunningItem, b: RunningItem) =>
  (a.since ?? '\uffff').localeCompare(b.since ?? '\uffff') || a.key.localeCompare(b.key);

export function runningItems(tasks: Task[], schedules: Schedule[], activity: Activity[]) {
  const items: RunningItem[] = [];
  const taskIds = new Set<string>();
  const turnIds = new Set<string>();
  for (const item of activity) {
    turnIds.add(item.turnId);
    const task = item.taskId ? tasks.find((entry) => entry.id === item.taskId) : undefined;
    const schedule = item.scheduleId
      ? schedules.find((entry) => entry.id === item.scheduleId)
      : undefined;
    if (item.taskId) taskIds.add(item.taskId);
    items.push({
      key: `turn:${item.turnId}`,
      title:
        task?.title ??
        schedule?.title ??
        item.title ??
        (item.background ? 'Background work' : 'Chat reply'),
      kind: item.taskId
        ? 'Task'
        : item.scheduleId
          ? 'Schedule'
          : item.background
            ? 'Background'
            : 'Chat',
      status: item.doing === 'queued' ? 'Queued' : 'Working',
      since: item.since,
      target: item.taskId
        ? { type: 'task', id: item.taskId }
        : item.scheduleId
          ? { type: 'schedule', id: item.scheduleId }
          : item.background
            ? { type: 'chat' }
            : { type: 'chat' },
    });
  }
  for (const task of tasks)
    if ((task.status === 'working' || task.status === 'queued') && !taskIds.has(task.id))
      items.push({
        key: `task:${task.id}`,
        title: task.title,
        kind: 'Task',
        status: task.status === 'queued' ? 'Queued' : 'Working',
        since: task.createdAt,
        target: { type: 'task', id: task.id },
      });
  for (const schedule of schedules) {
    const run = schedule.activeRun;
    if (!run || run.status === 'waiting' || turnIds.has(run.turnId)) continue;
    items.push({
      key: `turn:${run.turnId}`,
      title: schedule.title,
      kind: 'Schedule',
      status: run.status === 'queued' ? 'Queued' : 'Working',
      since:
        run.createdAt ??
        (schedule.lastRun?.turnId === run.turnId ? schedule.lastRun.createdAt : null),
      target: { type: 'schedule', id: schedule.id },
    });
  }
  return items.sort(order);
}

export function upcomingSchedules(schedules: Schedule[]) {
  return schedules
    .filter((schedule) => schedule.enabled && schedule.nextRun)
    .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!) || a.id.localeCompare(b.id));
}

export function elapsedLabel(since: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (minutes < 1) return 'under 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

function openTarget(target: NonNullable<RunningItem['target']>) {
  if (target.type === 'chat') return navigate('/');
  const element = document.getElementById(`${target.type}-${target.id}`);
  if (!element) return;
  const group = element.closest('details');
  if (group) group.open = true;
  element.scrollIntoView?.({ block: 'center' });
  element.querySelector<HTMLButtonElement>('h2 button')?.focus({ preventScroll: true });
}

function useNow(enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}

export function TasksBoard({
  tasks,
  schedules,
  activity,
}: {
  tasks: Task[];
  schedules: Schedule[];
  activity: Activity[];
}) {
  const format = useDateFormat();
  const running = runningItems(tasks, schedules, activity);
  const upcoming = upcomingSchedules(schedules);
  const now = useNow(running.length > 0);
  return (
    <section className="tasks-board" aria-label="Overview">
      <p className="sr-only" role="status">
        {running.length ? `${running.length} running now` : 'Nothing running now'}
      </p>
      <section className="tasks-board-group" aria-labelledby="tasks-board-running">
        <h2 id="tasks-board-running">
          Running now <span className="tasks-board-count">{running.length}</span>
        </h2>
        {running.length ? (
          <ul className="tasks-board-list">
            {running.map((item) => (
              <li key={item.key} data-kind={item.kind.toLowerCase()}>
                <div className="tasks-board-main">
                  <span className="tasks-board-title">{item.title}</span>
                  <span className="tasks-board-meta">
                    {item.kind} · {item.status}
                    {item.since && (
                      <>
                        {' · '}
                        <span className="tasks-board-time">
                          started {formatTime(item.since, format)}, {elapsedLabel(item.since, now)}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                {item.target && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${item.target.type === 'chat' ? 'Open chat' : 'Open'} for ${item.title}`}
                    onClick={() => openTarget(item.target!)}
                  >
                    {item.target.type === 'chat' ? 'Open chat' : 'Open'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="tasks-board-empty">Nothing is running right now.</p>
        )}
      </section>
      <section className="tasks-board-group" aria-labelledby="tasks-board-scheduled">
        <h2 id="tasks-board-scheduled">
          Scheduled <span className="tasks-board-count">{upcoming.length}</span>
        </h2>
        {upcoming.length ? (
          <ul className="tasks-board-list">
            {upcoming.map((schedule) => (
              <li key={schedule.id}>
                <div className="tasks-board-main">
                  <span className="tasks-board-title">{schedule.title}</span>
                  <span className="tasks-board-meta">
                    <span className="tasks-board-time">
                      next {scheduleDate(schedule.nextRun!, schedule.timeZone, format)}
                    </span>
                    {' · '}
                    {schedule.kind === 'once'
                      ? 'One time'
                      : scheduleLabel(schedule.cron ?? '', format)}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Open for ${schedule.title}`}
                  onClick={() => openTarget({ type: 'schedule', id: schedule.id })}
                >
                  Open
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tasks-board-empty">Nothing is scheduled.</p>
        )}
      </section>
    </section>
  );
}
