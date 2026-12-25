import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import pg from 'pg';
import type { Agent, AgentSession, AgentSessionOptions } from '../src/ports/agent.ts';
import { createLoopbackTelephony } from '../src/providers/telephony/loopback.ts';
import {
  createLanes,
  laneAgent,
  laneComputer,
  liveCallLane,
  type Lane,
  type LaneLease,
  type LaneName,
  type Lanes,
} from '../src/server/lanes.ts';
import { createVoiceCalls, voiceCallDigest } from '../src/server/voice-call.ts';
import { fakeComputer, fakeExecution } from './runtime-fixtures.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

function memoryLanes(caps: Record<LaneName, number>) {
  const held: Record<LaneName, number> = { browser: 0, live_call: 0, model: 0 };
  const waiting = new Set<() => void>();
  const classes: Lane[] = [];
  async function tryAcquire(lane: LaneName): Promise<LaneLease | undefined> {
    if (held[lane] >= caps[lane]) return undefined;
    held[lane] += 1;
    let released = false;
    return {
      lane,
      slot: held[lane] - 1,
      release: async () => {
        if (released) return;
        released = true;
        held[lane] -= 1;
        for (const resume of waiting) resume();
      },
    };
  }
  async function acquire(
    lane: LaneName,
    _holder: string,
    signal?: AbortSignal,
    waiterClass: Lane = 'owner',
  ) {
    classes.push(waiterClass);
    for (;;) {
      signal?.throwIfAborted();
      const lease = await tryAcquire(lane);
      if (lease) return lease;
      await new Promise<void>((resolve, reject) => {
        const resume = () => {
          waiting.delete(resume);
          signal?.removeEventListener('abort', stop);
          resolve();
        };
        const stop = () => {
          waiting.delete(resume);
          reject(signal?.reason);
        };
        waiting.add(resume);
        signal?.addEventListener('abort', stop, { once: true });
      });
    }
  }
  const lanes: Lanes = { acquire, tryAcquire: (lane) => tryAcquire(lane) };
  return { lanes, held, waiting, classes };
}

function fakeAgent(prompt: (options: AgentSessionOptions) => Promise<void>): Agent {
  return {
    open: async (options) =>
      ({
        resumed: false,
        prompt: () => prompt(options),
        abort: () => {},
        dispose: () => {},
      }) satisfies AgentSession,
    dispose: () => {},
  };
}

const session = (turnId: string) =>
  ({
    ...fakeExecution('thread-lanes', turnId as ReturnType<typeof randomUUID>),
    systemPrompt: 'Synthetic session.',
    tools: [],
  }) as unknown as AgentSessionOptions;

const page = { text: 'Synthetic page', url: 'https://example.com' };

describe('lanes at the call sites', () => {
  test('a browser step waits while the lane is full and runs after the slot is freed', async () => {
    const { lanes, held } = memoryLanes({ browser: 1, live_call: 1, model: 1 });
    const first = gate();
    const ran: string[] = [];
    const computer = laneComputer(
      fakeComputer({
        act: async (threadId) => {
          ran.push(threadId);
          if (threadId === 'thread-a') await first.opened;
          return page;
        },
      }),
      lanes,
    );
    const a = computer.act('thread-a', { action: 'snapshot' });
    await wait(5);
    const b = computer.act('thread-b', { action: 'snapshot' });
    await wait(5);
    assert.deepEqual(ran, ['thread-a']);
    assert.equal(held.browser, 1);
    first.open();
    await Promise.all([a, b]);
    assert.deepEqual(ran, ['thread-a', 'thread-b']);
    assert.equal(held.browser, 0);
  });

  test('a browser step frees its slot when it fails and a stopped wait takes no slot', async () => {
    const { lanes, held, waiting } = memoryLanes({ browser: 1, live_call: 1, model: 1 });
    const first = gate();
    let calls = 0;
    const computer = laneComputer(
      fakeComputer({
        upload: async () => {
          calls += 1;
          await first.opened;
          throw new Error('synthetic upload failure');
        },
      }),
      lanes,
    );
    const input = { selector: '#file', name: 'synthetic.txt', bytes: new Uint8Array([1]) };
    const failing = computer.upload('thread-a', input);
    await wait(5);
    const controller = new AbortController();
    const stopped = computer.upload('thread-b', input, controller.signal);
    await wait(5);
    controller.abort(new Error('step stopped'));
    await assert.rejects(stopped, /step stopped/);
    assert.equal(calls, 1);
    assert.equal(waiting.size, 0);
    first.open();
    await assert.rejects(failing, /synthetic upload failure/);
    assert.equal(held.browser, 0);
  });

  test('model requests wait for a slot, stop waiting on abort and nest without a second slot', async () => {
    const { lanes, held } = memoryLanes({ browser: 1, live_call: 1, model: 1 });
    const first = gate();
    const prompted: string[] = [];
    let agent: Agent = fakeAgent(async () => {});
    const browser = laneComputer(fakeComputer(), lanes);
    agent = laneAgent(
      fakeAgent(async (options) => {
        prompted.push(options.turnId);
        if (options.turnId === 'turn-a') {
          const child = await agent.open(session('turn-a-child'));
          await child.prompt('Synthetic child request.', []);
          await browser.act('thread-a', { action: 'snapshot' });
          assert.equal(held.browser, 0);
          await first.opened;
        }
      }),
      lanes,
    );
    const a = await agent.open(session('turn-a'));
    const b = await agent.open(session('turn-b'));
    const c = await agent.open(session('turn-c'));
    const running = a.prompt('Synthetic request.', []);
    await wait(5);
    assert.deepEqual(prompted, ['turn-a', 'turn-a-child']);
    const waitingB = b.prompt('Synthetic request.', []);
    const waitingC = c.prompt('Synthetic request.', []);
    await wait(5);
    await c.abort();
    await assert.rejects(waitingC, { name: 'AbortError' });
    assert.equal(held.model, 1);
    first.open();
    await Promise.all([running, waitingB]);
    assert.deepEqual(prompted, ['turn-a', 'turn-a-child', 'turn-b']);
    assert.equal(held.model, 0);
  });

  test('a call holds the live call lane until it ends and a busy line keeps its confirmation', async () => {
    const { lanes, held } = memoryLanes({ browser: 1, live_call: 1, model: 1 });
    const telephony = createLoopbackTelephony();
    const claimed = new Set<string>();
    const calls = createVoiceCalls({
      telephony,
      policy: { enabled: true, allowlist: [], testNumbers: telephony.testNumbers },
      from: '+15555550100',
      approved: async () => true,
      claim: async (digest) => !claimed.has(digest) && Boolean(claimed.add(digest)),
      report: () => {},
      lane: liveCallLane(lanes),
    });
    const first = { to: '+15555550199', purpose: 'Synthetic first call', script: 'Say hello.' };
    const second = { ...first, purpose: 'Synthetic second call' };
    const placed = await calls.place(first);
    assert.equal(placed.status, 'started');
    if (placed.status !== 'started') return;
    assert.equal(held.live_call, 1);
    const busy = await calls.place(second);
    assert.equal(busy.status, 'busy');
    assert.equal(claimed.has(voiceCallDigest(busy.plan)), false);
    assert.equal(await placed.call.hangup(), 'completed');
    await wait(5);
    assert.equal(held.live_call, 0);
    const next = await calls.place(second);
    assert.equal(next.status, 'started');
    if (next.status !== 'started') return;
    await next.call.hangup();
    const used = await calls.place(first);
    assert.equal(used.status, 'refused');
    await wait(5);
    assert.equal(held.live_call, 0);
  });

  test('a browser step whose class cannot be read waits as background, not owner', async () => {
    const { lanes, classes } = memoryLanes({ browser: 1, live_call: 1, model: 1 });
    let unreadable = true;
    const computer = laneComputer(fakeComputer(), lanes, async () => {
      if (unreadable) throw new Error('synthetic class lookup failure');
      return 'scheduled';
    });
    await computer.act('thread-a', { action: 'snapshot' });
    unreadable = false;
    await computer.act('thread-b', { action: 'snapshot' });
    assert.deepEqual(classes, ['background', 'scheduled']);
  });
});

describe('capped lanes', { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 }, () => {
  async function fixture() {
    const schema = `test_lanes_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const pool = new pg.Pool({ connectionString: url.toString(), max: 8 });
    return {
      pool,
      async close() {
        await pool.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
      },
    };
  }

  const caps = { browser: 2, live_call: 1, model: 3 };

  test('parallel acquires never go over the cap', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', { caps });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const browser = await Promise.all(
      Array.from({ length: 6 }, (_, index) => lanes.tryAcquire('browser', `turn-${index}`)),
    );
    assert.equal(browser.filter(Boolean).length, 2);
    assert.deepEqual(
      browser.flatMap((lease) => (lease ? [lease.slot] : [])).sort((a, b) => a - b),
      [0, 1],
    );
    const calls = await Promise.all(
      Array.from({ length: 4 }, (_, index) => lanes.tryAcquire('live_call', `call-${index}`)),
    );
    assert.equal(calls.filter(Boolean).length, 1);
    assert.equal(await lanes.held('browser'), 2);
    assert.equal(await lanes.held('live_call'), 1);
    assert.equal(await lanes.held('model'), 0);
    await browser.find(Boolean)!.release();
    assert.equal(await lanes.held('browser'), 1);
    assert.ok(await lanes.tryAcquire('browser', 'turn-again'));
    assert.equal(await lanes.tryAcquire('browser', 'turn-over'), undefined);
  });

  test('releasing twice frees the slot once', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', { caps });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const first = await lanes.tryAcquire('live_call', 'call-a');
    assert.ok(first);
    await first.release();
    const second = await lanes.tryAcquire('live_call', 'call-b');
    assert.ok(second);
    await first.release();
    assert.equal(await lanes.held('live_call'), 1);
    assert.equal(await lanes.tryAcquire('live_call', 'call-c'), undefined);
  });

  test('a lease left by a stopped process expires and the slot is reused', async (t) => {
    const db = await fixture();
    const crashed = createLanes(db.pool, 'owner-lanes', { caps, leaseMs: 400 });
    const next = createLanes(db.pool, 'owner-lanes', { caps, leaseMs: 400 });
    t.after(async () => {
      await next.dispose();
      await db.close();
    });
    assert.ok(await crashed.tryAcquire('live_call', 'call-lost'));
    await crashed.dispose();
    assert.equal(await next.tryAcquire('live_call', 'call-waiting'), undefined);
    await wait(700);
    assert.equal(await next.held('live_call'), 0);
    assert.ok(await next.tryAcquire('live_call', 'call-waiting'));
  });

  test('a held lease is renewed while it is in use', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', { caps, leaseMs: 300 });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const lease = await lanes.tryAcquire('model', 'turn-long');
    assert.ok(lease);
    await wait(900);
    assert.equal(await lanes.held('model'), 1);
    await lease.release();
    assert.equal(await lanes.held('model'), 0);
  });

  test('a lease whose row is taken over reports the loss once and stops renewing', async (t) => {
    const db = await fixture();
    const lost: Array<[LaneName, number]> = [];
    const lanes = createLanes(db.pool, 'owner-lanes', {
      caps,
      leaseMs: 300,
      onLeaseLost: (lane, slot) => {
        lost.push([lane, slot]);
      },
    });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const lease = await lanes.tryAcquire('model', 'turn-lost');
    assert.ok(lease);
    await db.pool.query(
      `UPDATE lane_slots
       SET lease_id = NULL, holder = NULL, holder_class = NULL, expires_at = NULL
       WHERE owner_id = 'owner-lanes' AND lane = 'model' AND slot = $1`,
      [lease.slot],
    );
    for (let attempt = 0; attempt < 50 && lost.length === 0; attempt += 1) await wait(50);
    assert.deepEqual(lost, [['model', lease.slot]]);
    await wait(400);
    assert.deepEqual(lost, [['model', lease.slot]]);
    const next = await lanes.tryAcquire('model', 'turn-next');
    assert.ok(next);
    assert.equal(next.slot, lease.slot);
    await lease.release();
    assert.equal(await lanes.held('model'), 1);
    await next.release();
    assert.equal(await lanes.held('model'), 0);
  });

  test('a waiter wakes on release through NOTIFY, not by polling', async (t) => {
    const db = await fixture();
    const holder = createLanes(db.pool, 'owner-lanes', { caps, pollMs: 60_000 });
    const waiter = createLanes(db.pool, 'owner-lanes', { caps, pollMs: 60_000 });
    t.after(async () => {
      await holder.dispose();
      await waiter.dispose();
      await db.close();
    });
    const lease = await holder.tryAcquire('live_call', 'call-first');
    assert.ok(lease);
    const started = Date.now();
    const pending = waiter.acquire('live_call', 'call-second');
    await wait(300);
    await lease.release();
    const second = await pending;
    assert.equal(second.slot, 0);
    assert.ok(Date.now() - started < 10_000);
    await second.release();
  });

  test('an aborted waiter stops waiting and takes no slot', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', { caps, pollMs: 60_000 });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const lease = await lanes.tryAcquire('live_call', 'call-first');
    assert.ok(lease);
    const controller = new AbortController();
    const pending = lanes.acquire('live_call', 'call-second', controller.signal);
    await wait(100);
    controller.abort(new Error('turn stopped'));
    await assert.rejects(pending, /turn stopped/);
    await lease.release();
    assert.equal(await lanes.held('live_call'), 0);
  });

  test('withLane releases the slot when the work fails', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', { caps });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    await assert.rejects(
      lanes.withLane('browser', 'turn-fail', undefined, async () => {
        assert.equal(await lanes.held('browser'), 1);
        throw new Error('synthetic failure');
      }),
      /synthetic failure/,
    );
    assert.equal(await lanes.held('browser'), 0);
  });

  test('browser steps wait on the shared lane and wake when a step ends', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', {
      caps: { browser: 1, live_call: 1, model: 1 },
      pollMs: 60_000,
    });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const first = gate();
    const ran: string[] = [];
    const computer = laneComputer(
      fakeComputer({
        act: async (threadId) => {
          ran.push(threadId);
          assert.equal(await lanes.held('browser'), 1);
          if (threadId === 'thread-a') await first.opened;
          return page;
        },
      }),
      lanes,
    );
    const a = computer.act('thread-a', { action: 'snapshot' });
    await wait(200);
    const b = computer.act('thread-b', { action: 'snapshot' });
    await wait(300);
    assert.deepEqual(ran, ['thread-a']);
    first.open();
    await Promise.all([a, b]);
    assert.deepEqual(ran, ['thread-a', 'thread-b']);
    assert.equal(await lanes.held('browser'), 0);
  });

  test('an aborted model request takes no slot on the shared lane', async (t) => {
    const db = await fixture();
    const lanes = createLanes(db.pool, 'owner-lanes', { caps, pollMs: 60_000 });
    t.after(async () => {
      await lanes.dispose();
      await db.close();
    });
    const leases = await Promise.all([1, 2, 3].map((n) => lanes.tryAcquire('model', `turn-${n}`)));
    let prompted = 0;
    const agent = laneAgent(
      fakeAgent(async () => {
        prompted += 1;
      }),
      lanes,
    );
    const opened = await agent.open(session('turn-waiting'));
    const pending = opened.prompt('Synthetic request.', []);
    await wait(200);
    await opened.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(prompted, 0);
    for (const lease of leases) await lease?.release();
    assert.equal(await lanes.held('model'), 0);
  });
});
