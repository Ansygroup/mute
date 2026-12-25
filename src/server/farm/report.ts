import { dollars } from './bounds.ts';

/*
 * The one answer a farm run gives.
 *
 * Ten workers that each report in their own voice are ten things the owner has to read and
 * reconcile, which is the failure this exists to avoid. So a run answers once: what finished, what
 * failed and why, what is still running, and what needs him. Everything here is read from what the
 * workers already recorded - their task rows, their turns and the model_usage ledger - so the
 * answer cannot disagree with the records behind it.
 */

export type WorkerState = 'finished' | 'failed' | 'running' | 'needs-owner';

export interface WorkerFact {
  taskId: string;
  title: string;
  /** The task's own state, as the task tool left it. */
  taskState: string;
  /** What the task recorded as its result, if it got that far. */
  result?: string;
  /** The last turn of this worker, if one ran. */
  turn?: {
    status: string;
    startedAt: number | null;
    finishedAt: number | null;
    promptTokens: number | null;
    completionTokens: number | null;
    error?: string | null;
  };
  costUsd: number;
  /** Set when a tool call wanted a permission the run did not hold. */
  needsOwner?: string;
}

export interface FarmRunFact {
  id: string;
  state: 'running' | 'stopping' | 'stopped' | 'done' | 'failed';
  startedAt: number;
  finishedAt: number | null;
  /** Why the run stopped taking work before its items were done, in words. */
  stoppedBy?: string;
  budgetUsd: number;
}

export interface AnsweredWorker {
  taskId: string;
  title: string;
  result?: string;
  why?: string;
  tokens: number;
  costUsd: number;
  wallMs: number | null;
}

export interface FarmAnswer {
  runId: string;
  state: FarmRunFact['state'];
  stoppedBy?: string;
  finished: AnsweredWorker[];
  failed: AnsweredWorker[];
  running: AnsweredWorker[];
  needsYou: AnsweredWorker[];
  totals: {
    workers: number;
    done: number;
    failed: number;
    running: number;
    needsYou: number;
    tokens: number;
    costUsd: number;
    /** Time the workers spent added up, which is what the work would have taken one at a time. */
    workMs: number;
    /** Time the run itself took. */
    runMs: number;
    /** Time the farm saved by overlapping, which is the whole reason it exists. */
    savedMs: number;
  };
  /** The one line the owner reads first. */
  headline: string;
}

export function workerState(fact: WorkerFact, run: FarmRunFact, now: number): WorkerState {
  const turn = fact.turn;
  if (fact.needsOwner) return 'needs-owner';
  if (turn?.status === 'waiting') return 'needs-owner';
  if (turn?.status === 'failed') return 'failed';
  if (turn?.status === 'cancelled') return 'needs-owner';
  // Finished needs the recorded result as its evidence: a closed task with nothing
  // recorded, and a cancelled task however its turn ended, are questions for the owner,
  // never results. Counting either as finished is how a fallen worker gets crowned.
  if (turn?.status === 'succeeded' && fact.taskState === 'done' && fact.result?.trim())
    return 'finished';
  // A worker whose turn ended but whose task is still open stopped without closing it, which is a
  // question for the owner: nothing is running on it, and nothing says it is finished.
  if (turn?.status === 'succeeded') return 'needs-owner';
  // A run that has stopped leaves an unfinished task with nobody working on it: that is a question
  // for the owner, not something still running.
  if (run.state !== 'running') return 'needs-owner';
  return 'running';
}

/**
 * The state a run closes in, computed from its workers rather than assumed.
 *
 * Done only when every worker finished with a recorded result. A stopped run stays
 * stopped whatever its workers did, because the stop is the owner's word and outranks
 * the outcome. Anything else at quiescence - a failed worker, one needing the owner,
 * one that never started - closes failed, so the run's own state can never say done
 * over a worker that fell.
 */
export function runTerminalState(
  run: FarmRunFact,
  facts: readonly WorkerFact[],
  now: number,
): 'done' | 'failed' | 'stopped' {
  if (run.state === 'stopping' || run.state === 'stopped') return 'stopped';
  if (facts.length > 0 && facts.every((fact) => workerState(fact, run, now) === 'finished'))
    return 'done';
  return 'failed';
}

export function farmReport(
  run: FarmRunFact,
  facts: readonly WorkerFact[],
  now: number,
): FarmAnswer {
  const finished: AnsweredWorker[] = [];
  const failed: AnsweredWorker[] = [];
  const running: AnsweredWorker[] = [];
  const needsYou: AnsweredWorker[] = [];
  let tokens = 0;
  let costUsd = 0;
  let workMs = 0;

  for (const fact of facts) {
    const turn = fact.turn;
    const state = workerState(fact, run, now);
    const tokensFor = (turn?.promptTokens ?? 0) + (turn?.completionTokens ?? 0);
    const wallMs =
      turn?.startedAt && turn?.finishedAt ? Math.max(0, turn.finishedAt - turn.startedAt) : null;
    tokens += tokensFor;
    costUsd += fact.costUsd;
    if (wallMs !== null) workMs += wallMs;
    const answered: AnsweredWorker = {
      taskId: fact.taskId,
      title: fact.title,
      ...(fact.result ? { result: fact.result } : {}),
      tokens: tokensFor,
      costUsd: fact.costUsd,
      wallMs,
    };
    if (state === 'finished') finished.push(answered);
    else if (state === 'failed')
      failed.push({
        ...answered,
        why: turn?.error?.trim() || 'The worker stopped without saying why.',
      });
    else if (state === 'needs-owner')
      needsYou.push({
        ...answered,
        why:
          fact.needsOwner ??
          (turn?.status === 'cancelled'
            ? 'Stopped before it finished; whatever it wrote is in its own folder.'
            : turn?.status === 'waiting'
              ? 'It stopped to ask a question.'
              : turn?.status === 'succeeded' && fact.taskState === 'cancelled'
                ? 'Its task was cancelled, so whatever it wrote is unchecked.'
                : turn?.status === 'succeeded' && fact.taskState === 'done'
                  ? 'It closed its task without recording a result, so there is nothing to check.'
                  : turn?.status === 'succeeded'
                    ? 'It stopped without closing its task, so its result is unchecked.'
                    : 'It never started.'),
      });
    else running.push(answered);
  }

  const runMs = Math.max(0, (run.finishedAt ?? now) - run.startedAt);
  const answer: FarmAnswer = {
    runId: run.id,
    state: run.state,
    ...(run.stoppedBy ? { stoppedBy: run.stoppedBy } : {}),
    finished,
    failed,
    running,
    needsYou,
    totals: {
      workers: facts.length,
      done: finished.length,
      failed: failed.length,
      running: running.length,
      needsYou: needsYou.length,
      tokens,
      costUsd,
      workMs,
      runMs,
      savedMs: Math.max(0, workMs - runMs),
    },
    headline: '',
  };
  answer.headline = headline(answer);
  return answer;
}

function headline(answer: FarmAnswer): string {
  const { totals } = answer;
  const parts = [`${totals.done} of ${totals.workers} done`];
  if (totals.failed) parts.push(`${totals.failed} failed`);
  if (totals.running) parts.push(`${totals.running} still running`);
  if (totals.needsYou) parts.push(`${totals.needsYou} need${totals.needsYou === 1 ? 's' : ''} you`);
  const saving =
    totals.savedMs > 60_000
      ? ` It took ${duration(totals.runMs)} for ${duration(totals.workMs)} of work.`
      : '';
  const stopped = answer.stoppedBy ? ` ${answer.stoppedBy}` : '';
  return `${parts.join(', ')}.${saving}${stopped} Spent ${dollars(totals.costUsd)}.`;
}

/** The answer as lines of text, for the reply the owner actually reads. */
export function farmAnswerLines(answer: FarmAnswer): string[] {
  const lines = [answer.headline];
  for (const worker of answer.finished)
    lines.push(`Done: ${worker.title}${worker.result ? ` - ${firstLine(worker.result)}` : ''}`);
  for (const worker of answer.failed) lines.push(`Failed: ${worker.title} - ${worker.why}`);
  for (const worker of answer.needsYou) lines.push(`Needs you: ${worker.title} - ${worker.why}`);
  for (const worker of answer.running) lines.push(`Still running: ${worker.title}`);
  return lines;
}

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}
