import { Circle, CircleCheck, CircleX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Task } from '../../shared/contracts';
import { taskLabels } from '../../shared/task-status';
import { Badge } from './shadcn/badge';
import { Card, CardDescription, CardFooter, CardTitle } from './shadcn/card';
import { Progress } from './shadcn/progress';

/**
 * The task card, as approved in the pictures: a number, a title, one meta line, a
 * progress line, the steps in their states, and one line at the foot.
 *
 * Everything it shows is read from the task. The only number it works out is the two
 * counts the task already carries (how many steps are done, how many there are),
 * which is what the pictures show and what the list already counted.
 *
 * Two of the pictures' details have no data behind them and are not drawn: a file chip
 * inside a step (a task has no per-step files) and a failed step inside a task that is
 * not itself failed (a task carries one step index, not a state per step). The
 * invalidated card comes from a prop rather than a status, because no task can be in
 * that state yet.
 */
export function TaskCard({
  task,
  number,
  started,
  note,
  invalidated,
  body,
  actions,
}: {
  task: Task;
  number: number;
  started: string;
  note?: string;
  invalidated?: string;
  body?: ReactNode;
  actions?: ReactNode;
}) {
  const steps = task.steps ?? [];
  const done = task.status === 'done' ? steps.length : Math.min(task.stepIndex ?? 0, steps.length);
  const current = task.status === 'done' ? -1 : (task.stepIndex ?? 0);
  const waiting = task.status === 'needs_you' && task.question ? task.question : null;
  const closed = task.status === 'done' || task.status === 'cancelled';

  const meta = [
    `${closed ? 'Finished' : 'Started'} ${started}`,
    steps.length > 0 ? `${done} of ${steps.length} steps done` : null,
    note ?? null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Card
      className={invalidated ? 'overflow-hidden py-0 opacity-60' : 'overflow-hidden py-0'}
      data-status={invalidated ? 'invalidated' : task.status}
    >
      <div className="flex items-start gap-3 px-4 pt-4">
        <span className="mt-0.5 w-5 shrink-0 text-sm tabular-nums text-muted-foreground">
          {number}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="min-w-0 text-base">{task.title}</CardTitle>
            {invalidated ? (
              <Badge tone="neutral">No longer applies</Badge>
            ) : (
              <Badge tone={tone(task.status)}>{taskLabels[task.status]}</Badge>
            )}
          </div>
          <CardDescription className="mt-1">{meta}</CardDescription>
        </div>
      </div>

      {invalidated ? (
        <p className="px-4 text-sm leading-normal text-muted-foreground">{invalidated}</p>
      ) : (
        <>
          {steps.length > 0 && (
            <div className="px-4">
              <Progress done={done} total={steps.length} label={task.title} />
            </div>
          )}
          {(steps.length > 0 || waiting) && (
            <ol className="grid gap-2 px-4">
              {steps.map((step, index) => {
                const state =
                  index < done
                    ? 'done'
                    : task.status === 'failed' && index === current
                      ? 'failed'
                      : index === current && !closed
                        ? 'current'
                        : 'queued';
                return (
                  <li
                    key={`${index}-${step}`}
                    className="flex items-start gap-2 text-sm leading-snug"
                    data-state={state}
                  >
                    <StepIcon state={state} />
                    <span className={state === 'queued' ? 'text-muted-foreground' : undefined}>
                      {step}
                    </span>
                  </li>
                );
              })}
              {waiting && (
                <li className="flex items-start gap-2 text-sm leading-snug" data-state="waiting">
                  <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span>
                    {waiting}
                    <span className="mt-0.5 block text-sm text-muted-foreground">
                      Queued behind your approval · nothing sends without you
                    </span>
                  </span>
                </li>
              )}
            </ol>
          )}
        </>
      )}

      {body && <div className="grid gap-3 px-4">{body}</div>}

      <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 text-sm text-muted-foreground">
        <span>
          {invalidated
            ? 'Nothing in this card will run.'
            : 'Steps show up as they start, not before.'}
        </span>
        {actions && <div className="flex flex-wrap items-center gap-1">{actions}</div>}
      </CardFooter>
    </Card>
  );
}

function StepIcon({ state }: { state: 'done' | 'current' | 'queued' | 'failed' }) {
  if (state === 'done')
    return <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />;
  if (state === 'failed')
    return <CircleX className="mt-0.5 size-4 shrink-0 text-error" aria-hidden />;
  if (state === 'current')
    return (
      <span className="mt-0.5 grid size-4 shrink-0 place-items-center" aria-hidden>
        <span className="size-2 animate-pulse rounded-[var(--radius-full)] bg-info" />
      </span>
    );
  return <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

function tone(
  status: Task['status'],
): 'neutral' | 'info' | 'accent' | 'success' | 'warning' | 'danger' {
  if (status === 'working') return 'info';
  if (status === 'needs_you') return 'accent';
  if (status === 'done') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'waiting') return 'warning';
  return 'neutral';
}
