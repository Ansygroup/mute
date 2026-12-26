import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Agent } from '../ports/agent.ts';
import type { Computer } from '../ports/computer.ts';
import {
  canStart,
  laneLimits,
  nextLane,
  ownerSlot,
  type Lane,
  type LaneLimits,
  type LaneRequest,
  type QueueState,
} from '../shared/lane-limits.ts';
import { conflictingClaim, type Claim } from '../shared/agent-protocol.ts';
import { browserSessionBudget } from '../shared/browser-budget.ts';
import { lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

export const laneNames = ['browser', 'live_call', 'model'] as const;
export type LaneName = (typeof laneNames)[number];
export type LaneCaps = Record<LaneName, number>;
export const laneChannel = 'nod_lanes';

export type LaneLease = {
  lane: LaneName;
  slot: number;
  release: () => Promise<void>;
};

/** The work a lane is about to touch, in the collaboration kernel's own words. */
export type LaneClaimRequest = {
  project: string;
  agentId: string;
  resources: string[];
};

/** A second lane asked for work a live claim already covers. Refused before it starts. */
export class LaneClaimRefused extends Error {
  readonly heldBy: Claim;

  constructor(heldBy: Claim) {
    super(`${heldBy.agentId} already holds ${heldBy.resources.join(', ')} in ${heldBy.project}`);
    this.name = 'LaneClaimRefused';
    this.heldBy = heldBy;
  }
}

type LaneOptions = {
  caps?: LaneCaps;
  leaseMs?: number;
  pollMs?: number;
  limits?: LaneLimits;
};

function laneCap(value: string | undefined, fallback: number, name: string) {
  if (value === undefined || value.trim() === '') return fallback;
  const cap = Number(value);
  if (!Number.isSafeInteger(cap) || cap < 1)
    throw new Error(`${name} must be a positive whole number.`);
  return cap;
}

export function laneCaps(env: Record<string, string | undefined> = process.env): LaneCaps {
  return {
    // The browser's own live-session budget is the one number: the lane reads it here.
    browser: browserSessionBudget(env),
    live_call: laneCap(env.MUTE_LANE_LIVE_CALLS, 1, 'MUTE_LANE_LIVE_CALLS'),
    model: laneCap(env.MUTE_LANE_MODEL_CONCURRENCY, 4, 'MUTE_LANE_MODEL_CONCURRENCY'),
  };
}

// A browser slot is held by one of three classes of work.
// The owner keeps one, and scheduled or background work can never take it.
export function browserLaneLimits(ceiling: number, requested?: LaneRequest): LaneLimits {
  return laneLimits(
    requested ?? { owner: 1, scheduled: Math.max(0, ceiling - 1), background: 0 },
    ceiling,
  );
}

// Which class may take the next free browser slot.
// A class past the starvation mark goes first, then owner, scheduled, background.
export function nextBrowserClass(
  running: Record<Lane, number>,
  queues: QueueState[],
  limits: LaneLimits,
): Lane | null {
  return nextLane(
    queues.filter(
      (queue) => queue.waiting > 0 && canStart(queue.lane, running[queue.lane] ?? 0, limits),
    ),
  );
}

export type { Lane };

export type SlotDecision = { start: boolean; blockedBy?: 'capacity' | 'class' | 'queue' };

// The browser-slot decision for one waiter, kept pure so a test can prove it.
// Capacity and order come from lane-limits, and inside a class it is first come.
// The ceiling is checked for every class, so no combination of caps can put more
// Holders in the lane than there are slots.
export function browserSlotDecision(input: {
  running: Record<Lane, number>;
  queues: QueueState[];
  limits: LaneLimits;
  waiterClass: Lane;
  ceiling: number;
  arrival?: number;
  oldest?: number;
}): SlotDecision {
  const { running, queues, limits, waiterClass, ceiling, arrival, oldest } = input;
  const total = running.owner + running.scheduled + running.background;
  // The owner's cap follows the queue: the whole ceiling while nothing else waits, its reserved slot once another class does, so one conversation can run two browsers in parallel but never starves a waiter.
  const waiting = (lane: Lane) =>
    queues.filter((queue) => queue.lane === lane).reduce((sum, queue) => sum + queue.waiting, 0);
  const owner = Math.max(ownerSlot, ceiling - waiting('scheduled') - waiting('background'));
  const effective: LaneLimits = { ...limits, owner: Math.min(ceiling, owner) };
  // Background work has no reserved slot.
  // It takes one only when nothing else holds one, so it never blocks a waiter.
  const capacity =
    canStart(waiterClass, running[waiterClass] ?? 0, effective) ||
    (waiterClass === 'background' && total === 0);
  if (!capacity || total + 1 > ceiling) return { start: false, blockedBy: 'capacity' };
  const next = nextBrowserClass(running, queues, effective);
  if (next !== null && next !== waiterClass) return { start: false, blockedBy: 'class' };
  if (arrival !== undefined && oldest !== undefined && oldest < arrival)
    return { start: false, blockedBy: 'queue' };
  return { start: true };
}

export function createLanes(pool: Pool, ownerId: string, options: LaneOptions = {}) {
  const caps = options.caps ?? laneCaps();
  const leaseMs = options.leaseMs ?? 60_000;
  const pollMs = options.pollMs ?? 2000;
  const limits = options.limits ?? browserLaneLimits(caps.browser);
  // Claims are the collaboration kernel's, not a second vocabulary: a lane declares the project and
  // the resources it is about to touch, and the kernel decides whether another live claim covers
  // them. They live in this process because the lease does: the slot is a row, and the claim is the
  // statement the holder made when it took the slot.
  const claims = new Map<string, Claim>();
  const waiters = new Map<LaneName, Set<() => void>>();
  // Arrival time of every browser waiter, by class.
  // A freed slot goes to the class that has waited longest, not the next to poll.
  const browserWaiting = new Map<Lane, number[]>();
  const renewals = new Set<ReturnType<typeof setInterval>>();
  let listener: Promise<PoolClient | undefined> | undefined;
  let initialized: Promise<unknown> | undefined;
  let disposed = false;

  async function ready() {
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'lanes');
      await client.query(
        `CREATE TABLE IF NOT EXISTS lane_slots (
          owner_id text NOT NULL, lane text NOT NULL, slot integer NOT NULL,
          lease_id uuid, holder text, holder_class text, expires_at timestamptz,
          PRIMARY KEY (owner_id, lane, slot)
        )`,
      );
      await client.query(`ALTER TABLE lane_slots ADD COLUMN IF NOT EXISTS holder_class text`);
      await client.query(
        `INSERT INTO lane_slots(owner_id, lane, slot)
         SELECT $1, caps.lane, s.slot
         FROM (VALUES ('browser', $2::int), ('live_call', $3::int), ('model', $4::int)) AS caps(lane, cap),
           generate_series(0, caps.cap - 1) AS s(slot)
         ON CONFLICT DO NOTHING`,
        [ownerId, caps.browser, caps.live_call, caps.model],
      );
    }, pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  }

  function claimKey(claim: { project: string; agentId: string }) {
    return `${claim.project}\u0000${claim.agentId}`;
  }

  function activeClaims(now = Date.now()): Claim[] {
    return [...claims.values()].filter((claim) => claim.expiresAt > now);
  }

  /** Declare what this lane is about to touch, or refuse it because another live claim holds it. */
  function declareClaim(request: LaneClaimRequest, ttlMs = leaseMs): Claim {
    const now = Date.now();
    const held = conflictingClaim({
      project: request.project,
      agentId: request.agentId,
      resources: request.resources,
      claims: activeClaims(now),
      now,
    });
    if (held) throw new LaneClaimRefused(held);
    const claim: Claim = {
      agentId: request.agentId,
      project: request.project,
      resources: [...request.resources],
      expiresAt: now + ttlMs,
    };
    claims.set(claimKey(claim), claim);
    return claim;
  }

  function releaseClaim(request: { project: string; agentId: string }) {
    claims.delete(claimKey(request));
  }

  function wake(lane: LaneName) {
    const waiting = waiters.get(lane);
    if (!waiting) return;
    waiters.delete(lane);
    for (const resume of waiting) resume();
  }

  function onNotification(message: { channel: string; payload?: string }) {
    if (message.channel !== laneChannel) return;
    const lane = laneNames.find((name) => name === message.payload);
    if (lane) wake(lane);
  }

  async function listen() {
    listener ??= pool.connect().then(
      async (client) => {
        client.on('error', () => {
          listener = undefined;
          client.release(true);
        });
        client.on('notification', onNotification);
        await client.query(`LISTEN ${laneChannel}`);
        return client;
      },
      () => {
        listener = undefined;
        return undefined;
      },
    );
    await listener;
  }

  async function release(leaseId: string, timer: ReturnType<typeof setInterval>) {
    clearInterval(timer);
    renewals.delete(timer);
    await pool.query(
      `WITH released AS (
         UPDATE lane_slots
         SET lease_id = NULL, holder = NULL, holder_class = NULL, expires_at = NULL
         WHERE owner_id = $1 AND lease_id = $2 RETURNING lane
       )
       SELECT pg_notify($3, lane) FROM released`,
      [ownerId, leaseId, laneChannel],
    );
  }

  async function runningByClass(): Promise<Record<Lane, number>> {
    const running: Record<Lane, number> = { owner: 0, scheduled: 0, background: 0 };
    const result = await pool.query<{ holder_class: string | null; count: number }>(
      `SELECT holder_class, count(*)::int AS count FROM lane_slots
       WHERE owner_id = $1 AND lane = 'browser' AND lease_id IS NOT NULL AND expires_at > now()
       GROUP BY 1`,
      [ownerId],
    );
    for (const row of result.rows) {
      const name = row.holder_class as Lane | null;
      if (name && name in running) running[name] += row.count;
    }
    return running;
  }

  function browserQueues(): QueueState[] {
    const now = Date.now();
    return [...browserWaiting.entries()]
      .filter(([, arrivals]) => arrivals.length > 0)
      .map(([lane, arrivals]) => ({
        lane,
        waiting: arrivals.length,
        oldestWaitMs: now - Math.min(...arrivals),
      }));
  }

  function joinBrowserQueue(waiterClass: Lane) {
    const arrivals = browserWaiting.get(waiterClass) ?? [];
    const arrival = Date.now();
    arrivals.push(arrival);
    browserWaiting.set(waiterClass, arrivals);
    return {
      arrival,
      leave: () => {
        const current = browserWaiting.get(waiterClass);
        if (!current) return;
        const at = current.indexOf(arrival);
        if (at >= 0) current.splice(at, 1);
        if (current.length === 0) browserWaiting.delete(waiterClass);
      },
    };
  }

  function oldestWaiter(waiterClass: Lane) {
    const arrivals = browserWaiting.get(waiterClass);
    return arrivals && arrivals.length > 0 ? Math.min(...arrivals) : undefined;
  }

  async function tryAcquire(
    lane: LaneName,
    holder: string,
    waiterClass: Lane = 'owner',
    arrival?: number,
    claim?: LaneClaimRequest,
  ): Promise<LaneLease | undefined> {
    if (disposed) throw new Error('The lanes service is closed.');
    // Before the slot, not after: a lane whose resources another live claim covers is refused here,
    // so it never holds a slot it would have to give back.
    const held = claim ? declareClaim(claim) : undefined;
    const drop = () => {
      if (held) releaseClaim(claim!);
    };
    try {
      await ready();
      if (lane === 'browser') {
        const decision = browserSlotDecision({
          running: await runningByClass(),
          queues: browserQueues(),
          limits,
          waiterClass,
          ceiling: caps.browser,
          arrival,
          oldest: oldestWaiter(waiterClass),
        });
        if (!decision.start) {
          drop();
          return undefined;
        }
      }
      const leaseId = randomUUID();
      const result = await pool.query<{ slot: number }>(
        `UPDATE lane_slots SET lease_id = $4, holder = $5, holder_class = $7,
         expires_at = now() + $6::int * interval '1 millisecond'
       WHERE owner_id = $1 AND lane = $2 AND slot = (
         SELECT slot FROM lane_slots
         WHERE owner_id = $1 AND lane = $2 AND slot < $3
           AND (lease_id IS NULL OR expires_at <= now())
         ORDER BY slot LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING slot`,
        [ownerId, lane, caps[lane], leaseId, holder, leaseMs, waiterClass],
      );
      const row = result.rows[0];
      if (!row) {
        drop();
        return undefined;
      }
      const timer = setInterval(
        () => {
          pool
            .query(
              `UPDATE lane_slots SET expires_at = now() + $3::int * interval '1 millisecond'
               WHERE owner_id = $1 AND lease_id = $2`,
              [ownerId, leaseId, leaseMs],
            )
            .catch(() => {});
        },
        Math.max(50, Math.floor(leaseMs / 3)),
      );
      timer.unref();
      renewals.add(timer);
      let released: Promise<void> | undefined;
      function releaseOnce() {
        released ??= release(leaseId, timer).finally(drop);
        return released;
      }
      return { lane, slot: row.slot, release: releaseOnce };
    } catch (error) {
      drop();
      throw error;
    }
  }

  function pause(lane: LaneName, ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', aborted);
        waiters.get(lane)?.delete(done);
      };
      const done = () => {
        cleanup();
        resolve();
      };
      const aborted = () => {
        cleanup();
        reject(signal?.reason);
      };
      const timeout = setTimeout(done, ms);
      signal?.addEventListener('abort', aborted, { once: true });
      const waiting = waiters.get(lane) ?? new Set<() => void>();
      waiting.add(done);
      waiters.set(lane, waiting);
    });
  }

  async function acquire(
    lane: LaneName,
    holder: string,
    signal?: AbortSignal,
    waiterClass: Lane = 'owner',
    claim?: LaneClaimRequest,
  ) {
    if (disposed) throw new Error('The lanes service is closed.');
    // Refused before the queue, the listener and the database: a lane that cannot hold the work
    // never starts waiting for a slot it would have to give back.
    if (claim) declareClaim(claim);
    try {
      await listen();
      const queue = lane === 'browser' ? joinBrowserQueue(waiterClass) : undefined;
      try {
        for (;;) {
          signal?.throwIfAborted();
          const lease = await tryAcquire(lane, holder, waiterClass, queue?.arrival, claim);
          if (lease) {
            if (!signal?.aborted) return lease;
            await lease.release();
            signal.throwIfAborted();
          }
          await pause(lane, pollMs, signal);
        }
      } finally {
        queue?.leave();
      }
    } catch (error) {
      if (claim) releaseClaim(claim);
      throw error;
    }
  }

  async function withLane<T>(
    lane: LaneName,
    holder: string,
    signal: AbortSignal | undefined,
    work: () => Promise<T>,
    waiterClass: Lane = 'owner',
    claim?: LaneClaimRequest,
  ) {
    const lease = await acquire(lane, holder, signal, waiterClass, claim);
    try {
      return await work();
    } finally {
      await lease.release();
    }
  }

  async function held(lane: LaneName) {
    await ready();
    const result = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM lane_slots
       WHERE owner_id = $1 AND lane = $2 AND slot < $3
         AND lease_id IS NOT NULL AND expires_at > now()`,
      [ownerId, lane, caps[lane]],
    );
    return result.rows[0]?.count ?? 0;
  }

  async function dispose() {
    disposed = true;
    for (const timer of renewals) clearInterval(timer);
    renewals.clear();
    for (const lane of laneNames) wake(lane);
    const client = await listener;
    listener = undefined;
    client?.release(true);
  }

  return {
    caps,
    limits,
    ready,
    tryAcquire,
    acquire,
    withLane,
    held,
    dispose,
    activeClaims,
    declareClaim,
    releaseClaim,
  };
}

export type Lanes = Pick<ReturnType<typeof createLanes>, 'acquire' | 'tryAcquire'>;
export type LaneClassOf = (browserId: string) => Promise<Lane>;

const heldLanes = new AsyncLocalStorage<ReadonlySet<LaneName>>();

async function inLane<T>(
  lanes: Lanes,
  lane: LaneName,
  holder: string,
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
  waiterClass: Lane = 'owner',
) {
  const held = heldLanes.getStore();
  if (held?.has(lane)) return work();
  const lease = await lanes.acquire(lane, holder, signal, waiterClass);
  try {
    return await heldLanes.run(new Set([...(held ?? []), lane]), work);
  } finally {
    await lease.release().catch(() => {});
  }
}

export function laneComputer(base: Computer, lanes: Lanes, classOf?: LaneClassOf): Computer {
  const browser = async <T>(
    browserId: string,
    signal: AbortSignal | undefined,
    work: () => Promise<T>,
  ) => {
    const waiterClass = classOf ? await classOf(browserId).catch(() => 'owner' as Lane) : 'owner';
    return inLane(lanes, 'browser', browserId, signal, work, waiterClass);
  };
  return {
    ...base,
    act: (browserId, input, signal) =>
      browser(browserId, signal, () => base.act(browserId, input, signal)),
    download: (browserId, input, signal) =>
      browser(browserId, signal, () => base.download(browserId, input, signal)),
    upload: (browserId, input, signal) =>
      browser(browserId, signal, () => base.upload(browserId, input, signal)),
  };
}

export function laneAgent(base: Agent, lanes: Lanes): Agent {
  return {
    ...base,
    open: async (options) => {
      const opened = await base.open(options);
      const waiting = new Set<AbortController>();
      const stop = () => {
        for (const controller of waiting)
          controller.abort(new DOMException('The model request was stopped.', 'AbortError'));
      };
      return {
        ...opened,
        abort() {
          stop();
          return opened.abort();
        },
        dispose() {
          stop();
          return opened.dispose();
        },
        async prompt(...args) {
          const controller = new AbortController();
          waiting.add(controller);
          try {
            await inLane(lanes, 'model', options.turnId, controller.signal, () =>
              opened.prompt(...args),
            );
          } finally {
            waiting.delete(controller);
          }
        },
      };
    },
  };
}

export function liveCallLane(lanes: Lanes, holder = 'voice-call') {
  return async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const lease = await lanes.tryAcquire('live_call', holder);
    return lease?.release;
  };
}
