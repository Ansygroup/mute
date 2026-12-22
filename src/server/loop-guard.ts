import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

export const loopEventKinds = [
  'tick',
  'started',
  'finished',
  'blocked',
  'failed',
  'halted',
  'stalled',
  'digest',
] as const;
export type LoopEventKind = (typeof loopEventKinds)[number];

export type LoopEvent = {
  ts: number;
  kind: LoopEventKind;
  project?: string;
  entryId?: string;
  detail?: string;
};

export interface LoopStore {
  add(event: LoopEvent): Promise<void>;
  since(ts: number): Promise<LoopEvent[]>;
  prune(before: number): Promise<void>;
}

export type LoopLimits = {
  maxTurnsPerDay: number;
  maxFailures: number;
  haltMs: number;
  digestHour: number;
};

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const retentionMs = 7 * dayMs;
const detailLimit = 200;

function whole(raw: string | undefined, fallback: number, min: number, max: number) {
  const value = Number(raw);
  return raw?.trim() && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function loopLimits(env: Record<string, string | undefined> = process.env): LoopLimits {
  return {
    maxTurnsPerDay: whole(env.MUTE_LOOP_MAX_TURNS_PER_DAY, 24, 1, 1000),
    maxFailures: whole(env.MUTE_LOOP_MAX_FAILURES, 3, 1, 20),
    haltMs: whole(env.MUTE_LOOP_HALT_HOURS, 6, 1, 72) * hourMs,
    digestHour: whole(env.MUTE_LOOP_DIGEST_HOUR, 20, 0, 23),
  };
}

export type Admission = { ok: true } | { ok: false; reason: string; detail: string };

export function failureStreak(events: LoopEvent[]) {
  let streak = 0;
  let last = 0;
  for (const event of [...events].sort((a, b) => b.ts - a.ts)) {
    if (event.kind === 'finished') break;
    if (event.kind !== 'failed') continue;
    streak++;
    last = Math.max(last, event.ts);
  }
  return { streak, last };
}

export function admission(events: LoopEvent[], now: number, limits: LoopLimits): Admission {
  const { streak, last } = failureStreak(events);
  if (streak >= limits.maxFailures && now - last < limits.haltMs) {
    const hours = Math.ceil((last + limits.haltMs - now) / hourMs);
    return {
      ok: false,
      detail: 'failures',
      reason: `the loop stopped after ${streak} failed items in a row and tries again in about ${hours} hours`,
    };
  }
  const started = events.filter((e) => e.kind === 'started' && now - e.ts < dayMs).length;
  if (started >= limits.maxTurnsPerDay)
    return {
      ok: false,
      detail: 'daily limit',
      reason: `the loop reached its limit of ${limits.maxTurnsPerDay} starts in 24 hours`,
    };
  return { ok: true };
}

export function stalledFor(lastTick: number, now: number, tickMs: number) {
  return now - lastTick > 2 * tickMs + 60_000;
}

export function digestText(events: LoopEvent[], now: number) {
  const day = events.filter((e) => now - e.ts < dayMs);
  const count = (kind: LoopEventKind) => day.filter((e) => e.kind === kind).length;
  const halted = day.filter((e) => e.kind === 'halted');
  const lines = [
    `Mute loop, last 24 hours: ${count('started')} started, ${count('finished')} finished, ${count('failed')} failed, ${count('blocked')} waiting on you.`,
  ];
  if (halted.length)
    lines.push(
      `The loop paused ${halted.length} time(s): ${[...new Set(halted.map((e) => e.detail))].join(', ')}.`,
    );
  if (count('stalled')) lines.push(`The loop stalled ${count('stalled')} time(s) and was noticed.`);
  return lines.join('\n');
}

export function hasActivity(events: LoopEvent[], now: number) {
  return events.some((e) => now - e.ts < dayMs && e.kind !== 'tick' && e.kind !== 'digest');
}

export function createLoopGuard(options: {
  store: LoopStore;
  limits?: LoopLimits;
  now?: () => number;
  tickMs: number;
  hourOf?: (ts: number) => number | Promise<number>;
  notify?: (text: string) => Promise<void>;
  log?: (event: string, error: unknown) => void;
}) {
  const limits = options.limits ?? loopLimits();
  const now = options.now ?? (() => Date.now());
  const hourOf = options.hourOf ?? ((ts: number) => new Date(ts).getHours());
  const log = options.log ?? (() => {});
  let lastTick = now();
  let stalledSince: number | undefined;

  async function record(kind: LoopEventKind, input: Omit<LoopEvent, 'ts' | 'kind'> = {}) {
    await options.store.add({
      ts: now(),
      kind,
      project: input.project,
      entryId: input.entryId,
      detail: input.detail?.slice(0, detailLimit),
    });
  }

  async function say(text: string) {
    await options.notify?.(text).catch((error: unknown) => log('loop_guard_notify', error));
  }

  async function admit() {
    const events = await options.store.since(now() - dayMs);
    const verdict = admission(events, now(), limits);
    if (verdict.ok) return undefined;
    const recent = events.some(
      (e) => e.kind === 'halted' && e.detail === verdict.detail && now() - e.ts < 6 * hourMs,
    );
    if (!recent) {
      await record('halted', { detail: verdict.detail });
      await say(`Mute's loop paused: ${verdict.reason}.`);
    }
    return verdict.reason;
  }

  async function tick() {
    lastTick = now();
    stalledSince = undefined;
    await record('tick');
  }

  async function watch() {
    const at = now();
    if (stalledFor(lastTick, at, options.tickMs) && stalledSince === undefined) {
      stalledSince = at;
      await record('stalled', {
        detail: `no pass for ${Math.round((at - lastTick) / 60_000)} minutes`,
      });
      await say(
        `Mute's loop looks stalled: no pass for ${Math.round((at - lastTick) / 60_000)} minutes.`,
      );
    }
    if ((await hourOf(at)) < limits.digestHour) return;
    const events = await options.store.since(at - dayMs);
    if (events.some((e) => e.kind === 'digest' && at - e.ts < 20 * hourMs)) return;
    await record('digest');
    await options.store.prune(at - retentionMs);
    if (hasActivity(events, at)) await say(digestText(events, at));
  }

  return { admit, record, tick, watch };
}

export type LoopGuard = ReturnType<typeof createLoopGuard>;

export function createLoopStore(pool: Pool, ownerId: string): LoopStore {
  let initialized: Promise<unknown> | undefined;

  async function ready() {
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'loop-events');
      await client.query(
        `CREATE TABLE IF NOT EXISTS loop_events (
          id uuid PRIMARY KEY, owner_id text NOT NULL,
          ts timestamptz NOT NULL DEFAULT clock_timestamp(),
          kind text NOT NULL CHECK (kind IN (${loopEventKinds.map((k) => `'${k}'`).join(',')})),
          project text, entry_id text, detail text
        )`,
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS loop_events_owner ON loop_events(owner_id,ts)',
      );
    }, pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  }

  return {
    async add(event) {
      await ready();
      await pool.query(
        'INSERT INTO loop_events(id,owner_id,ts,kind,project,entry_id,detail) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [
          randomUUID(),
          ownerId,
          new Date(event.ts),
          event.kind,
          event.project ?? null,
          event.entryId ?? null,
          event.detail ?? null,
        ],
      );
    },
    async since(ts) {
      await ready();
      const result = await pool.query<{
        ts: Date;
        kind: LoopEventKind;
        project: string | null;
        entry_id: string | null;
        detail: string | null;
      }>(
        'SELECT ts,kind,project,entry_id,detail FROM loop_events WHERE owner_id=$1 AND ts>=$2 ORDER BY ts',
        [ownerId, new Date(ts)],
      );
      return result.rows.map((row) => ({
        ts: row.ts.getTime(),
        kind: row.kind,
        project: row.project ?? undefined,
        entryId: row.entry_id ?? undefined,
        detail: row.detail ?? undefined,
      }));
    },
    async prune(before) {
      await ready();
      await pool.query('DELETE FROM loop_events WHERE owner_id=$1 AND ts<$2', [
        ownerId,
        new Date(before),
      ]);
    },
  };
}
