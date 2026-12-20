import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronLeft } from 'lucide-react';
import type { Activity, Task, TaskDetail } from '../../shared/contracts';
import { api, errorMessage, post } from '../lib/api';
import { formatTime, useDateFormat } from '../lib/date-format';
import { LiveLine } from './live-line';
import { MessageText } from './message';

/*
 * One request, shown as the steps it actually took.
 *
 * Every line here comes from the task the server already stores: the steps are the task's own
 * steps, a step's time is the moment its step event was recorded, and the right-hand facts are the
 * task's state, next check, waits and result. Nothing is estimated, and a fact the task does not
 * have is left out rather than filled in.
 */

const phases = ['Open', 'Working', 'Waiting', 'Done'] as const;

function currentPhase(task: Task): (typeof phases)[number] | null {
  switch (task.status) {
    case 'queued':
      return 'Open';
    case 'working':
      return 'Working';
    case 'needs_you':
    case 'waiting':
    case 'scheduled':
      return 'Waiting';
    case 'done':
      return 'Done';
    default:
      return null;
  }
}

const stateLabels: Record<Task['status'], string> = {
  queued: 'Queued',
  working: 'Working',
  needs_you: 'Needs you',
  waiting: 'Waiting',
  scheduled: 'Scheduled',
  failed: 'Failed',
  done: 'Done',
  cancelled: 'Stopped',
};

/** The time each step was recorded, matched to the task's own step events. */
function stepTimes(task: Task, detail: TaskDetail | null) {
  const times: Array<string | null> = (task.steps ?? []).map(() => null);
  if (!detail) return times;
  const used = new Set<number>();
  for (const event of detail.events) {
    if (event.type !== 'step') continue;
    const index = (task.steps ?? []).findIndex(
      (step, at) => !used.has(at) && step.trim() === event.summary.trim(),
    );
    if (index < 0) continue;
    used.add(index);
    times[index] = event.createdAt;
  }
  return times;
}

export function RequestPanel({
  task,
  live,
  onReply,
  onClose,
  onBack,
}: {
  task: Task;
  live?: Activity;
  onReply?(): void;
  onClose(): void;
  onBack?(): void;
}) {
  const format = useDateFormat();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const steps = task.steps ?? [];
  const index = Math.min(task.stepIndex ?? 0, steps.length);
  const phase = currentPhase(task);
  const phaseAt = phase ? phases.indexOf(phase) : -1;
  const finished = task.status === 'done';
  const over = finished || task.status === 'failed' || task.status === 'cancelled';
  const footNote =
    task.status === 'needs_you'
      ? 'Waiting on you'
      : finished
        ? 'Finished'
        : task.status === 'failed'
          ? 'Stopped short'
          : task.status === 'cancelled'
            ? 'Stopped'
            : task.status === 'waiting' || task.status === 'scheduled'
              ? 'Waiting'
              : 'Mute is on it';

  useEffect(() => {
    if (!steps.length) return;
    let alive = true;
    api<TaskDetail>(`/api/tasks/${task.id}`)
      .then((found) => {
        if (alive) setDetail(found);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [task.id, task.revision, steps.length]);

  const times = stepTimes(task, detail);
  const waiting = task.waitingFor.filter((wait) => wait.who);

  return (
    <article className="request-panel" data-status={task.status}>
      <header className="request-panel-head">
        {onBack && (
          <button
            type="button"
            className="request-panel-icon"
            aria-label="All running requests"
            onClick={onBack}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
        )}
        <div className="request-panel-heading">
          <h3>{task.title}</h3>
          <p>
            Started {formatTime(task.createdAt, format)}
            {steps.length > 0 && (
              <>
                {' · '}
                {index} of {steps.length} steps done
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          className="request-panel-icon"
          aria-label="Close request"
          onClick={onClose}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </header>

      {phase && (
        <ol className="request-phases" aria-label="Where this request is">
          {phases.map((name, at) => {
            const done = finished || at < phaseAt;
            return (
              <li
                key={name}
                data-state={done ? 'done' : at === phaseAt ? 'current' : 'todo'}
                aria-current={at === phaseAt ? 'step' : undefined}
              >
                <span className="request-phase-dot" aria-hidden="true">
                  {done && <Check size={9} strokeWidth={3} />}
                </span>
                {name}
              </li>
            );
          })}
        </ol>
      )}

      <div className="request-body">
        <div className="request-main">
          {steps.length > 0 && (
            <ol className="request-steps" aria-label="Steps">
              {steps.map((step, at) => {
                const state = at < index ? 'done' : at === index ? 'current' : 'todo';
                const time = times[at];
                return (
                  <li key={`${at}:${step}`} data-state={state}>
                    <span className="request-step-mark" aria-hidden="true">
                      {at < index && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="request-step-title">{step}</span>
                    {at < index && time && (
                      <time className="request-step-time">{formatTime(time, format)}</time>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {live && task.status !== 'needs_you' && (
            <p className="request-now">
              <LiveLine item={live} history={false} />
            </p>
          )}
          {task.status === 'needs_you' && task.question && (
            <div className="request-ask">
              <span className="request-ask-head">Needs your answer</span>
              <MessageText text={task.question} />
              {onReply && (
                <button type="button" className="request-ask-answer" onClick={onReply}>
                  Answer
                </button>
              )}
            </div>
          )}
          {task.result && task.status !== 'needs_you' && (
            <div className="request-result">
              <span className="request-result-head">Result</span>
              <MessageText text={task.result} />
            </div>
          )}
        </div>

        <aside className="request-facts" aria-label="Request facts">
          <div>
            <span>State</span>
            <b data-state={task.status}>{stateLabels[task.status]}</b>
          </div>
          {task.nextCheck && (
            <div>
              <span>Next check</span>
              <b>{formatTime(task.nextCheck, format)}</b>
            </div>
          )}
          {waiting.map((wait) => (
            <div key={`${wait.who}:${wait.via}`}>
              <span>Waiting on</span>
              <b>
                {wait.who}
                {wait.via ? ` · ${wait.via}` : ''}
              </b>
            </div>
          ))}
          {steps.length > 0 && (
            <div>
              <span>Steps</span>
              <b>
                {index} of {steps.length}
              </b>
            </div>
          )}
          {task.doneWhen && (
            <div>
              <span>Done when</span>
              <b>{task.doneWhen}</b>
            </div>
          )}
        </aside>
      </div>

      <footer className="request-panel-foot">
        <span className="request-foot-note">{footNote}</span>
        <span className="request-actions">
          {onReply && !over && task.status !== 'needs_you' && (
            <button type="button" onClick={onReply}>
              Reply
            </button>
          )}
          {!over && (
            <button
              type="button"
              disabled={stopping}
              onClick={async () => {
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
              {stopping ? 'Stopping…' : 'Stop'}
            </button>
          )}
        </span>
      </footer>
      {error && (
        <p className="request-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

/**
 * A request opened from somewhere that is not the chat's task line, such as the Work panel.
 * The task line only carries tasks that are running or waiting on him, so a request that is
 * parked or scheduled opens here instead, with the same panel and the same facts.
 */
export function RequestPeek({
  task,
  live,
  onClose,
}: {
  task: Task;
  live?: Activity;
  onClose(): void;
}) {
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  return (
    <div className="request-peek" role="presentation" onClick={onClose}>
      <div
        className="request-peek-body"
        role="dialog"
        aria-modal="true"
        aria-label={task.title}
        onClick={(event) => event.stopPropagation()}
      >
        <RequestPanel task={task} live={live} onClose={onClose} />
      </div>
    </div>
  );
}
