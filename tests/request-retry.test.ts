import assert from 'node:assert/strict';
import test from 'node:test';
import { instrumentFetch } from '../src/server/request-log.ts';

const fake = (statuses: number[]) => {
  let calls = 0;
  return () => {
    const status = statuses[Math.min(calls, statuses.length - 1)]!;
    calls += 1;
    return Promise.resolve({ ok: status < 400, status } as Response);
  };
};

test('a refusal to run two requests at once is tried again and then succeeds', async () => {
  const real = globalThis.fetch;
  const log: string[] = [];
  globalThis.fetch = fake([429, 200]) as typeof globalThis.fetch;
  const waits: number[] = [];
  const restore = instrumentFetch(
    false,
    (line) => log.push(line),
    async (ms) => {
      waits.push(ms);
    },
  );
  try {
    const response = await globalThis.fetch('https://text.pollinations.ai/openai', {});
    assert.equal(response.status, 200);
    // A 429 is what moves the router to the next provider, so the retry here is short and
    // Never waits out the host's own 45-second window.
    assert.ok(
      log.some((line) => line.startsWith('[retry] text.pollinations.ai attempt=1 waited=2000ms')),
      log.join(' | '),
    );
  } finally {
    restore();
    globalThis.fetch = real;
  }
});

test('a request that succeeds first time is not retried', async () => {
  const real = globalThis.fetch;
  const log: string[] = [];
  globalThis.fetch = fake([200]) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => log.push(line),
    async () => {},
  );
  try {
    const response = await globalThis.fetch('https://text.pollinations.ai/openai', {});
    assert.equal(response.status, 200);
    assert.equal(log.filter((line) => line.startsWith('[retry]')).length, 0);
  } finally {
    restore();
    globalThis.fetch = real;
  }
});
