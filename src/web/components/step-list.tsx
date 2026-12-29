import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import type { Activity } from '../../shared/contracts';
import { Circle, CircleCheck } from './icons';
import { formatClockTime, useDateFormat } from '../lib/date-format';

/*
 * The steps of one run: one line each, what happened, where it happened, and how long it took.
 *
 * The row is the anatomy from agent-elements (MIT, 21st-dev/agent-elements, registry item
 * `tool-group`): a timeline of steps, each a single line carrying its own duration, with the
 * detail behind the line rather than beside it. The type is theirs; the data is this app's
 * (`Activity.recent` and `Activity.step`) and the styling is the app's own tokens.
 *
 * A step with no `at` shows no duration. The contract says a step the record has no time for
 * leaves it out rather than guessing one, and a made-up number is worse than a blank.
 *
 * Rows enter with transition 48 from components/transitions.css. The file has been imported by
 * styles.css all along; what had no user was its classes.
 */

export function formatStepDuration(ms: number) {
  const seconds = ms / 1000;
  if (seconds < 1) return '<1s';
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds - minutes * 60)}s`;
}

function Time({ value, clock }: { value: number | null; clock?: string | null }) {
  if (value === null) return null;
  return (
    <span className="step-time" title={clock ?? undefined}>
      {formatStepDuration(value)}
    </span>
  );
}

/*
 * One row of the ledger, with its own enter. The state flips a frame after the row mounts, so a
 * row that arrives mid-turn animates like the ones that were there at the start; a single flag for
 * the whole list would leave every later row born open and motionless.
 *
 * The wrapper is inside the li on purpose: styles.css styles .live-line > ol > li as a flex row,
 * and that selector outranks the transition's grid, which would flatten the reveal.
 *
 * `fresh` marks a row added after the first render and clears once the flash has played.
 */
function Row({ fresh, children }: { fresh: boolean; children: ReactNode }) {
  const [entered, setEntered] = useState(false);
  const [arriving, setArriving] = useState(fresh);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => setArriving(false), 1200);
    return () => clearTimeout(timer);
  }, [arriving]);
  return (
    <div
      className="t-row"
      data-state={entered ? 'open' : 'closed'}
      data-new={arriving ? '' : undefined}
    >
      <div className="t-row-clip">{children}</div>
    </div>
  );
}

export function StepList({ activity }: { activity: Activity }) {
  const format = useDateFormat();
  const step = activity.step?.trim();
  const running = Boolean(step) && activity.doing !== 'queued';
  /* The clock starts when this step did: quietSince is the last thing that happened, which is when
     the step began. The turn's own start is the run's total, not this row's. */
  const startedAt = activity.quietSince ?? activity.since;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, step, startedAt]);

  const rows = useMemo(() => {
    /* The server returns the newest step first (src/server/activity.ts orders by created_at
       DESC), and a duration is the gap to the step before it, so the ledger reads oldest first. */
    const recent = [...(activity.recent ?? [])].reverse();
    return recent.map((entry, index) => {
      const previous = index > 0 ? recent[index - 1]?.at : activity.since;
      const started = previous ? Date.parse(previous) : Number.NaN;
      const ended = entry.at ? Date.parse(entry.at) : Number.NaN;
      const took =
        Number.isFinite(started) && Number.isFinite(ended) && ended >= started
          ? ended - started
          : null;
      return { entry, took, clock: entry.at ? formatClockTime(entry.at, format) : null };
    });
  }, [activity.recent, activity.since, format]);

  /* Which rows are new since the last render. Null on the first render, when nothing is new:
     the rows that were there from the start are the baseline, not arrivals. */
  const seen = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => {
    const known = seen.current;
    if (!known) return new Set<string>();
    return new Set(rows.filter((row) => !known.has(row.entry.id)).map((row) => row.entry.id));
  }, [rows]);
  useEffect(() => {
    seen.current ??= new Set<string>();
    for (const row of rows) seen.current.add(row.entry.id);
  }, [rows]);

  const elapsed = running ? Math.max(0, now - Date.parse(startedAt)) : null;

  /* The running row arrives mid-turn more often than any other, so it enters the same way the rest
     do rather than around them: the step that is running now is new when its text is not the text
     that was running a render ago. Null on the first render, like the rows' own baseline. */
  const wasRunning = useRef<string | null>(null);
  const runningIsNew = step ? wasRunning.current !== null && wasRunning.current !== step : false;
  useEffect(() => {
    wasRunning.current = step ?? null;
  }, [step]);

  return (
    <ol className="live-line-steps" aria-label="Steps">
      {rows.map(({ entry, took, clock }) => (
        <li key={entry.id}>
          <Row fresh={fresh.has(entry.id)}>
            <div className="t-row-inner step-row">
              <CircleCheck className="step-mark step-mark-done" aria-hidden="true" />
              <span className="step-text">
                <Markdown allowedElements={[]} unwrapDisallowed>
                  {entry.summary}
                </Markdown>
                {entry.app && <span className="step-app"> · {entry.app}</span>}
                {entry.outcome && <span className="step-app"> {entry.outcome}</span>}
              </span>
              <Time value={took} clock={clock} />
            </div>
          </Row>
        </li>
      ))}
      {running && step && (
        <li>
          <Row fresh={runningIsNew}>
            <div className="t-row-inner step-row">
              {/* A plain circle: a spinner beside a clock is two ways of saying one thing, and the
                  clock is the one that says something. */}
              <Circle className="step-mark step-mark-live" aria-hidden="true" />
              <span className="step-text">
                <Markdown allowedElements={[]} unwrapDisallowed>
                  {step}
                </Markdown>
                {activity.app && <span className="step-app"> · {activity.app}</span>}
              </span>
              <Time value={elapsed} />
            </div>
          </Row>
        </li>
      )}
    </ol>
  );
}
