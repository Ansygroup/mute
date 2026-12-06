import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ProtectedGateError, protectsGate } from './gates.ts';
import { selfReviewTitle } from './self-review.ts';

const link = z.url({ protocol: /^https?$/ });

export const marketBrief = z
  .object({
    needs: z.array(z.string().trim().min(1)).min(1),
    competitors: z.array(z.object({ name: z.string().trim().min(1), url: link }).strict()).min(1),
    prices: z
      .array(
        z
          .object({ item: z.string().trim().min(1), price: z.string().trim().min(1), source: link })
          .strict(),
      )
      .min(1),
    weakPoints: z.array(z.string().trim().min(1)).min(1),
    sources: z.array(link).min(1),
  })
  .strict();

export type MarketBrief = z.infer<typeof marketBrief>;

const evaluation = z
  .object({
    outcome: z.enum(['worked', 'failed']),
    summary: z.string().trim().min(1).max(2000),
    evidence: z.array(z.string().trim().min(1).max(2000)).min(1).max(20),
  })
  .strict();

const update = z
  .object({
    kind: z.enum(['playbook', 'skill', 'rule']),
    name: z.string().trim().min(1).max(200),
    body: z.string().max(20_000),
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();

const buildWords =
  /\b(build|builds|building|create|develop|implement|code|program|prototype|ship|launch|scaffold|design|make|new (?:app|tool|feature|page|site|service|product|skill|integration))\b|(?:ابن|ابني|بناء|أنشئ|انشئ|إنشاء|طور|طوّر|تطوير|برمج|برمجة|صمم|صمّم|تصميم|اطلق|أطلق|إطلاق)/iu;

export function isBuildTask(request: {
  title: string;
  key?: string;
  doneWhen?: string;
  brief?: string;
}) {
  if (/^brief:/i.test(request.key ?? '')) return true;
  return buildWords.test([request.title, request.doneWhen ?? '', request.brief ?? ''].join('\n'));
}

export class BriefRequired extends Error {
  readonly notRun = true;
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'BriefRequired';
  }
}

export function createSelfImprovement(options: { pool: Pool; ownerId: string }) {
  const { pool, ownerId } = options;

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS self_evaluations (
        id uuid PRIMARY KEY,
        owner_id text NOT NULL,
        outcome text NOT NULL CHECK (outcome IN ('worked','failed')),
        summary text NOT NULL,
        evidence jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS self_updates (
        owner_id text NOT NULL,
        kind text NOT NULL CHECK (kind IN ('playbook','skill','rule')),
        name text NOT NULL,
        version integer NOT NULL,
        body text NOT NULL,
        previous_body text,
        reason text NOT NULL,
        reverts integer,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (owner_id, kind, name, version)
      );
      CREATE TABLE IF NOT EXISTS self_build_briefs (
        id uuid PRIMARY KEY,
        owner_id text NOT NULL,
        title text NOT NULL,
        brief jsonb NOT NULL,
        task_id uuid,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async function evaluate(raw: unknown) {
    const input = evaluation.parse(raw);
    const id = randomUUID();
    await pool.query(
      'INSERT INTO self_evaluations(id,owner_id,outcome,summary,evidence) VALUES($1,$2,$3,$4,$5)',
      [id, ownerId, input.outcome, input.summary, JSON.stringify(input.evidence)],
    );
    return { id };
  }

  async function evaluations(limit = 50) {
    return (
      await pool.query<{ outcome: string; summary: string; evidence: string[] }>(
        'SELECT outcome,summary,evidence FROM self_evaluations WHERE owner_id=$1 ORDER BY created_at DESC,id LIMIT $2',
        [ownerId, limit],
      )
    ).rows;
  }

  async function current(kind: string, name: string) {
    return (
      await pool.query<{ version: number; body: string }>(
        'SELECT version,body FROM self_updates WHERE owner_id=$1 AND kind=$2 AND name=$3 ORDER BY version DESC LIMIT 1',
        [ownerId, kind, name],
      )
    ).rows[0];
  }

  async function save(input: z.infer<typeof update>, reverts?: number) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `self_updates:${ownerId}:${input.kind}:${input.name}`,
      ]);
      const previous = (
        await client.query<{ version: number; body: string }>(
          'SELECT version,body FROM self_updates WHERE owner_id=$1 AND kind=$2 AND name=$3 ORDER BY version DESC LIMIT 1',
          [ownerId, input.kind, input.name],
        )
      ).rows[0];
      const version = (previous?.version ?? 0) + 1;
      await client.query(
        'INSERT INTO self_updates(owner_id,kind,name,version,body,previous_body,reason,reverts) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          ownerId,
          input.kind,
          input.name,
          version,
          input.body,
          previous?.body ?? null,
          input.reason,
          reverts ?? null,
        ],
      );
      await client.query('COMMIT');
      return { kind: input.kind, name: input.name, version };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function propose(raw: unknown) {
    const input = update.parse(raw);
    if (protectsGate(input.name, input.body)) throw new ProtectedGateError();
    return save(input);
  }

  async function revert(raw: unknown) {
    const input = z
      .object({
        kind: z.enum(['playbook', 'skill', 'rule']),
        name: z.string().trim().min(1).max(200),
        version: z.number().int().positive(),
      })
      .strict()
      .parse(raw);
    const target = (
      await pool.query<{ previous_body: string | null }>(
        'SELECT previous_body FROM self_updates WHERE owner_id=$1 AND kind=$2 AND name=$3 AND version=$4',
        [ownerId, input.kind, input.name, input.version],
      )
    ).rows[0];
    if (!target) throw new Error('That version does not exist.');
    const body = target.previous_body ?? '';
    if (protectsGate(input.name, body)) throw new ProtectedGateError();
    return save(
      {
        kind: input.kind,
        name: input.name,
        body,
        reason: `Revert of version ${input.version}.`,
      },
      input.version,
    );
  }

  async function admitBuildTask(raw: unknown) {
    const input = z
      .object({ title: z.string().trim().min(1).max(200), brief: z.unknown().optional() })
      .strict()
      .parse(raw);
    const brief = marketBrief.safeParse(input.brief);
    if (!brief.success)
      throw new BriefRequired(
        'A self-created build task needs a market brief first: needs, competitors with links, prices with sources, weak points and source links from free public pages. The task did not start.',
      );
    const id = randomUUID();
    await pool.query('INSERT INTO self_build_briefs(id,owner_id,title,brief) VALUES($1,$2,$3,$4)', [
      id,
      ownerId,
      input.title,
      JSON.stringify(brief.data),
    ]);
    return { id, title: input.title, brief: brief.data };
  }

  async function admitTask(
    client: Pick<PoolClient, 'query'>,
    request: { title: string; key?: string; doneWhen?: string; brief?: string },
    taskId: string,
    turnId: string,
  ) {
    const own = await client.query(
      `SELECT 1 FROM schedule_runs WHERE owner_id=$1 AND turn_id=$2 AND title=$3`,
      [ownerId, turnId, selfReviewTitle],
    );
    if (!own.rowCount) return undefined;
    if (!isBuildTask(request)) return true;
    const match = /^brief:([0-9a-f-]{36})$/i.exec(request.key ?? '');
    if (!match)
      throw new BriefRequired(
        'A task you start on your own needs a stored market brief. Save it with self_improve build_brief, then start the task with key brief:<id>. The task did not start.',
      );
    const linked = await client.query(
      'UPDATE self_build_briefs SET task_id=$3 WHERE id=$1 AND owner_id=$2 AND task_id IS NULL RETURNING id',
      [match[1]!.toLowerCase(), ownerId, taskId],
    );
    if (!linked.rowCount)
      throw new BriefRequired(
        'That market brief does not exist or already belongs to another task. The task did not start.',
      );
    return true;
  }

  async function brief(id: string) {
    return (
      await pool.query<{ title: string; brief: MarketBrief; taskId: string | null }>(
        'SELECT title,brief,task_id AS "taskId" FROM self_build_briefs WHERE id=$1 AND owner_id=$2',
        [z.uuid().parse(id), ownerId],
      )
    ).rows[0];
  }

  async function call(action: string, args: Record<string, unknown>) {
    if (action === 'evaluate') return evaluate(args);
    if (action === 'evaluations') return { evaluations: await evaluations() };
    if (action === 'propose') return propose(args);
    if (action === 'revert') return revert(args);
    if (action === 'current') {
      const input = z
        .object({ kind: z.enum(['playbook', 'skill', 'rule']), name: z.string().min(1) })
        .strict()
        .parse(args);
      return (await current(input.kind, input.name)) ?? null;
    }
    if (action === 'build_brief') {
      const admitted = await admitBuildTask(args);
      return { briefId: admitted.id, taskKey: `brief:${admitted.id}` };
    }
    throw new Error('Unknown self_improve action.');
  }

  return {
    initialize,
    evaluate,
    evaluations,
    current,
    propose,
    revert,
    admitBuildTask,
    admitTask,
    brief,
    call,
  };
}
