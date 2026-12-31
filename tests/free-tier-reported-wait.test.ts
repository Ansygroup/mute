import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FAILURE_COOLDOWN_MS,
  createRouterState,
  pickRoute as rawPickRoute,
  recordOutcome,
  soonestReported,
  type FreeProvider,
} from '../src/server/free-tier/router.ts';

/*
 * A sentence that offers a wait may only offer one the provider itself named.
 *
 * `cooldownUntil` holds two different things: a window the provider announced, and one of our own
 * defaults. Quoting the second back as "about five minutes" is how a guess becomes a promise, and
 * that is the defect the size refusal exists to fix. `reportedUntil` is set only for the first kind,
 * and these pin which outcomes set it.
 */

const pickRoute = (
  chain: readonly FreeProvider[],
  state: ReturnType<typeof createRouterState>,
  now?: number,
) => rawPickRoute(chain, state, now, { ownerContent: false });

const A: FreeProvider = {
  name: 'a-keyless',
  baseUrl: 'http://a',
  model: 'a-1',
  trainingPolicy: 'no',
};

test('a retry-after the provider sent is a window a sentence may quote', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(state, route, { ok: false, status: 429, retryAfterMs: 120_000 }, now);
  assert.equal(soonestReported([A], state, now), now + 120_000);
});

test('our own failure cooldown is not reported, so no wait is quoted', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(state, route, { ok: false, status: 500 }, now);
  assert.equal(route.state.cooldownUntil, now + FAILURE_COOLDOWN_MS, 'the road still cools');
  assert.equal(soonestReported([A], state, now), undefined, 'but nothing was named');
});

test('a 402 that names a wait in its body is a reported window', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    route,
    {
      ok: false,
      status: 402,
      detail: '{"code":"RATE_LIMIT","message":"Slow down. Retry after 40s."}',
    },
    now,
  );
  assert.equal(soonestReported([A], state, now), now + 40_000);
});

test('a keyless daily cap reports nothing, because that window is ours', () => {
  const state = createRouterState();
  const now = Date.parse('2026-12-14T10:14:00.000Z');
  const route = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    route,
    {
      ok: false,
      status: 402,
      detail: '{"code":"FREE_LIMIT","message":"Free limit reached: 100 replies a day per IP."}',
    },
    now,
  );
  assert.equal(soonestReported([A], state, now), undefined);
});

test('a success clears the window that was reported', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(state, route, { ok: false, status: 429, retryAfterMs: 60_000 }, now);
  recordOutcome(state, route, { ok: true, status: 200 }, now + 60_001);
  assert.equal(soonestReported([A], state, now + 60_001), undefined);
});
