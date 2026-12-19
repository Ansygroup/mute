import type { Pool } from 'pg';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';
import { verifyAction } from './initiative-verify.ts';
import {
  closeAnsweredOwnerMessages,
  findDueTasks,
  findFailedScheduleRuns,
  findStalledLoop,
  findUnansweredOwnerMessages,
  findUnfinishedTurns,
  findUntouchedProjectItems,
  type WatcherFinding,
} from './initiative-watchers.ts';

/*
 * B6: one sweep over every watcher.
 *
 * It makes no model call, sends nothing and decides nothing. It reads, records what it found as
 * candidates, closes the one thing a watcher must close itself, and writes a single tick so the next
 * sweep knows where it started. Safe to run every five minutes with no budget.
 *
 * A watcher that throws does not take the sweep down with it: the failure is named in the tick's
 * detail and the other watchers still run, because one broken query must not blind the rest.
 */

export interface SweepContext {
  pool: Pool;
  ownerId: string;
  /** The clock, in ms, passed in so a test can move it without waiting. */
  now: number;
  /** How often the sweep is meant to run; the loop guard's own rule is applied against it. */
  tickMs: number;
  /** The previous sweep, so a failure already looked at is not reported again. */
  since: Date;
}

export interface SweepWatcher {
  name: string;
  find(context: SweepContext): Promise<WatcherFinding[]>;
}

export const defaultWatchers: SweepWatcher[] = [
  { name: 'unfinished-turn', find: (c) => findUnfinishedTurns(c.pool, c.ownerId) },
  { name: 'due-task', find: (c) => findDueTasks(c.pool, c.ownerId) },
  { name: 'failed-schedule-run', find: (c) => findFailedScheduleRuns(c.pool, c.ownerId, c.since) },
  { name: 'stalled-loop', find: (c) => findStalledLoop(c.pool, c.ownerId, c.now, c.tickMs) },
  {
    name: 'untouched-project-item',
    find: (c) => findUntouchedProjectItems(c.pool, c.ownerId, projectStaleMs),
  },
  {
    name: 'unanswered-owner-message',
    find: (c) => findUnansweredOwnerMessages(c.pool, c.ownerId, unansweredMs),
  },
];

/** How long a project item may sit untouched before the sweep says so. */
export const projectStaleMs = 3 * 24 * 60 * 60 * 1000;
/** How long an owner message may stay the newest thing in its thread before the sweep says so. */
export const unansweredMs = 15 * 60 * 1000;

/*
 * The sweep's own heartbeat, kept out of `loop_events` on purpose.
 *
 * `loop_events` is the agent loop's record, and `findStalledLoop` reads its ticks to decide whether
 * the loop has stopped passing. A sweep that wrote a tick there would reset the very window the
 * watcher measures: on a five-minute timer the loop would look alive forever and the watcher could
 * never fire in the one situation it exists for. Two heartbeats, two records.
 */
export interface SweepStore {
  last(): Promise<Date | null>;
  add(result: SweepResult): Promise<void>;
}

export function createSweepStore(pool: Pool, ownerId: string): SweepStore {
  let initialized: Promise<unknown> | undefined;
  const ready = async () => {
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'initiative-sweeps');
      await client.query(`CREATE TABLE IF NOT EXISTS initiative_sweeps (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id text NOT NULL,
        ts timestamptz NOT NULL DEFAULT now(),
        found integer NOT NULL,
        recorded integer NOT NULL,
        verified integer NOT NULL DEFAULT 0,
        closed integer NOT NULL,
        failed text[] NOT NULL DEFAULT '{}')`);
      await client.query(
        'ALTER TABLE initiative_sweeps ADD COLUMN IF NOT EXISTS verified integer NOT NULL DEFAULT 0',
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS initiative_sweeps_owner ON initiative_sweeps(owner_id, ts DESC)',
      );
    }, pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  };
  return {
    async last() {
      await ready();
      const row = (
        await pool.query('SELECT max(ts) AS ts FROM initiative_sweeps WHERE owner_id=$1', [ownerId])
      ).rows[0];
      return row?.ts instanceof Date ? row.ts : null;
    },
    async add(result) {
      await ready();
      await pool.query(
        'INSERT INTO initiative_sweeps(owner_id,found,recorded,verified,closed,failed) VALUES($1,$2,$3,$4,$5,$6)',
        [ownerId, result.found, result.recorded, result.verified, result.closed, result.failed],
      );
    },
  };
}

export interface SweepResult {
  found: number;
  recorded: number;
  /** Actions opened by an earlier sweep that were checked against their own watcher this time. */
  verified: number;
  closed: number;
  /** Watchers that threw, by name. Named, never swallowed silently. */
  failed: string[];
}

/**
 * What the sweep does with a finding beyond recording it: it opens an action, and on a later sweep
 * it checks the actions that have had a tick to take effect. Optional, so the observe-only path
 * stays exactly as it was.
 */
export interface SweepActions {
  start(finding: WatcherFinding): Promise<{ id: string; watcher: string; key: string } | undefined>;
  open(): Promise<
    Array<{ id: string; watcher: string; key: string; startedAt: string; verdict: string | null }>
  >;
  recordVerdict(
    id: string,
    verdict: 'confirmed' | 'contradicted' | 'unknown',
    evidence: unknown,
  ): Promise<unknown>;
  /** Puts a contradicted matter back in front of the owner instead of leaving it closed. */
  reopen?(finding: { watcher: string; key: string }): Promise<boolean>;
  /** Counts a contradiction toward the failure streak the loop guard reads. */
  recordFailure?(event: {
    ts: number;
    kind: 'failed';
    project?: string;
    entryId?: string;
    detail?: string;
  }): Promise<unknown>;
}

export function createInitiativeSweep(options: {
  pool: Pool;
  ownerId: string;
  record(finding: WatcherFinding): Promise<unknown>;
  actions?: SweepActions;
  close(context: SweepContext): Promise<string[]>;
  store: SweepStore;
  watchers?: SweepWatcher[];
  tickMs?: number;
  now?: () => number;
}) {
  const watchers = options.watchers ?? defaultWatchers;
  const tickMs = options.tickMs ?? 5 * 60_000;
  const now = options.now ?? Date.now;

  /** The previous sweep, or the start of the window when there has never been one. */
  async function watermark(at: number): Promise<Date> {
    const last = await options.store.last();
    return last ?? new Date(at - 24 * 60 * 60 * 1000);
  }

  return async function sweep(): Promise<SweepResult> {
    const at = now();
    const context: SweepContext = {
      pool: options.pool,
      ownerId: options.ownerId,
      now: at,
      tickMs,
      since: await watermark(at),
    };
    let found = 0;
    let recorded = 0;
    const failed: string[] = [];
    for (const watcher of watchers) {
      let findings: WatcherFinding[];
      try {
        findings = await watcher.find(context);
      } catch {
        failed.push(watcher.name);
        continue;
      }
      found += findings.length;
      for (const finding of findings) {
        await options.record(finding);
        recorded += 1;
        if (!options.actions) continue;
        try {
          await options.actions.start(finding);
        } catch {
          if (!failed.includes('start-action')) failed.push('start-action');
        }
      }
    }
    /*
     * An action is checked on a later sweep, never the one that opened it: the thing it claims to
     * have done has had one tick to take effect, and the check is the watcher's own query rather
     * than a model's opinion.
     */
    let verified = 0;
    if (options.actions) {
      try {
        const open = await options.actions.open();
        for (const action of open) {
          if (action.verdict) continue;
          if (at - Date.parse(action.startedAt) < tickMs) continue;
          const watcher = watchers.find((entry) => entry.name === action.watcher);
          if (!watcher) continue;
          /*
           * The verdict is applied where it is read: a contradiction reopens the matter and counts
           * toward the loop's failure streak, which is what stops a system that keeps being wrong.
           */
          await verifyAction(action, () => watcher.find(context), {
            now: at,
            tickMs,
            since: context.since,
            recordVerdict: (id, verdict, evidence) =>
              options.actions!.recordVerdict(id, verdict, evidence),
            reopen: (finding) =>
              options.actions!.reopen ? options.actions!.reopen(finding) : Promise.resolve(false),
            recordFailure: (event) =>
              options.actions!.recordFailure
                ? options.actions!.recordFailure(event)
                : Promise.resolve(),
          });
          verified += 1;
        }
      } catch {
        if (!failed.includes('verify-action')) failed.push('verify-action');
      }
    }
    let closed: string[] = [];
    try {
      closed = await options.close(context);
    } catch {
      failed.push('close');
    }
    const result = { found, recorded, verified, closed: closed.length, failed };
    await options.store.add(result);
    return result;
  };
}

/** The sweep as the product will run it: our own pool, our own candidates, the loop's own store. */
export function createDefaultSweep(options: {
  pool: Pool;
  ownerId: string;
  record(finding: WatcherFinding): Promise<unknown>;
  actions?: SweepActions;
  tickMs?: number;
  now?: () => number;
}) {
  return createInitiativeSweep({
    ...options,
    store: createSweepStore(options.pool, options.ownerId),
    close: (context) => closeAnsweredOwnerMessages(context.pool, context.ownerId, unansweredMs),
  });
}
