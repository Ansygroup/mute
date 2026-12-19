// The surface's state, on the server, one row per session.
//
// The owner's voice, the owner's tap and the agent are three writers, and a card that closes itself
// While someone is typing in it is what three copies of the state produce. So the row is the only
// Copy: the browser sends an intent carrying the revision it read, this module applies it inside a
// Transaction with the row locked, and a writer that read an older revision is refused rather than
// Allowed to overwrite the newer one.
import type { Pool } from 'pg';
import {
  initialState,
  parseIntent,
  reduce,
  type IntentResult,
  type SurfaceState,
} from '../shared/surface.ts';
import { transaction } from './transaction.ts';

const TABLE = `
  create table if not exists surface_state (
    owner_id text not null,
    session_id text not null,
    revision integer not null default 0,
    front_card text,
    cards jsonb not null default '[]'::jsonb,
    closed jsonb not null default '[]'::jsonb,
    composer jsonb not null default '{}'::jsonb,
    cursors jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now(),
    primary key (owner_id, session_id)
  )`;

let ensured: Promise<void> | undefined;

/** Create the table once per process, the way the other stores in this tree do. */
export function ensureSurfaceTable(database: Pool): Promise<void> {
  ensured ??= database.query(TABLE).then(() => undefined);
  return ensured;
}

function rowToState(row: {
  revision: number;
  front_card: string | null;
  cards: SurfaceState['cards'];
  closed: SurfaceState['closed'];
  composer: SurfaceState['composer'];
  cursors: SurfaceState['cursors'];
  updated_at: Date;
}): SurfaceState {
  return {
    revision: row.revision,
    front: row.front_card,
    cards: row.cards ?? [],
    closed: row.closed ?? [],
    composer: {
      expanded: row.composer?.expanded ?? false,
      draft: row.composer?.draft ?? '',
      focus: row.composer?.focus ?? false,
      ...(row.composer?.typing ? { typing: row.composer.typing } : {}),
    },
    cursors: {
      owner: {
        card: row.cursors?.owner?.card ?? null,
        composer: row.cursors?.owner?.composer ?? false,
        at: row.cursors?.owner?.at ?? row.updated_at.toISOString(),
      },
      agent: {
        card: row.cursors?.agent?.card ?? null,
        composer: row.cursors?.agent?.composer ?? false,
        at: row.cursors?.agent?.at ?? row.updated_at.toISOString(),
      },
    },
    updatedAt: row.updated_at.toISOString(),
  };
}

/** What the agent's `surface_read()` and the browser both read. Never creates a row on its own. */
export async function readSurface(
  database: Pool,
  ownerId: string,
  sessionId: string,
): Promise<SurfaceState> {
  await ensureSurfaceTable(database);
  const result = await database.query(
    'select revision, front_card, cards, closed, composer, cursors, updated_at from surface_state where owner_id = $1 and session_id = $2',
    [ownerId, sessionId],
  );
  const row = result.rows[0];
  return row ? rowToState(row) : initialState();
}

/**
 * Apply one intent from the wire. Returns the refusal rather than throwing, because a stale write is
 * An ordinary outcome: the caller re-reads and tries again, and the surface shows nothing happened.
 */
export async function applySurfaceIntent(
  database: Pool,
  ownerId: string,
  sessionId: string,
  payload: unknown,
): Promise<IntentResult> {
  await ensureSurfaceTable(database);
  const intent = parseIntent(payload);
  if (!intent) return { ok: false, reason: 'invalid' };
  return transaction(async (client) => {
    await client.query(
      'insert into surface_state (owner_id, session_id) values ($1, $2) on conflict (owner_id, session_id) do nothing',
      [ownerId, sessionId],
    );
    const current = await client.query(
      'select revision, front_card, cards, closed, composer, cursors, updated_at from surface_state where owner_id = $1 and session_id = $2 for update',
      [ownerId, sessionId],
    );
    const state = rowToState(current.rows[0]);
    const result = reduce(state, intent);
    if (!result.ok) return result;
    await client.query(
      `update surface_state
          set revision = $3, front_card = $4, cards = $5::jsonb, closed = $6::jsonb,
              composer = $7::jsonb, cursors = $9::jsonb, updated_at = $8
        where owner_id = $1 and session_id = $2`,
      [
        ownerId,
        sessionId,
        result.state.revision,
        result.state.front,
        JSON.stringify(result.state.cards),
        JSON.stringify(result.state.closed),
        JSON.stringify(result.state.composer),
        result.state.updatedAt,
        JSON.stringify(result.state.cursors),
      ],
    );
    return result;
  }, database);
}
