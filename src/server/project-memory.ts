import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

export const projectMemoryKinds = ['fact', 'decision', 'task', 'reflection', 'idea'] as const;
export const projectItemStatuses = ['open', 'in_progress', 'blocked', 'done', 'dropped'] as const;
export const projectBlockReasons = ['approval', 'money', 'secret', 'failed'] as const;
export const ownerOnlyBlocks = ['approval', 'money', 'secret'] as const;

export type ProjectMemoryKind = (typeof projectMemoryKinds)[number];
export type ProjectItemStatus = (typeof projectItemStatuses)[number];
export type ProjectBlockReason = (typeof projectBlockReasons)[number];

export type ProjectMemoryEntry = {
  id: string;
  project: string;
  kind: ProjectMemoryKind;
  title: string;
  body: string;
  status: ProjectItemStatus | null;
  blockedBy: ProjectBlockReason | null;
  priority: number;
  source: string | null;
  refId: string | null;
  wakeAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProjectMemory = ReturnType<typeof createProjectMemory>;

const projectKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, {
  message: 'A project key is 1 to 63 lowercase letters, digits or hyphens.',
});
const kind = z.enum(projectMemoryKinds);
const itemStatus = z.enum(projectItemStatuses);
const blockReason = z.enum(projectBlockReasons);
const title = z.string().trim().min(1).max(200);
const body = z.string().max(20_000);
const priority = z.number().int().min(-1_000_000).max(1_000_000);
const reference = z.string().trim().min(1).max(200);
const wakeAt = z.iso.datetime({ offset: true }).nullable();
const maxWakeMs = 30 * 24 * 60 * 60 * 1000;

const entryInput = z
  .object({
    kind,
    title,
    body: body.optional(),
    status: itemStatus.optional(),
    blockedBy: blockReason.nullable().optional(),
    priority: priority.optional(),
    source: reference.nullable().optional(),
    refId: reference.nullable().optional(),
    wakeAt: wakeAt.optional(),
  })
  .strict();

const entryPatch = z
  .object({
    title: title.optional(),
    body: body.optional(),
    status: itemStatus.optional(),
    blockedBy: blockReason.nullable().optional(),
    priority: priority.optional(),
    wakeAt: wakeAt.optional(),
  })
  .strict();

const listInput = z
  .object({
    kind: kind.optional(),
    status: itemStatus.optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  })
  .strict();

const entryId = z.uuid();

type Row = {
  id: string;
  project: string;
  kind: ProjectMemoryKind;
  title: string;
  body: string;
  status: ProjectItemStatus | null;
  blocked_by: ProjectBlockReason | null;
  priority: number;
  source: string | null;
  ref_id: string | null;
  wake_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

function failure(message: string) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function hasStatus(value: ProjectMemoryKind) {
  return value === 'task' || value === 'idea';
}

function checkState(
  entryKind: ProjectMemoryKind,
  status: ProjectItemStatus | null,
  blockedBy: ProjectBlockReason | null,
) {
  if (!hasStatus(entryKind) && status !== null)
    throw failure(`A ${entryKind} entry has no status.`);
  if (status === 'blocked' && blockedBy === null)
    throw failure('A blocked entry needs blockedBy: approval, money, secret or failed.');
  if (status !== 'blocked' && blockedBy !== null)
    throw failure('Only a blocked entry can have blockedBy.');
}

function checkWake(entryKind: ProjectMemoryKind, value: string | null) {
  if (value === null) return;
  if (!hasStatus(entryKind)) throw failure(`A ${entryKind} entry has no wakeAt.`);
  const at = Date.parse(value);
  if (!(at > Date.now())) throw failure('wakeAt must be in the future.');
  if (at - Date.now() > maxWakeMs) throw failure('wakeAt can be at most 30 days ahead.');
}

function entry(row: Row): ProjectMemoryEntry {
  return {
    id: row.id,
    project: row.project,
    kind: row.kind,
    title: row.title,
    body: row.body,
    status: row.status,
    blockedBy: row.blocked_by,
    priority: row.priority,
    source: row.source,
    refId: row.ref_id,
    wakeAt: row.wake_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const columns =
  'id,project,kind,title,body,status,blocked_by,priority,source,ref_id,wake_at,created_at,updated_at';

export function createProjectMemory(pool: Pool, ownerId: string) {
  let initialized: Promise<unknown> | undefined;

  async function ready() {
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'project-memory');
      await client.query(
        `CREATE TABLE IF NOT EXISTS project_memory (
          id uuid PRIMARY KEY, owner_id text NOT NULL, project text NOT NULL,
          kind text NOT NULL CHECK (kind IN ('fact','decision','task','reflection','idea')),
          title text NOT NULL, body text NOT NULL DEFAULT '',
          status text CHECK (status IN ('open','in_progress','blocked','done','dropped')),
          blocked_by text CHECK (blocked_by IN ('approval','money','secret','failed')),
          priority integer NOT NULL DEFAULT 0, source text, ref_id text,
          created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          CHECK ((kind IN ('task','idea')) = (status IS NOT NULL)),
          CHECK ((status = 'blocked') = (blocked_by IS NOT NULL))
        )`,
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS project_memory_owner ON project_memory(owner_id,project,kind,status)',
      );
      await client.query('ALTER TABLE project_memory ADD COLUMN IF NOT EXISTS wake_at timestamptz');
    }, pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  }

  async function write(project: string, raw: unknown) {
    const key = projectKey.parse(project);
    const input = entryInput.parse(raw);
    const status = input.status ?? (hasStatus(input.kind) ? 'open' : null);
    const blockedBy = input.blockedBy ?? null;
    checkState(input.kind, status, blockedBy);
    checkWake(input.kind, input.wakeAt ?? null);
    await ready();
    const result = await pool.query<Row>(
      `INSERT INTO project_memory(id,owner_id,project,kind,title,body,status,blocked_by,priority,source,ref_id,wake_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${columns}`,
      [
        randomUUID(),
        ownerId,
        key,
        input.kind,
        input.title,
        input.body ?? '',
        status,
        blockedBy,
        input.priority ?? 0,
        input.source ?? null,
        input.refId ?? null,
        input.wakeAt ?? null,
      ],
    );
    return entry(result.rows[0]!);
  }

  async function read(project: string, id: string) {
    const key = projectKey.parse(project);
    const parsed = entryId.safeParse(id);
    if (!parsed.success) return undefined;
    await ready();
    const result = await pool.query<Row>(
      `SELECT ${columns} FROM project_memory WHERE owner_id=$1 AND project=$2 AND id=$3`,
      [ownerId, key, parsed.data],
    );
    const row = result.rows[0];
    return row ? entry(row) : undefined;
  }

  async function update(project: string, id: string, raw: unknown) {
    const patch = entryPatch.parse(raw);
    const current = await read(project, id);
    if (!current) return undefined;
    const status = patch.status ?? current.status;
    const blockedBy =
      patch.blockedBy !== undefined
        ? patch.blockedBy
        : status === 'blocked'
          ? current.blockedBy
          : null;
    checkState(current.kind, status, blockedBy);
    if (patch.wakeAt !== undefined) checkWake(current.kind, patch.wakeAt);
    const result = await pool.query<Row>(
      `UPDATE project_memory SET title=$4,body=$5,status=$6,blocked_by=$7,priority=$8,wake_at=$9,updated_at=clock_timestamp()
       WHERE owner_id=$1 AND project=$2 AND id=$3 RETURNING ${columns}`,
      [
        ownerId,
        current.project,
        current.id,
        patch.title ?? current.title,
        patch.body ?? current.body,
        status,
        blockedBy,
        patch.priority ?? current.priority,
        patch.wakeAt !== undefined ? patch.wakeAt : current.wakeAt,
      ],
    );
    const row = result.rows[0];
    return row ? entry(row) : undefined;
  }

  async function list(project: string, raw: unknown = {}) {
    const key = projectKey.parse(project);
    const filter = listInput.parse(raw);
    await ready();
    const result = await pool.query<Row>(
      `SELECT ${columns} FROM project_memory
       WHERE owner_id=$1 AND project=$2 AND ($3::text IS NULL OR kind=$3) AND ($4::text IS NULL OR status=$4)
       ORDER BY priority DESC,created_at,id LIMIT $5`,
      [ownerId, key, filter.kind ?? null, filter.status ?? null, filter.limit ?? 200],
    );
    return result.rows.map(entry);
  }

  async function projects() {
    await ready();
    const result = await pool.query<{ project: string }>(
      'SELECT project FROM project_memory WHERE owner_id=$1 GROUP BY project ORDER BY project COLLATE "C"',
      [ownerId],
    );
    return result.rows.map((row) => row.project);
  }

  return { ready, write, update, read, list, projects };
}
