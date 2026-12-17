import type { Pool } from 'pg';
import type { LoopStore } from './loop-guard.ts';
import { createLoopStore } from './loop-guard.ts';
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

export interface SweepResult {
  found: number;
  recorded: number;
  closed: number;
  /** Watchers that threw, by name. Named, never swallowed silently. */
  failed: string[];
}

export function createInitiativeSweep(options: {
  pool: Pool;
  ownerId: string;
  record(finding: WatcherFinding): Promise<unknown>;
  close(context: SweepContext): Promise<string[]>;
  store: Pick<LoopStore, 'add' | 'since'>;
  watchers?: SweepWatcher[];
  tickMs?: number;
  now?: () => number;
}) {
  const watchers = options.watchers ?? defaultWatchers;
  const tickMs = options.tickMs ?? 5 * 60_000;
  const now = options.now ?? Date.now;

  /** The previous sweep's tick, or the start of the window when the loop has never run. */
  async function watermark(at: number): Promise<Date> {
    const events = await options.store.since(at - 24 * 60 * 60 * 1000);
    const ticks = events.filter((event) => event.kind === 'tick');
    const last = ticks.at(-1);
    return new Date(last ? last.ts : at - 24 * 60 * 60 * 1000);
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
      }
    }
    let closed: string[] = [];
    try {
      closed = await options.close(context);
    } catch {
      failed.push('close');
    }
    await options.store.add({
      ts: at,
      kind: 'tick',
      detail: `sweep: ${found} found, ${recorded} recorded, ${closed.length} closed${failed.length ? `, failed: ${failed.join(', ')}` : ''}`,
    });
    return { found, recorded, closed: closed.length, failed };
  };
}

/** The sweep as the product will run it: our own pool, our own candidates, the loop's own store. */
export function createDefaultSweep(options: {
  pool: Pool;
  ownerId: string;
  record(finding: WatcherFinding): Promise<unknown>;
  tickMs?: number;
  now?: () => number;
}) {
  return createInitiativeSweep({
    ...options,
    store: createLoopStore(options.pool, options.ownerId),
    close: (context) => closeAnsweredOwnerMessages(context.pool, context.ownerId, unansweredMs),
  });
}
