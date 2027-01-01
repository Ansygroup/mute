import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import {
  CalendarClock,
  ChevronDown,
  CircleAlert,
  Globe2,
  LockKeyhole,
  MessageSquare,
} from '../components/icons';
import type {
  Activity,
  Schedule,
  Task,
  TaskDetail,
  WorkspaceCommand,
} from '../../shared/contracts';
import { taskHeadline, taskLabels } from '../../shared/task-status';
import { taskHasNoNetwork } from '../../shared/task-limits';
import { WorkspaceCommandDialog, WorkspaceCommandLine } from '../components/workspace-command';
import { pageDataCache } from '../lib/page-data-cache';
import { api } from '../lib/api';
import { PageTitle } from '../components/page-title';
import { NewPlan, PlanToast, ScheduleTask } from '../components/plan-controls';
import { Button, Loading, Notice } from '../components/ui';
import { MessageText } from '../components/message';
import { TaskCard as TaskCardView } from '../components/task-card';
import { PartsBoard } from '../components/parts-board';
import { usePageData } from '../hooks/use-page-data';
import { captureAnalytics } from '../lib/analytics';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { post, errorMessage } from '../lib/api';
import { ScheduleRow } from './schedule';
import { ScheduleIdeas } from '../components/schedule-ideas';
import { LiveLine } from '../components/live-line';
import { WorkModel } from '../components/model-choices';
import { TasksBoard, upcomingSchedules } from './tasks-board';

const closed = (task: Task) => task.status === 'done' || task.status === 'cancelled';
const showMessage = (messageId: string) =>
  window.dispatchEvent(new window.CustomEvent('mute:focus-message', { detail: { messageId } }));

function TaskActivity({ id }: { id: string }) {
  const data = usePageData<TaskDetail>(`/api/tasks/${id}`);
  if (data.error) return <Notice>Could not load activity.</Notice>;
  const rows: Array<TaskDetail['events'][number] & { count: number }> = [];
  for (const event of data.data?.events ?? []) {
    // A part's own line is the board above; repeating it in the list would say the same thing twice.
    if (event.type === 'parts_plan' || event.type === 'part_status') continue;
    const last = rows.at(-1);
    if (
      last &&
      event.type !== 'message' &&
      event.type !== 'step' &&
      last.type === event.type &&
      last.summary === event.summary &&
      last.app === event.app &&
      last.parentRunId === event.parentRunId
    )
      last.count++;
    else rows.push({ ...event, count: 1 });
  }
  return (
    <>
      <PartsBoard events={data.data?.events ?? []} />
      <ol className="task-activity" role="list">
        {rows.map((event) => (
          <li
            key={event.id}
            data-kind={event.type === 'message' || event.type === 'step' ? event.type : 'tool'}
            data-helper={Boolean(event.parentRunId)}
          >
            {event.type === 'message' || event.type === 'step' ? (
              <Markdown allowedElements={[]} unwrapDisallowed>
                {event.summary}
              </Markdown>
            ) : (
              <span>
                {event.type === 'tool_failed' && (
                  <CircleAlert size={14} aria-label="Failed" className="task-activity-failed" />
                )}
                {event.parentRunId ? 'Helper · ' : ''}
                {event.summary}
                {event.app ? ` · ${event.app}` : ''}
                {event.count > 1 ? ` ×${event.count}` : ''}
              </span>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

function TaskCommands({ id }: { id: string }) {
  const data = usePageData<{ commands: WorkspaceCommand[] }>(`/api/tasks/${id}/commands`);
  const commands = data.data?.commands ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <section className="task-commands" aria-label="Workspace commands">
      <p className="task-commands-where">
        <LockKeyhole size={14} aria-hidden="true" />
        Mute runs these in its isolated workspace. You can view them here.
      </p>
      {data.error ? (
        <Notice>{data.error}</Notice>
      ) : !data.data ? (
        <Loading label="Loading commands…" />
      ) : !commands.length ? (
        <p className="task-preview-meta">No commands yet.</p>
      ) : (
        <ol role="list">
          {commands.map((command) => (
            <li
              key={command.id}
              className={
                command.state === 'failed' || (command.exitCode !== null && command.exitCode !== 0)
                  ? 'is-failed'
                  : undefined
              }
            >
              {command.helper && <small>Helper</small>}
              <WorkspaceCommandLine command={command} onOpen={() => setSelected(command.id)} />
            </li>
          ))}
        </ol>
      )}
      {selected && <WorkspaceCommandDialog id={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}

export function TaskCard({ task, live, number }: { task: Task; live?: Activity; number: number }) {
  // An open task shows its own activity without being asked: the split into parts and which agent is
  // on each one is the thing the owner is watching, and a click to see it is a click between him and
  // the work. A closed task starts folded, because its list is history.
  const [showActivity, setShowActivity] = useState(() => !closed(task));
  const [showCommands, setShowCommands] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const format = useDateFormat();
  const when = (value: string) => formatDateTime(value, format, { weekday: true });
  const handoffMessage = task.browserHandoff ? task.questionMessageId : null;
  const startMessage = task.questionMessageId ?? task.messageId;
  const facts =
    !closed(task) &&
    (task.waitingFor.length > 0 || task.nextCheck || task.doneWhen || taskHasNoNetwork(task.tools));

  const body = (
    <>
      {live && (task.status === 'working' || task.status === 'queued') && (
        <div className="task-preview-live-line">
          <LiveLine item={live} />
        </div>
      )}
      {closed(task) && task.result && (
        <div className="task-preview-result">
          <MessageText text={task.result} />
        </div>
      )}
      {facts && (
        <ul className="task-facts">
          {task.waitingFor.map((wait) => (
            <li key={`${wait.who}:${wait.via}`}>
              <span>Waiting on</span>
              {wait.who} · {wait.via}
            </li>
          ))}
          {task.nextCheck && (
            <li>
              <span>Next check</span>
              {when(task.nextCheck)}
            </li>
          )}
          {task.doneWhen && (
            <li>
              <span>Done when</span>
              {task.doneWhen}
            </li>
          )}
          {taskHasNoNetwork(task.tools) && (
            <li>
              <span>No network</span>
              this task declared no tool that reaches out
            </li>
          )}
        </ul>
      )}
      {!closed(task) && task.work && <WorkModel task={task} />}
      {(task.revision ?? 0) > (task.appliedRevision ?? 0) && !closed(task) && (
        <p className="task-preview-meta">Owner update queued</p>
      )}
      {error && <Notice>{error}</Notice>}
      {showActivity && <TaskActivity id={task.id} />}
      {showCommands && <TaskCommands id={task.id} />}
      {task.status === 'done' && <ScheduleTask taskId={task.id} />}
    </>
  );

  const actions = (
    <>
      {handoffMessage ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            captureAnalytics('task_action', { action: 'open_browser' });
            showMessage(handoffMessage);
          }}
        >
          <Globe2 size={16} aria-hidden="true" />
          Open browser
        </Button>
      ) : (
        startMessage && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              captureAnalytics('task_action', { action: 'show_in_chat' });
              showMessage(startMessage);
            }}
          >
            <MessageSquare size={16} aria-hidden="true" />
            Show in chat
          </Button>
        )
      )}
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={showActivity}
        onClick={() => {
          if (!showActivity) captureAnalytics('task_action', { action: 'show_activity' });
          setShowActivity(!showActivity);
        }}
      >
        {showActivity ? 'Hide activity' : 'Show activity'}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={showCommands}
        onClick={() => {
          if (!showCommands) captureAnalytics('task_action', { action: 'show_commands' });
          setShowCommands(!showCommands);
        }}
      >
        {showCommands ? 'Hide commands' : 'Show commands'}
      </Button>
      {!closed(task) && (
        <Button
          variant="ghost"
          size="sm"
          disabled={stopping}
          onClick={async () => {
            captureAnalytics('task_action', { action: 'stop' });
            setStopping(true);
            setError('');
            try {
              await post(`/api/tasks/${task.id}/stop`);
            } catch (cause) {
              setError(errorMessage(cause));
            } finally {
              setStopping(false);
            }
          }}
        >
          {stopping ? 'Stopping…' : 'Stop this task'}
        </Button>
      )}
    </>
  );

  return (
    <article id={`task-${task.id}`} data-status={task.status}>
      <TaskCardView
        task={task}
        number={number}
        started={formatDateTime(task.createdAt, format)}
        body={body}
        actions={actions}
      />
    </article>
  );
}

function LoadError({
  what,
  refreshing,
  retry,
}: {
  what: string;
  refreshing: boolean;
  retry(): Promise<unknown>;
}) {
  return (
    <Notice>
      Could not load {what}.{' '}
      <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => void retry()}>
        {refreshing ? 'Retrying…' : 'Try again'}
      </Button>
    </Notice>
  );
}

function Pending({ label }: { label: string }) {
  return (
    <div role="status">
      <Loading label={label} />
    </div>
  );
}

export function Scheduled({
  onAsk,
  activity = [],
}: {
  onAsk(text: string): void;
  activity?: Activity[];
}) {
  const schedules = usePageData<Schedule[]>('/api/schedules');
  const tasks = usePageData<Task[]>('/api/tasks');
  const open = (tasks.data ?? []).filter((task) => !closed(task));
  const finished = (tasks.data ?? []).filter(closed);
  const upcoming = upcomingSchedules(schedules.data ?? []);
  const inactive = (schedules.data ?? []).filter((schedule) => !upcoming.includes(schedule));
  const inactiveGroup = useRef<HTMLDetailsElement>(null);
  const showInactiveByDefault = upcoming.length === 0;
  const hasActiveInactiveSchedule = inactive.some(
    (schedule) => schedule.activeRun || activity.some((item) => item.scheduleId === schedule.id),
  );
  useEffect(() => {
    if (hasActiveInactiveSchedule && inactiveGroup.current) inactiveGroup.current.open = true;
  }, [hasActiveInactiveSchedule, showInactiveByDefault]);
  const empty = Boolean(schedules.data && !schedules.data.length);
  const showBoard = Boolean(
    schedules.data && tasks.data && (tasks.data.length > 0 || !empty || activity.length > 0),
  );
  return (
    <div className="content-page secondary-page tasks-page">
      <PlanToast />
      <header className="page-heading secondary-heading">
        <PageTitle path="/tasks" />
        <div className="secondary-heading-actions">
          <Button variant="ghost" size="sm" onClick={() => onAsk('Show my rules')}>
            Rules
          </Button>
          {!empty && <NewPlan onAsk={onAsk} />}
        </div>
      </header>
      {schedules.error && (
        <LoadError what="schedules" refreshing={schedules.refreshing} retry={schedules.refresh} />
      )}
      {tasks.error && (
        <LoadError what="tasks" refreshing={tasks.refreshing} retry={tasks.refresh} />
      )}
      {showBoard && (
        <TasksBoard tasks={tasks.data ?? []} schedules={schedules.data ?? []} activity={activity} />
      )}
      {open.length > 0 && (
        <div className="saved-plan-list open-task-list">
          {open.map((task, index) => (
            <TaskCard
              key={task.id}
              task={task}
              number={index + 1}
              live={activity.find((item) => item.taskId === task.id)}
            />
          ))}
        </div>
      )}
      {finished.length > 0 && (
        <details className="schedule-inactive">
          <summary>
            Finished <span>{finished.length}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="saved-plan-list">
            {finished.map((task, index) => (
              <TaskCard key={task.id} task={task} number={index + 1} />
            ))}
          </div>
        </details>
      )}
      {!schedules.data ? (
        schedules.loading && <Pending label="Loading schedules…" />
      ) : (
        <>
          {upcoming.length ? (
            <div className="schedule-list">
              {upcoming.map((schedule) => (
                <ScheduleRow
                  key={schedule.id}
                  schedule={schedule}
                  activity={activity}
                  onAsk={onAsk}
                  defaultOpen={upcoming.length === 1}
                />
              ))}
            </div>
          ) : empty ? (
            <section className="schedule-empty" aria-labelledby="schedule-empty-title">
              <span className="schedule-empty-icon" aria-hidden="true">
                <CalendarClock size={32} />
              </span>
              <h2 id="schedule-empty-title">Your first schedule</h2>
              <p>
                Set up a reminder, a regular summary or a check-in. Mute will help you work out what
                to do and when.
              </p>
              <NewPlan onAsk={onAsk} />
              <span className="schedule-empty-note">Start with a conversation.</span>
            </section>
          ) : (
            !showBoard && <p className="muted">No upcoming schedules.</p>
          )}
          {inactive.length > 0 && (
            <details className="schedule-inactive" ref={inactiveGroup} open={showInactiveByDefault}>
              <summary>
                Inactive <span>{inactive.length}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className="schedule-list">
                {inactive.map((schedule) => (
                  <ScheduleRow
                    key={schedule.id}
                    schedule={schedule}
                    activity={activity}
                    onAsk={onAsk}
                    defaultOpen={!upcoming.length && inactive.length === 1}
                  />
                ))}
              </div>
            </details>
          )}
          <ScheduleIdeas first={empty} onAsk={onAsk} />
        </>
      )}
    </div>
  );
}
