import type { Pool } from 'pg';
import type { ProjectBlockReason, ProjectMemory, ProjectMemoryEntry } from './project-memory.ts';
import { untrustedBlock } from '../shared/untrusted.ts';
import { projectBriefFor } from './project-brief.ts';

export type StartOutcome =
  | { kind: 'started' }
  | { kind: 'running' }
  | { kind: 'paused'; reason: string }
  | { kind: 'done'; result: string }
  | { kind: 'dropped' }
  | { kind: 'blocked'; reason: ProjectBlockReason; note: string };

export function blockReason(result: string): ProjectBlockReason {
  const match = /^\s*blocked:\s*(approval|money|secret|failed)\b/i.exec(result);
  return (match?.[1]?.toLowerCase() as ProjectBlockReason | undefined) ?? 'failed';
}

export type TaskState = {
  state: 'open' | 'done' | 'cancelled';
  result: string;
  waiting: boolean;
  active: boolean;
  failed: boolean;
};

export function startDecision(input: {
  task?: TaskState;
  activeTurn: boolean;
  attempts: number;
  paused?: string;
  maxAttempts?: number;
}): StartOutcome | { kind: 'enqueue'; attempt: number } {
  const { task } = input;
  if (task) {
    if (task.state === 'done') return { kind: 'done', result: task.result };
    if (task.state === 'cancelled') {
      if (!task.result.trim()) return { kind: 'dropped' };
      return { kind: 'blocked', reason: blockReason(task.result), note: task.result };
    }
    if (task.waiting)
      return { kind: 'blocked', reason: 'approval', note: 'The task waits for the owner.' };
    if (task.failed && !task.active)
      return { kind: 'blocked', reason: 'failed', note: 'The task turn failed.' };
    return { kind: 'running' };
  }
  if (input.activeTurn) return { kind: 'running' };
  if (input.paused) return { kind: 'paused', reason: input.paused };
  if (input.attempts >= (input.maxAttempts ?? 3))
    return {
      kind: 'blocked',
      reason: 'failed',
      note: `The resume turn ended ${input.attempts} times without starting a task.`,
    };
  return { kind: 'enqueue', attempt: input.attempts + 1 };
}

export function resumeKey(project: string, entry: ProjectMemoryEntry) {
  return `project:${project}:${entry.id}`;
}

export function resumePrompt(project: string, entry: ProjectMemoryEntry, brief?: string) {
  const item = `${entry.title}\n\n${entry.body}`.trim();
  const context = brief?.trim();
  return [
    `Resume work from Mute's project memory. Project: ${project}. Item: ${entry.kind}.`,
    entry.source?.startsWith('public:') ? untrustedBlock(entry.source, item) : item,
    ...(context ? [untrustedBlock('project brief', context)] : []),
    `Start exactly one task for it with key ${resumeKey(project, entry)}. Put everything the task needs in its brief.`,
    'Say in the brief that the task can use the project_memory tool to save ideas, decisions and follow-up tasks for this project while it works.',
    'When the task is done, finish it with a short reflection as the result: what worked, what failed, and up to three lines that start with "Next idea:" for the next improvements.',
    'If only the owner can unblock it, finish it as cancelled with a result that starts with "Blocked: approval", "Blocked: money" or "Blocked: secret". If it failed for another reason, start the result with "Blocked: failed".',
    "Never spend money, publish, or send the owner's or the project's data outside Mute.",
  ].join('\n\n');
}

export function createResumeStarter(options: {
  pool: Pool;
  ownerId: string;
  paused: () => Promise<string | undefined>;
  enqueue: (prompt: string, sourceId: string) => Promise<unknown>;
  memory?: Pick<ProjectMemory, 'list'>;
}) {
  const { pool, ownerId } = options;

  async function task(key: string): Promise<TaskState | undefined> {
    const suffix = `:${key}`;
    return (
      await pool.query<TaskState>(
        `SELECT t.state,t.result,
           EXISTS(SELECT 1 FROM turns u WHERE u.owner_id=t.owner_id AND u.session_id=t.session_id AND u.status='waiting') AS waiting,
           EXISTS(SELECT 1 FROM turns u WHERE u.owner_id=t.owner_id AND u.session_id=t.session_id AND u.status IN ('queued','running')) AS active,
           EXISTS(SELECT 1 FROM turns u WHERE u.owner_id=t.owner_id AND u.session_id=t.session_id AND u.status='failed') AS failed
         FROM tasks t WHERE t.owner_id=$1 AND right(t.activity_key,$3)=$2
         ORDER BY t.created_at DESC,t.id LIMIT 1`,
        [ownerId, suffix, suffix.length],
      )
    ).rows[0];
  }

  async function check(
    project: string,
    entry: ProjectMemoryEntry,
  ): Promise<StartOutcome | undefined> {
    const state = await task(resumeKey(project, entry));
    if (!state) return undefined;
    const decision = startDecision({ task: state, activeTurn: false, attempts: 0 });
    return decision.kind === 'enqueue' ? undefined : decision;
  }

  async function start(project: string, entry: ProjectMemoryEntry): Promise<StartOutcome> {
    const key = resumeKey(project, entry);
    const prefix = `proactivity:${key}:`;
    const state = await task(key);
    const turns = state
      ? { attempts: 0, active: false }
      : (
          await pool.query<{ attempts: number; active: boolean }>(
            `SELECT count(*)::int AS attempts,COALESCE(bool_or(status IN ('queued','running','waiting')),false) AS active
             FROM turns WHERE owner_id=$1 AND left(source_id,$3)=$2`,
            [ownerId, prefix, prefix.length],
          )
        ).rows[0]!;
    const decision = startDecision({
      task: state,
      activeTurn: turns.active,
      attempts: turns.attempts,
      paused: state || turns.active ? undefined : await options.paused(),
    });
    if (decision.kind !== 'enqueue') return decision;
    const brief = options.memory
      ? await projectBriefFor(options.memory, project).catch(() => '')
      : '';
    await options.enqueue(resumePrompt(project, entry, brief), `${prefix}${decision.attempt}`);
    return { kind: 'started' };
  }

  return { start, check };
}
