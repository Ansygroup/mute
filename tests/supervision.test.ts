import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

// The supervisor keeps one server process alive: a process that exits is started again, and a
// Process that stops answering its health check is stopped and started again. Both are bounded.

type Outcome = { reason: 'stopped' | 'gave-up'; restarts: number };
type Supervisor = {
  done: Promise<Outcome>;
  stop(): Promise<void>;
  restarts: number;
};
type Health = { port: number; path?: string; headers?: Record<string, string> };
const { supervise } = (await import('../scripts/supervise.mjs' as string)) as {
  supervise(options: {
    command: string;
    args?: string[];
    health?: Health;
    log?(line: string): void;
    restartLimit?: number;
    windowMs?: number;
    backoffMs?: number[];
    killGraceMs?: number;
    healthIntervalMs?: number;
    healthTimeoutMs?: number;
    healthFailures?: number;
    healthStartupMs?: number;
  }): Supervisor;
};

const stayAlive = ['-e', 'setInterval(() => {}, 1000)'];

test('a server that exits is started again, up to the restart limit', async () => {
  const supervisor = supervise({
    command: process.execPath,
    args: ['-e', 'process.exit(1)'],
    restartLimit: 2,
    windowMs: 60_000,
    backoffMs: [10],
    healthIntervalMs: 60_000,
  });
  const outcome = await supervisor.done;
  assert.deepEqual(outcome, { reason: 'gave-up', restarts: 3 });
});

test('a server that stops answering its health check is restarted', async (t) => {
  // Nothing listens on this port, so every probe fails.
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const port = (closed.address() as AddressInfo).port;
  await new Promise<void>((resolve) => closed.close(() => resolve()));

  const supervisor = supervise({
    command: process.execPath,
    args: stayAlive,
    health: { port },
    restartLimit: 5,
    windowMs: 60_000,
    backoffMs: [10],
    killGraceMs: 200,
    healthIntervalMs: 20,
    healthTimeoutMs: 100,
    healthFailures: 2,
    healthStartupMs: 0,
  });
  t.after(() => supervisor.stop());
  for (let waited = 0; supervisor.restarts === 0 && waited < 5_000; waited += 25) await delay(25);
  assert.equal(supervisor.restarts >= 1, true, 'an unresponsive server is restarted');
  await supervisor.stop();
  assert.equal((await supervisor.done).reason, 'stopped');
});

test('a healthy server is left alone and stopping ends it', async (t) => {
  const server = createServer((request, response) => {
    response.writeHead(request.url === '/api/health' ? 200 : 404).end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;

  const supervisor = supervise({
    command: process.execPath,
    args: stayAlive,
    health: { port },
    restartLimit: 5,
    windowMs: 60_000,
    backoffMs: [10],
    killGraceMs: 200,
    healthIntervalMs: 20,
    healthTimeoutMs: 200,
    healthFailures: 2,
    healthStartupMs: 0,
  });
  t.after(() => supervisor.stop());
  await delay(300);
  assert.equal(supervisor.restarts, 0, 'a server that answers is not restarted');
  await supervisor.stop();
  assert.deepEqual(await supervisor.done, { reason: 'stopped', restarts: 0 });
});
