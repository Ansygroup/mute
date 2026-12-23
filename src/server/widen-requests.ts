import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  isWidenSection,
  widenAnswerForMute,
  widenAskMinutes,
  widenDeclineMinutes,
  widenGrantMinutes,
  widenReasonLimit,
  widenSectionLabels,
  widenStatusAt,
  type WidenRequestRecord,
  type WidenSection,
} from '../shared/widen-requests.ts';

type Query = Pick<Pool, 'query'>;

/**
 * A refusal with the status the app already knows how to send.
 *
 * It is defined here rather than imported from the integrations module so this feature carries no
 * dependency of its own: the server's error handler reads `statusCode` off any error.
 */
export class WidenRequestError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'WidenRequestError';
  }
}

const table = `CREATE TABLE IF NOT EXISTS widen_requests (
  id uuid PRIMARY KEY, owner_id text NOT NULL, section text NOT NULL,
  reason text NOT NULL, asked_by text NOT NULL, asked_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  decided_at timestamptz, decided_by text, decision_surface text, closed_at timestamptz,
  expires_at timestamptz NOT NULL
)`;
const tableIndex = `CREATE INDEX IF NOT EXISTS widen_requests_recent
  ON widen_requests(owner_id,section,asked_at DESC)`;

const columns =
  'id,section,reason,asked_by,asked_at,status,decided_at,decided_by,closed_at,expires_at';

interface Row {
  id: string;
  section: string;
  reason: string;
  asked_by: string;
  asked_at: Date | string;
  status: string;
  decided_at: Date | string | null;
  decided_by: string | null;
  closed_at: Date | string | null;
  expires_at: Date | string;
}

const iso = (value: Date | string | null) =>
  value === null ? null : value instanceof Date ? value.toISOString() : value;

function toRecord(row: Row): WidenRequestRecord {
  if (!isWidenSection(row.section))
    throw new WidenRequestError(
      `A stored widening names a surface that no longer exists: ${row.section}`,
      500,
    );
  return {
    id: row.id,
    section: row.section,
    reason: row.reason,
    askedBy: row.asked_by,
    askedAt: iso(row.asked_at)!,
    status: row.status as WidenRequestRecord['status'],
    decidedAt: iso(row.decided_at),
    decidedBy: row.decided_by,
    closedAt: iso(row.closed_at),
    expiresAt: iso(row.expires_at)!,
  };
}

export interface WidenRequestOptions {
  /**
   * Whether Mute drove this window moments ago.
   *
   * A decision taken then cannot be told apart from Mute tapping its own approval, so it is refused.
   * The owner answers a few seconds later, which costs a retry and closes the one hole a card alone
   * leaves open.
   */
  driving?: () => boolean;
  now?: () => number;
}

export interface WidenAskInput {
  section: string;
  /** Mute's own words: what it would change and why. */
  reason: string;
  /** The turn that asked, so the record says who asked as well as when. */
  askedBy: string;
}

export type WidenDecision = 'approved' | 'declined';

/**
 * The request store, the grant it produces, and the routes the Settings page uses.
 *
 * The grant is kept in memory as well as in the record, because the driver's gate asks a
 * synchronous question ("may I touch this surface right now?") on the way into every step and must
 * never wait on a query to answer it. A restart drops every live grant, which is stricter than the
 * record; the record is what the page and Mute read back.
 */
export function createWidenRequests(
  database: Query,
  ownerId: string,
  options: WidenRequestOptions = {},
) {
  const now = options.now ?? Date.now;
  const driving = options.driving ?? (() => false);
  const live = new Map<WidenSection, number>();
  let ready: Promise<unknown> | null = null;

  const initialize = () => (ready ??= database.query(table).then(() => database.query(tableIndex)));

  async function latest(section: WidenSection): Promise<WidenRequestRecord | null> {
    const { rows } = await database.query<Row>(
      `SELECT ${columns} FROM widen_requests WHERE owner_id=$1 AND section=$2
       ORDER BY asked_at DESC LIMIT 1`,
      [ownerId, section],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async function get(id: string): Promise<WidenRequestRecord | null> {
    const { rows } = await database.query<Row>(
      `SELECT ${columns} FROM widen_requests WHERE owner_id=$1 AND id=$2`,
      [ownerId, id],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  /**
   * Mute asking. One open ask per surface, a reason in its own words, and no second ask while the
   * owner is deciding or while a decline still stands.
   */
  async function ask(input: WidenAskInput): Promise<WidenRequestRecord> {
    await initialize();
    if (!isWidenSection(input.section))
      throw new WidenRequestError(
        'Only Rules, Computer use and Privacy & data can be asked for. Everything else Mute may change itself.',
      );
    const section = input.section;
    const reason = input.reason.trim();
    if (reason.length < 10)
      throw new WidenRequestError('Say what you would change and why, in one sentence.');
    if (reason.length > widenReasonLimit)
      throw new WidenRequestError(`Keep the reason under ${widenReasonLimit} characters.`);
    if (granted(section))
      throw new WidenRequestError(
        `${widenSectionLabels[section]} is already open to you. Change what you needed and nothing else.`,
        409,
      );

    const at = now();
    const previous = await latest(section);
    if (previous) {
      const status = widenStatusAt(previous, at);
      const label = widenSectionLabels[section];
      if (status === 'pending')
        throw new WidenRequestError(
          `You already asked to widen ${label} and the owner has not answered. Do not ask again; continue with what you can do without it.`,
          409,
        );
      if (
        status === 'declined' &&
        Date.parse(previous.decidedAt ?? previous.askedAt) + widenDeclineMinutes * 60_000 > at
      )
        throw new WidenRequestError(widenAnswerForMute(previous, at), 403);
    }

    const { rows } = await database.query<Row>(
      `INSERT INTO widen_requests(id,owner_id,section,reason,asked_by,asked_at,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
      [
        randomUUID(),
        ownerId,
        section,
        reason,
        input.askedBy,
        new Date(at),
        new Date(at + widenAskMinutes * 60_000),
      ],
    );
    return toRecord(rows[0]!);
  }

  /**
   * Recent requests, newest first.
   *
   * The limit is generous rather than tight: the newest row per surface is what the page shows, so a
   * limit close to the number of surfaces would let an old row hide a live ask once the owner has
   * ignored a few.
   */
  async function list(): Promise<WidenRequestRecord[]> {
    await initialize();
    const { rows } = await database.query<Row>(
      `SELECT ${columns} FROM widen_requests WHERE owner_id=$1 ORDER BY asked_at DESC LIMIT 200`,
      [ownerId],
    );
    return rows.map(toRecord);
  }

  /** The newest request per surface, which is what the page shows and Mute reads back. */
  async function current(): Promise<WidenRequestRecord[]> {
    const all = await list();
    const seen = new Set<WidenSection>();
    const newest: WidenRequestRecord[] = [];
    for (const request of all) {
      if (seen.has(request.section)) continue;
      seen.add(request.section);
      newest.push(request);
    }
    return newest;
  }

  /**
   * The owner's one tap. The update carries every condition that makes the answer valid, so two
   * taps racing each other cannot both win and an expired request cannot be approved late.
   */
  async function decide(
    id: string,
    decision: WidenDecision,
    surface = 'settings',
  ): Promise<WidenRequestRecord> {
    await initialize();
    if (decision !== 'approved' && decision !== 'declined')
      throw new WidenRequestError('Answer with approved or declined.');
    if (driving())
      throw new WidenRequestError(
        'Mute was driving this window moments ago, so it could be the one tapping. Wait a few seconds and answer again.',
        409,
      );
    const at = now();
    const { rows } = await database.query<Row>(
      `UPDATE widen_requests SET status=$3,decided_at=$4,decided_by='owner',decision_surface=$5
       WHERE id=$1 AND owner_id=$2 AND status='pending' AND expires_at>$4 RETURNING ${columns}`,
      [id, ownerId, decision, new Date(at), surface],
    );
    const row = rows[0];
    if (!row) {
      const existing = await get(id);
      if (!existing) throw new WidenRequestError('That request is no longer here.', 404);
      if (widenStatusAt(existing, at) === 'expired')
        throw new WidenRequestError(
          'That request lapsed before it was answered, so nothing was widened. Mute can ask again.',
          409,
        );
      throw new WidenRequestError('That request was already answered.', 409);
    }
    const record = toRecord(row);
    if (decision === 'approved')
      live.set(record.section, Date.parse(record.decidedAt!) + widenGrantMinutes * 60_000);
    return record;
  }

  /** The owner closing an approval early. It is not a decline: the ask was answered, then ended. */
  async function close(id: string): Promise<WidenRequestRecord> {
    await initialize();
    const { rows } = await database.query<Row>(
      `UPDATE widen_requests SET closed_at=$3
       WHERE id=$1 AND owner_id=$2 AND status='approved' AND closed_at IS NULL RETURNING ${columns}`,
      [id, ownerId, new Date(now())],
    );
    const row = rows[0];
    if (!row) throw new WidenRequestError('That approval is not open.', 409);
    const record = toRecord(row);
    live.delete(record.section);
    return record;
  }

  /**
   * Whether the driver may touch this surface right now.
   *
   * Synchronous on purpose: it is asked on the way into every driven step, and a step must not wait
   * on a query to learn that it is refused.
   */
  function granted(section: string): boolean {
    if (!isWidenSection(section)) return false;
    const until = live.get(section);
    return until !== undefined && until > now();
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/widen-requests', async () => ({ requests: await current() }));

    app.post<{ Params: { id: string } }>('/api/widen-requests/:id/decision', async (request) => {
      const body = (request.body ?? {}) as { decision?: unknown };
      return { request: await decide(request.params.id, body.decision as WidenDecision) };
    });

    app.post<{ Params: { id: string } }>('/api/widen-requests/:id/close', async (request) => ({
      request: await close(request.params.id),
    }));
  }

  return { ask, list, current, decide, close, granted, registerRoutes };
}

export type WidenRequests = ReturnType<typeof createWidenRequests>;
