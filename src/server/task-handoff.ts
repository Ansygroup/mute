import type { Pool } from 'pg';
import { z } from 'zod';
import { untrustedBlock } from '../shared/untrusted.ts';
import { protectsGate } from './gates.ts';
import {
  projectMemoryKinds,
  type ProjectMemory,
  type ProjectMemoryEntry,
} from './project-memory.ts';
import { checkProjectWiki, projectWiki } from './project-wiki.ts';
import { projectBrief } from './project-brief.ts';
import { extractionFrom, orderPaths, recordExtraction } from './project-extract.ts';

const line = z.string().trim().min(1).max(200);
const lines = z.array(line).max(20);

export const taskHandoff = z
  .object({
    goal: z.string().trim().min(1).max(500).optional(),
    done: lines.optional(),
    open: lines.optional(),
    decisions: lines.optional(),
    ids: lines.optional(),
  })
  .strict();

export type TaskHandoffInput = z.infer<typeof taskHandoff>;

export function projectOfKey(key: string | null | undefined) {
  const match = /(?:^|:)project:([a-z0-9][a-z0-9-]{0,62}):([0-9a-f-]{36})$/.exec(key ?? '');
  return match ? { project: match[1]!, id: match[2]! } : undefined;
}

export const cancelledFallback = 'stopped before it finished';

function cancelledReflection(project: string, reason: string) {
  const text = reason.trim();
  if (!text || protectsGate(`project-memory/${project}`, text))
    return { kind: 'reflection' as const, title: `cancelled: ${cancelledFallback}` };
  return {
    kind: 'reflection' as const,
    title: `cancelled: ${text}`.slice(0, 200),
    body: text.slice(0, 20_000),
  };
}

export async function recordHandoff(
  memory: Pick<ProjectMemory, 'read' | 'list' | 'write'>,
  activityKey: string | null | undefined,
  raw: unknown,
  cancelled?: string,
) {
  const target = projectOfKey(activityKey);
  const parsed = taskHandoff.safeParse(raw);
  if (!target || (!parsed.success && cancelled === undefined)) return 0;
  const handoff: TaskHandoffInput = parsed.success ? parsed.data : {};
  const item = await memory.read(target.project, target.id);
  if (!item) return 0;
  const existing = await memory.list(target.project, { limit: 1000 });
  if (existing.some((entry) => entry.source === 'handoff' && entry.refId === item.id)) return 0;
  const writes = [
    ...(handoff.decisions ?? []).map((title) => ({ kind: 'decision' as const, title })),
    ...(handoff.open ?? []).map((title) => ({
      kind: 'task' as const,
      title,
      priority: item.priority,
    })),
    ...(cancelled === undefined ? [] : [cancelledReflection(target.project, cancelled)]),
  ];
  let written = 0;
  for (const write of writes) {
    if (protectsGate(`project-memory/${target.project}`, write.title)) continue;
    await memory.write(target.project, { ...write, source: 'handoff', refId: item.id });
    written++;
  }
  return written;
}

export async function recordTaskHandoff(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  memory: Pick<ProjectMemory, 'read' | 'list' | 'write'>,
  taskId: string,
) {
  const row = (
    await pool.query<{
      activity_key: string | null;
      handoff: unknown;
      state: string;
      result: string;
    }>(
      'SELECT activity_key,handoff_brief AS handoff,state,result FROM tasks WHERE id=$1 AND owner_id=$2',
      [taskId, ownerId],
    )
  ).rows[0];
  if (!row) return 0;
  const cancelled = row.state === 'cancelled' ? row.result : undefined;
  return recordHandoff(memory, row.activity_key, row.handoff, cancelled);
}

export async function recordTaskExtraction(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  memory: Pick<ProjectMemory, 'list' | 'write' | 'update'>,
  taskId: string,
) {
  const row = (
    await pool.query<{ activity_key: string | null; result: string }>(
      'SELECT activity_key,result FROM tasks WHERE id=$1 AND owner_id=$2',
      [taskId, ownerId],
    )
  ).rows[0];
  const target = projectOfKey(row?.activity_key);
  if (!row || !target) return 0;
  const messages = (
    await pool.query<{ text: string }>(
      `SELECT m.text FROM messages m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
       WHERE u.task_id=$1 AND u.owner_id=$2 AND m.role='user' ORDER BY m.created_at`,
      [taskId, ownerId],
    )
  ).rows;
  const paths = (
    await pool.query<{ path: string; edited: boolean; uses: number }>(
      `SELECT p AS path,
         bool_or(tu.name ~* '(write|edit|create|patch|apply|rename|move)') AS edited,
         count(*)::int AS uses
       FROM tool_usage tu
       JOIN turns u ON u.id=tu.turn_id AND u.owner_id=tu.owner_id
       CROSS JOIN LATERAL unnest(tu.paths) AS p
       WHERE u.task_id=$1 AND u.owner_id=$2 AND tu.paths IS NOT NULL
       GROUP BY p ORDER BY edited DESC, uses DESC, p LIMIT 40`,
      [taskId, ownerId],
    )
  ).rows;
  return recordExtraction(
    memory,
    target.project,
    target.id,
    extractionFrom({
      note: row.result,
      messages: messages.map((message) => message.text),
      paths: orderPaths(paths),
    }),
  );
}

export async function taskProject(pool: Pick<Pool, 'query'>, ownerId: string, turnId: string) {
  const row = (
    await pool.query<{ activity_key: string | null }>(
      'SELECT t.activity_key FROM tasks t JOIN turns u ON u.task_id=t.id AND u.owner_id=t.owner_id WHERE u.id=$1 AND t.owner_id=$2',
      [turnId, ownerId],
    )
  ).rows[0];
  return projectOfKey(row?.activity_key);
}

export const agentEntryLimit = 20;
export const wikiEntryLimit = 100;
export const wikiBodyLimit = 500;
export const wikiCheckShown = 20;

const memoryToolInput = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('write'),
      kind: z.enum(['idea', 'task', 'decision', 'reflection']),
      title: line,
      body: z.string().max(2000).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('list'),
      kind: z.enum(projectMemoryKinds).optional(),
    })
    .strict(),
  z.object({ action: z.literal('brief') }).strict(),
  z.object({ action: z.literal('read'), id: z.string().trim().min(1).max(200) }).strict(),
  z.object({ action: z.literal('export') }).strict(),
  z.object({ action: z.literal('check') }).strict(),
]);

const shown = (entry: ProjectMemoryEntry) => ({
  id: entry.id,
  kind: entry.kind,
  title: entry.title,
  ...(entry.status ? { status: entry.status } : {}),
});

export async function useProjectMemory(
  memory: Pick<ProjectMemory, 'read' | 'list' | 'write'>,
  target: { project: string; id: string },
  raw: unknown,
) {
  const input = memoryToolInput.parse(raw);
  const { project } = target;
  if (input.action === 'read') {
    const entry = await memory.read(project, input.id);
    if (!entry) return 'No such entry in this project.';
    return untrustedBlock('project memory', JSON.stringify({ ...shown(entry), body: entry.body }));
  }
  const existing = await memory.list(project, { limit: 1000 });
  if (input.action === 'brief')
    return untrustedBlock('project brief', projectBrief(project, existing));
  if (input.action === 'export')
    return untrustedBlock(
      'project wiki',
      projectWiki(project, existing.slice(0, wikiEntryLimit), {
        bodyLimit: wikiBodyLimit,
        truncated: existing.length > wikiEntryLimit,
      }),
    );
  if (input.action === 'check') {
    const report = checkProjectWiki(project, existing);
    return untrustedBlock(
      'project wiki check',
      JSON.stringify({
        entries: report.entries,
        truncated: existing.length >= 1000,
        limits: report.limits,
        counts: {
          broken: report.broken.length,
          orphans: report.orphans.length,
          stale: report.stale.length,
        },
        broken: report.broken.slice(0, wikiCheckShown),
        orphans: report.orphans.slice(0, wikiCheckShown),
        stale: report.stale.slice(0, wikiCheckShown),
      }),
    );
  }
  if (input.action === 'list')
    return untrustedBlock(
      'project memory',
      JSON.stringify(
        existing
          .filter(
            (entry) =>
              (!input.kind || entry.kind === input.kind) &&
              (entry.status === null || entry.status === 'open'),
          )
          .slice(0, 50)
          .map(shown),
      ),
    );
  const body = input.body?.trim() ?? '';
  if (protectsGate(`project-memory/${project}`, `${input.title}\n${body}`))
    return 'Not saved: this entry would touch the gates.';
  const same = existing.find(
    (entry) =>
      entry.kind === input.kind &&
      entry.title.toLowerCase() === input.title.toLowerCase() &&
      entry.status !== 'done' &&
      entry.status !== 'dropped',
  );
  if (same) return { saved: false, id: same.id, note: 'Already in project memory.' };
  if (
    existing.filter((entry) => entry.source === 'agent' && entry.refId === target.id).length >=
    agentEntryLimit
  )
    return `Not saved: this item already has ${agentEntryLimit} entries from its tasks.`;
  const item = await memory.read(project, target.id);
  if (!item) return 'Not saved: the item this task works on is no longer in project memory.';
  const entry = await memory.write(project, {
    kind: input.kind,
    title: input.title,
    body,
    ...(input.kind === 'idea' || input.kind === 'task' ? { priority: item.priority } : {}),
    source: 'agent',
    refId: item.id,
  });
  return { saved: true, id: entry.id };
}
