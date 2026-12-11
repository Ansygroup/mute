import assert from 'node:assert/strict';
import test from 'node:test';
import {
  minimumProviderIntervalMs,
  notePaceResult,
  paceBackoffMs,
  paceDelay,
  paceInterval,
  paceIntervalFor,
  soleProviderIntervalMs,
  retryBackoffMs,
  turnWouldOverrun,
} from '../src/server/request-queue.ts';
import { instrumentFetch } from '../src/server/request-log.ts';

// Measured 2026-12-09: 402 FREE_LIMIT at 200, 3,000 and 12,000 characters alike, so the host's
// Own 45-second clock is real. Measured 2026-12-11: waiting it before every request took the first
// Reply of a turn to 88,557 ms, and 3,960 ms with the wait at 1,500. So the wait starts short and
// Grows only when the host refuses.
test('the wait starts at the short interval and grows only on a refusal', () => {
  paceBackoffMs.clear();
  assert.equal(minimumProviderIntervalMs, 1_500);
  assert.equal(soleProviderIntervalMs, 45_000);
  assert.equal(paceInterval(true), 1_500);
  assert.equal(paceInterval(false), 1_500);
  assert.equal(paceIntervalFor('host.test'), 1_500);
  notePaceResult('host.test', 429);
  assert.equal(paceIntervalFor('host.test'), 3_000);
  notePaceResult('host.test', 429);
  assert.equal(paceIntervalFor('host.test'), 6_000);
  notePaceResult('host.test', 403);
  assert.equal(paceIntervalFor('host.test'), 12_000);
  notePaceResult('host.test', 429);
  assert.equal(paceIntervalFor('host.test'), 24_000);
  notePaceResult('host.test', 429);
  assert.equal(paceIntervalFor('host.test'), 45_000, 'the ceiling is the host own clock');
  notePaceResult('host.test', 429);
  assert.equal(paceIntervalFor('host.test'), 45_000, 'a refusal at the ceiling does not pass it');
  notePaceResult('host.test', 'ok');
  assert.equal(paceIntervalFor('host.test'), 1_500, 'a success puts the gap back');
  paceBackoffMs.clear();
});

test('a status that is not a refusal leaves the gap alone', () => {
  paceBackoffMs.clear();
  notePaceResult('other.test', 500);
  notePaceResult('other.test', 402);
  assert.equal(paceIntervalFor('other.test'), 1_500);
  paceBackoffMs.clear();
});

test('the gap is kept per host, so one host refusing does not slow another', () => {
  paceBackoffMs.clear();
  notePaceResult('slow.test', 429);
  assert.equal(paceIntervalFor('slow.test'), 3_000);
  assert.equal(paceIntervalFor('fast.test'), 1_500);
  paceBackoffMs.clear();
});

test('the delay follows the interval the host is on', () => {
  assert.equal(paceDelay(0, 1_000, minimumProviderIntervalMs), 0);
  assert.equal(paceDelay(1_000, 2_000, minimumProviderIntervalMs), 500);
  assert.equal(paceDelay(1_000, 46_000, soleProviderIntervalMs), 0);
  assert.equal(paceDelay(1_000, 2_000, soleProviderIntervalMs), 44_000);
});

test('a retry never fires inside the interval the provider keeps', () => {
  for (const wait of retryBackoffMs) assert.ok(wait >= minimumProviderIntervalMs, String(wait));
});

test('a wait that would outlast the turn is refused instead of taken', () => {
  assert.equal(turnWouldOverrun(1_000, 2_000, 40_000), false);
  assert.equal(turnWouldOverrun(1_000, 100_000, 45_000), true);
});

test('two calls back to back to the same host are paced and both succeed', async () => {
  // A keyed provider in the chain is what makes the short interval the right one.
  process.env.GEMINI_API_KEY = 'test-key';
  const real = globalThis.fetch;
  const log: string[] = [];
  const waits: number[] = [];
  let calls = 0;
  globalThis.fetch = (() => {
    calls += 1;
    return Promise.resolve({ ok: true, status: 200 } as Response);
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => log.push(line),
    async (ms) => {
      waits.push(ms);
    },
  );
  try {
    const first = await globalThis.fetch('https://text.pollinations.ai/openai', {});
    const second = await globalThis.fetch('https://text.pollinations.ai/openai', {});
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(calls, 2);
    assert.ok(
      log.some((line) => line.startsWith('[pace] text.pollinations.ai waited=')),
      log.join(' | '),
    );
    assert.ok(waits.length > 0);
    assert.ok(waits[0]! > 0 && waits[0]! <= minimumProviderIntervalMs, String(waits[0]));
  } finally {
    restore();
    globalThis.fetch = real;
    delete process.env.GEMINI_API_KEY;
  }
});
