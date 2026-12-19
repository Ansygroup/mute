import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

/*
 * A follow-up is one open request that Mute carries until it closes.
 *
 * The record answers three questions without the owner having to remember anything: what has been
 * done, what the request is waiting on, and whose turn it is. A request that waits on someone is
 * parked with a time to look again, so its slot frees for other work and nothing depends on the
 * owner coming back to it.
 *
 * The rules live here as plain functions over a store port, so they are proved without a database.
 * The Postgres store at the bottom of the file is the thin part: it stores what the rules decide and
 * decides nothing itself.
 */

export type FollowUpState = 'open' | 'waiting' | 'blocked' | 'done';

/** Whose move it is: Mute's, the owner's, or somebody else's. */
export type WhoseTurn = 'mute' | 'owner' | 'someone-else';

export interface FollowUpStep {
  at: number;
  text: string;
}

export interface FollowUp {
  id: string;
  ownerId: string;
  threadId: string;
  request: string;
  state: FollowUpState;
  whoseTurn: WhoseTurn;
  /** What it is waiting on, in one line. Empty while the turn is Mute's. */
  waitingOn: string | null;
  /** When to look again, in ms. Null means no check is scheduled. */
  nextCheckAt: number | null;
  /** How many times the request has been worked or looked at. */
  attempts: number;
  steps: FollowUpStep[];
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
}

/** The four things a store has to do. A test supplies its own, so no database is needed to run. */
export interface FollowUpStore {
  insert(record: FollowUp): Promise<void>;
  update(id: string, patch: Partial<FollowUp>): Promise<void>;
  get(id: string): Promise<FollowUp | null>;
  list(): Promise<FollowUp[]>;
}

const stateAfter = (record: FollowUp): FollowUp => {
  if (record.state === 'done') throw new Error('This follow-up is closed.');
  return record;
};

export function openFollowUp(
  store: FollowUpStore,
  input: { ownerId: string; threadId: string; request: string; now: number },
): Promise<FollowUp> {
  const record: FollowUp = {
    id: randomUUID(),
    ownerId: input.ownerId,
    threadId: input.threadId,
    request: input.request,
    state: 'open',
    whoseTurn: 'mute',
    waitingOn: null,
    nextCheckAt: null,
    attempts: 0,
    steps: [],
    createdAt: input.now,
    updatedAt: input.now,
    closedAt: null,
  };
  return store.insert(record).then(() => record);
}

/** Records what was done, and optionally when to look again. */
export async function recordStep(
  store: FollowUpStore,
  id: string,
  input: { text: string; now: number; nextCheckAt?: number | null },
): Promise<FollowUp> {
  const record = stateAfter(await mustGet(store, id));
  const next: FollowUp = {
    ...record,
    steps: [...record.steps, { at: input.now, text: input.text }],
    attempts: record.attempts + 1,
    nextCheckAt: input.nextCheckAt === undefined ? record.nextCheckAt : input.nextCheckAt,
    updatedAt: input.now,
  };
  await store.update(id, next);
  return next;
}

/*
 * Parking is how a request waits without holding a slot.
 *
 * A parked request cannot be Mute's turn: waiting on somebody else and waiting on yourself are the
 * same thing as not waiting, and the state would then lie to whoever reads it.
 */
export async function park(
  store: FollowUpStore,
  id: string,
  input: {
    waitingOn: string;
    whoseTurn: Exclude<WhoseTurn, 'mute'>;
    nextCheckAt: number;
    now: number;
    state?: Extract<FollowUpState, 'waiting' | 'blocked'>;
  },
): Promise<FollowUp> {
  const record = stateAfter(await mustGet(store, id));
  const waitingOn = input.waitingOn.trim();
  if (!waitingOn) throw new Error('A parked follow-up has to say what it is waiting on.');
  const next: FollowUp = {
    ...record,
    state: input.state ?? 'waiting',
    whoseTurn: input.whoseTurn,
    waitingOn,
    nextCheckAt: input.nextCheckAt,
    updatedAt: input.now,
  };
  await store.update(id, next);
  return next;
}

/** Puts a parked request back on Mute's desk. */
export async function resume(
  store: FollowUpStore,
  id: string,
  input: { now: number; nextCheckAt?: number | null },
): Promise<FollowUp> {
  const record = stateAfter(await mustGet(store, id));
  const next: FollowUp = {
    ...record,
    state: 'open',
    whoseTurn: 'mute',
    waitingOn: null,
    nextCheckAt: input.nextCheckAt === undefined ? null : input.nextCheckAt,
    updatedAt: input.now,
  };
  await store.update(id, next);
  return next;
}

/**
 * The proof a close needs: a step already recorded that shows the result happened, or the owner
 * saying it happened. A close without one is refused, because "I think I am done" is not a result.
 */
export type CloseEvidence = { kind: 'step'; index: number } | { kind: 'owner'; text: string };

/** Closes it, with the result kept as the last step so the record says how it ended. */
export async function closeFollowUp(
  store: FollowUpStore,
  id: string,
  input: { summary: string; now: number; evidence: CloseEvidence },
): Promise<FollowUp> {
  const record = stateAfter(await mustGet(store, id));
  const proof = await prove(record, input.evidence);
  const next: FollowUp = {
    ...record,
    state: 'done',
    steps: [
      ...record.steps,
      { at: input.now, text: input.summary },
      { at: input.now, text: `closed on ${proof}` },
    ],
    nextCheckAt: null,
    updatedAt: input.now,
    closedAt: input.now,
  };
  await store.update(id, next);
  return next;
}

async function prove(record: FollowUp, evidence: CloseEvidence): Promise<string> {
  if (evidence.kind === 'owner') {
    const text = evidence.text.trim();
    if (!text) throw new Error('An owner confirmation has to say what the owner confirmed.');
    return `the owner's word: ${text}`;
  }
  const step = record.steps[evidence.index];
  if (!step || !step.text.trim())
    throw new Error(`Step ${evidence.index} is not a recorded step, so it cannot be the proof.`);
  return `step ${evidence.index}: ${step.text}`;
}

/**
 * What has stopped moving: an open or parked request with no new step for `windowMs`. It is listed,
 * never closed, so a request that went quiet is visible in the report instead of disappearing.
 */
export async function stalledFollowUps(
  store: FollowUpStore,
  now: number,
  windowMs: number,
): Promise<FollowUp[]> {
  const open = (await store.list()).filter((record) => record.state !== 'done');
  return open
    .filter((record) => now - record.updatedAt >= windowMs)
    .sort((left, right) => left.updatedAt - right.updatedAt);
}

/** The requests whose next check has come, oldest first. A parked request keeps its slot free. */
export async function dueFollowUps(store: FollowUpStore, now: number): Promise<FollowUp[]> {
  const open = (await store.list()).filter((record) => record.state !== 'done');
  return open
    .filter((record) => record.nextCheckAt !== null && record.nextCheckAt <= now)
    .sort((left, right) => (left.nextCheckAt ?? 0) - (right.nextCheckAt ?? 0));
}

/** One line the owner can read instead of remembering the request. */
export function describeFollowUp(record: FollowUp): string {
  const parts = [`${record.request} - ${record.state}, ${turn(record.whoseTurn)}`];
  if (record.waitingOn) parts.push(`waiting on ${record.waitingOn}`);
  if (record.nextCheckAt !== null)
    parts.push(`next check ${new Date(record.nextCheckAt).toISOString()}`);
  const last = record.steps.at(-1);
  parts.push(last ? `last step ${last.text}` : 'nothing done yet');
  return parts.join('; ');
}

const turn = (whose: WhoseTurn): string =>
  whose === 'mute'
    ? "Mute's turn"
    : whose === 'owner'
      ? "the owner's turn"
      : "somebody else's turn";

async function mustGet(store: FollowUpStore, id: string): Promise<FollowUp> {
  const record = await store.get(id);
  if (!record) throw new Error(`No follow-up ${id}.`);
  return record;
}

/*
 * The Postgres store. It writes what the rules decided and reads it back, and it never decides.
 *
 * `ownerId` is fixed at construction so a store cannot read another owner's rows by mistake. The
 * table is created on first use, and the state is a text column rather than an enum: a new state
 * must not need a migration to exist.
 */
export function createFollowUpStore(pool: Pool, ownerId: string): FollowUpStore {
  let ready: Promise<unknown> | undefined;
  const initialize = async () => {
    ready ??= pool
      .query(
        `CREATE TABLE IF NOT EXISTS follow_ups (
          id uuid PRIMARY KEY,
          owner_id text NOT NULL,
          thread_id text NOT NULL,
          request text NOT NULL,
          state text NOT NULL,
          whose_turn text NOT NULL,
          waiting_on text,
          next_check_at timestamptz,
          attempts integer NOT NULL DEFAULT 0,
          steps jsonb NOT NULL DEFAULT '[]',
          created_at timestamptz NOT NULL,
          updated_at timestamptz NOT NULL,
          closed_at timestamptz)`,
      )
      .then(() =>
        pool.query(
          'CREATE INDEX IF NOT EXISTS follow_ups_due ON follow_ups(owner_id, state, next_check_at)',
        ),
      )
      .catch((error: unknown) => {
        ready = undefined;
        throw error;
      });
    await ready;
  };
  return {
    async insert(record) {
      await initialize();
      await pool.query(
        `INSERT INTO follow_ups (id, owner_id, thread_id, request, state, whose_turn, waiting_on,
          next_check_at, attempts, steps, created_at, updated_at, closed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          record.id,
          ownerId,
          record.threadId,
          record.request,
          record.state,
          record.whoseTurn,
          record.waitingOn,
          record.nextCheckAt === null ? null : new Date(record.nextCheckAt),
          record.attempts,
          JSON.stringify(record.steps),
          new Date(record.createdAt),
          new Date(record.updatedAt),
          record.closedAt === null ? null : new Date(record.closedAt),
        ],
      );
    },
    async update(id, patch) {
      await initialize();
      const current = await this.get(id);
      if (!current) throw new Error(`No follow-up ${id}.`);
      const next = { ...current, ...patch };
      await pool.query(
        `UPDATE follow_ups SET state=$3, whose_turn=$4, waiting_on=$5, next_check_at=$6,
          attempts=$7, steps=$8, updated_at=$9, closed_at=$10
         WHERE owner_id=$1 AND id=$2`,
        [
          ownerId,
          id,
          next.state,
          next.whoseTurn,
          next.waitingOn,
          next.nextCheckAt === null ? null : new Date(next.nextCheckAt),
          next.attempts,
          JSON.stringify(next.steps),
          new Date(next.updatedAt),
          next.closedAt === null ? null : new Date(next.closedAt),
        ],
      );
    },
    async get(id) {
      await initialize();
      const row = (
        await pool.query('SELECT * FROM follow_ups WHERE owner_id=$1 AND id=$2', [ownerId, id])
      ).rows[0];
      return row ? read(row) : null;
    },
    async list() {
      await initialize();
      const rows = (
        await pool.query(
          `SELECT * FROM follow_ups WHERE owner_id=$1 AND state<>'done' ORDER BY created_at`,
          [ownerId],
        )
      ).rows;
      return rows.map(read);
    },
  };
}

function read(row: Record<string, unknown>): FollowUp {
  const at = (value: unknown) => (value instanceof Date ? value.getTime() : null);
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    threadId: String(row.thread_id),
    request: String(row.request),
    state: String(row.state) as FollowUpState,
    whoseTurn: String(row.whose_turn) as WhoseTurn,
    waitingOn: row.waiting_on === null ? null : String(row.waiting_on),
    nextCheckAt: at(row.next_check_at),
    attempts: Number(row.attempts),
    steps: Array.isArray(row.steps) ? (row.steps as FollowUpStep[]) : [],
    createdAt: at(row.created_at) ?? 0,
    updatedAt: at(row.updated_at) ?? 0,
    closedAt: at(row.closed_at),
  };
}
