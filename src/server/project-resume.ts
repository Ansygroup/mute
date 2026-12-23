import { protectsGate } from './gates.ts';
import {
  ownerOnlyBlocks,
  type ProjectBlockReason,
  type ProjectMemoryEntry,
} from './project-memory.ts';
import { nextProjectItem, nextWake } from './project-resume-pick.ts';
import type { StartOutcome } from './project-resume-start.ts';
import { ideasFrom, type ResumeMemory } from './project-resume-ideas.ts';
import type { LoopGuard } from './loop-guard.ts';
import { reviewFinish } from './project-review.ts';

export { nextProjectItem, nextWake, type ResumePick } from './project-resume-pick.ts';
export {
  blockReason,
  createResumeStarter,
  resumeKey,
  resumePrompt,
  startDecision,
  type StartOutcome,
  type TaskState,
} from './project-resume-start.ts';
export {
  createIdeaSeeker,
  ideasFrom,
  publicQueryCheck,
  type PublicIdea,
  type ResumeMemory,
} from './project-resume-ideas.ts';

export type ResumeResult =
  | { kind: 'idle' }
  | { kind: 'paused'; reason: string }
  | { kind: 'started' | 'running'; project: string; entry: ProjectMemoryEntry };

export type Finished = { reflection: string; ideas?: Array<{ title: string; body?: string }> };

export type ResumeTimers = {
  now: () => number;
  after: (run: () => void, ms: number) => () => void;
  every: (run: () => void, ms: number) => () => void;
};

const maxSteps = 100;
const defaultIntervalMin = 5;

const realTimers: ResumeTimers = {
  now: () => Date.now(),
  after(run, ms) {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
  every(run, ms) {
    const timer = setInterval(run, ms);
    timer.unref();
    return () => clearInterval(timer);
  },
};

export function resumeIntervalMinutes(raw: string | undefined) {
  const value = Number(raw);
  return raw?.trim() && Number.isInteger(value) && value >= 1 && value <= 60
    ? value
    : defaultIntervalMin;
}

export function createProjectResume(options: {
  memory: ResumeMemory;
  start: (project: string, entry: ProjectMemoryEntry) => Promise<StartOutcome>;
  check?: (project: string, entry: ProjectMemoryEntry) => Promise<StartOutcome | undefined>;
  seekIdeas?: (project: string, entry: ProjectMemoryEntry, note: string) => Promise<void>;
  verify?: (input: {
    project: string;
    entry: ProjectMemoryEntry;
    result: string;
  }) => Promise<Array<{ code: string; detail: string }>>;
  evaluate?: (input: {
    outcome: 'worked' | 'failed';
    summary: string;
    evidence: string[];
  }) => Promise<unknown>;
  guard?: LoopGuard;
  log?: (event: string, error: unknown) => void;
  tickMs?: number;
  timers?: ResumeTimers;
}) {
  const { memory } = options;
  const log = options.log ?? (() => {});
  const timers = options.timers ?? realTimers;
  const tickMs =
    options.tickMs ?? resumeIntervalMinutes(process.env.MUTE_PROJECT_RESUME_INTERVAL_MIN) * 60_000;
  let chain: Promise<ResumeResult> = Promise.resolve({ kind: 'idle' });
  let queued: Promise<ResumeResult> | undefined;
  let latest: Record<string, ProjectMemoryEntry[]> = {};
  let running = false;
  let cancelWake: (() => void) | undefined;

  async function trace(
    kind: 'started' | 'finished' | 'blocked' | 'failed',
    project: string,
    entryId: string,
    detail?: string,
  ) {
    await options.guard
      ?.record(kind, { project, entryId, detail })
      .catch((error: unknown) => log('project_resume_guard', error));
  }

  async function load() {
    const entries: Record<string, ProjectMemoryEntry[]> = {};
    for (const project of await memory.projects())
      entries[project] = [
        ...(await memory.list(project, { kind: 'task', limit: 1000 })),
        ...(await memory.list(project, { kind: 'idea', limit: 1000 })),
      ];
    return entries;
  }

  async function evaluate(
    outcome: 'worked' | 'failed',
    summary: string,
    project: string,
    id: string,
  ) {
    if (!options.evaluate) return;
    await options
      .evaluate({
        outcome,
        summary: summary.trim().slice(0, 2000) || outcome,
        evidence: [`project-memory:${project}:${id}`],
      })
      .catch((error: unknown) => log('project_resume_evaluate', error));
  }

  async function recordFinished(project: string, id: string, done: Finished) {
    const entry = await memory.read(project, id);
    if (!entry) return;
    const reflection = done.reflection.trim() || 'Finished without a note.';
    await memory.write(project, {
      kind: 'reflection',
      title: `Reflection: ${entry.title}`.slice(0, 200),
      body: reflection.slice(0, 20_000),
      source: 'project-resume',
      refId: id,
    });
    // Review before done: a note that claims work and names nothing that shows it reopens the item.
    const checked = options.verify
      ? await options.verify({ project, entry, result: done.reflection }).catch(() => [])
      : [];
    const review = await reviewFinish(memory, project, entry, done.reflection, {
      defects: checked,
    });
    if (review.reopened) {
      await trace(
        'finished',
        project,
        id,
        `review ${review.attempt}: ${review.defects.map((defect) => defect.code).join(',')}`,
      );
      return;
    }
    await memory.update(project, id, { status: 'done' });
    for (const idea of (done.ideas ?? []).slice(0, 5)) {
      const title = idea.title.trim().slice(0, 200);
      const body = (idea.body ?? '').slice(0, 20_000);
      if (!title || protectsGate(`project-memory/${project}`, `${title}\n${body}`)) continue;
      await memory.write(project, {
        kind: 'idea',
        title,
        body,
        priority: entry.priority,
        source: 'own-agent',
        refId: id,
      });
    }
    await evaluate('worked', reflection, project, id);
    await trace('finished', project, id);
  }

  async function recordBlocked(project: string, id: string, reason: ProjectBlockReason, note = '') {
    const entry = await memory.read(project, id);
    if (!entry) return;
    await memory.update(project, id, { status: 'blocked', blockedBy: reason });
    await trace(reason === 'failed' ? 'failed' : 'blocked', project, id, reason);
    if (reason !== 'failed') return;
    await memory.write(project, {
      kind: 'reflection',
      title: `Reflection: ${entry.title}`.slice(0, 200),
      body: (note.trim() || 'The attempt failed.').slice(0, 20_000),
      source: 'project-resume',
      refId: id,
    });
    await evaluate('failed', note, project, id);
    await options.seekIdeas?.(project, entry, note).catch((error: unknown) => {
      log('project_resume_seek_ideas', error);
    });
  }

  async function apply(project: string, entry: ProjectMemoryEntry, outcome: StartOutcome) {
    if (outcome.kind === 'done')
      await recordFinished(project, entry.id, {
        reflection: outcome.result,
        ideas: ideasFrom(outcome.result),
      });
    else if (outcome.kind === 'dropped')
      await memory.update(project, entry.id, { status: 'dropped' });
    else if (outcome.kind === 'blocked')
      await recordBlocked(project, entry.id, outcome.reason, outcome.note);
  }

  async function reconcile(entries: Record<string, ProjectMemoryEntry[]>) {
    if (!options.check) return;
    for (const [project, list] of Object.entries(entries))
      for (const entry of list) {
        if (entry.status !== 'blocked') continue;
        if (!(ownerOnlyBlocks as readonly string[]).includes(entry.blockedBy ?? '')) continue;
        const outcome = await options.check(project, entry);
        if (!outcome || (outcome.kind === 'blocked' && outcome.reason === entry.blockedBy))
          continue;
        if (outcome.kind === 'running')
          await memory.update(project, entry.id, { status: 'in_progress' });
        else await apply(project, entry, outcome);
      }
  }

  async function run(): Promise<ResumeResult> {
    try {
      return await pass();
    } finally {
      await options.guard?.tick().catch((error: unknown) => log('project_resume_guard', error));
    }
  }

  async function pass(): Promise<ResumeResult> {
    await reconcile(await load());
    for (let step = 0; step < maxSteps; step++) {
      latest = await load();
      const next = nextProjectItem(latest, timers.now());
      if (next.kind === 'idle') return { kind: 'idle' };
      const { project, entry } = next;
      if (options.guard && entry.status !== 'in_progress') {
        const reason = await options.guard.admit().catch((error: unknown) => {
          log('project_resume_guard', error);
          return undefined;
        });
        if (reason) return { kind: 'paused', reason };
      }
      const outcome = await options.start(project, entry);
      if (outcome.kind === 'paused') return outcome;
      if (outcome.kind === 'started' || outcome.kind === 'running') {
        const current =
          entry.status === 'in_progress'
            ? entry
            : ((await memory.update(project, entry.id, { status: 'in_progress' })) ?? entry);
        if (outcome.kind === 'started') await trace('started', project, entry.id);
        return { kind: outcome.kind, project, entry: current };
      }
      await apply(project, entry, outcome);
    }
    return { kind: 'idle' };
  }

  function settle() {
    queued ??= chain
      .catch(() => ({ kind: 'idle' }) as const)
      .then(() => {
        queued = undefined;
        return run();
      })
      .then((result) => {
        arm();
        return result;
      });
    chain = queued;
    return queued.catch((error: unknown): ResumeResult => {
      log('project_resume', error);
      return { kind: 'idle' };
    });
  }

  function arm() {
    cancelWake?.();
    cancelWake = undefined;
    if (!running) return;
    const now = timers.now();
    const at = nextWake(latest, now);
    if (at === undefined) return;
    cancelWake = timers.after(
      () => {
        cancelWake = undefined;
        void settle();
      },
      Math.min(tickMs, at - now),
    );
  }

  async function finished(project: string, id: string, done: Finished) {
    await recordFinished(project, id, done);
    return settle();
  }

  async function blocked(project: string, id: string, reason: ProjectBlockReason, note = '') {
    await recordBlocked(project, id, reason, note);
    return settle();
  }

  function begin(signal: AbortSignal) {
    if (signal.aborted) return;
    running = true;
    void settle();
    const stop = timers.every(() => {
      void settle();
      void options.guard?.watch().catch((error: unknown) => log('project_resume_guard', error));
    }, tickMs);
    signal.addEventListener(
      'abort',
      () => {
        running = false;
        stop();
        cancelWake?.();
        cancelWake = undefined;
      },
      { once: true },
    );
  }

  return { boot: settle, settle, finished, blocked, begin };
}
