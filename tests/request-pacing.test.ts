import assert from 'node:assert/strict';
import test from 'node:test';
import {
  minimumProviderIntervalMs,
  paceDelay,
  paceInterval,
  soleProviderIntervalMs,
  retryBackoffMs,
  turnWouldOverrun,
} from '../src/server/request-queue.ts';
import { instrumentFetch } from '../src/server/request-log.ts';

// Measured 2026-12-09: 402 FREE_LIMIT at 200, 3,000 and 12,000 characters alike, so the
// Host's own interval is 45 seconds. It is only kept when no other provider can serve.
test('the interval is short with an alternative provider and the host own without one', () => {
  assert.equal(minimumProviderIntervalMs, 1_500);
  assert.equal(soleProviderIntervalMs, 45_000);
  assert.equal(paceInterval(true), 1_500);
  assert.equal(paceInterval(false), 45_000);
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
