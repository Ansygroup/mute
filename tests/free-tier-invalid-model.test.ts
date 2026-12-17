// A 400 that names a model is our request shape, not the provider being busy.
// Measured 2026-12-17 on soak leg 50070073378: one 400 "Invalid model or alias" at 14:00:48 put
// The only keyless road out for six hours, and the leg made 3 provider calls in 5h46m. A direct
// A/B against the same endpoint: the same request without an empty tools array is a 200.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createRouterState,
  pickRoute as rawPickRoute,
  recordOutcome,
  type FreeProvider,
} from '../src/server/free-tier/router.ts';

const A: FreeProvider = {
  name: 'a-keyless',
  baseUrl: 'http://a',
  model: 'a-1',
  trainingPolicy: 'no',
};

const pickRoute = (
  chain: Parameters<typeof rawPickRoute>[0],
  state: Parameters<typeof rawPickRoute>[1],
  now?: number,
) => rawPickRoute(chain, state, now, { ownerContent: false });

test('a 400 that names a model is a request-shape refusal, not a provider cooldown', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(
    state,
    route,
    { ok: false, status: 400, detail: 'Invalid model or alias: "openai/gpt-6-luna:classic".' },
    now,
  );

  assert.equal(
    route.state.lastReason,
    'request-shape',
    'a refusal of our own request shape is logged as ours, not as provider downtime',
  );
  const guard = route.state.cooldownUntil - now;
  assert.ok(guard > 0, 'there is a short guard so a retry loop cannot hammer the provider');
  assert.ok(guard <= 2 * 60_000, `the guard is ${guard}ms, expected at most two minutes`);
  assert.ok(pickRoute([A], state, now + 2 * 60_000 + 1), 'the road is pickable again after it');
  assert.ok(
    pickRoute([A], state, now + 60 * 60_000),
    'one bad request cannot close the road for an hour',
  );
});

test('a 400 that does not name a model keeps the plain server window', () => {
  const state = createRouterState();
  const now = Date.now();
  const route = pickRoute([A], state, now)!;
  recordOutcome(state, route, { ok: false, status: 400, detail: 'bad request' }, now);
  assert.equal(route.state.lastReason, 'server');
});
