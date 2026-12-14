import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILLING_COOLDOWN_MS,
  accountCooling,
  createRouterState,
  pickRoute as rawPickRoute,
  providerKeys,
  recordOutcome,
  type FreeProvider,
} from '../src/server/free-tier/router.ts';

// A key variable can hold several keys of one account. These fixtures stand in for that
// Shape, so a bare call counts as owner content only if the test forgets the option.
const pickRoute = (
  chain: Parameters<typeof rawPickRoute>[0],
  state: Parameters<typeof rawPickRoute>[1],
  now?: number,
) => rawPickRoute(chain, state, now, { ownerContent: false });

const TWO_KEYS = 'KEY_ONE,KEY_TWO';
process.env.ACCOUNT_TWO_KEYS = TWO_KEYS;

const KEYED: FreeProvider = {
  name: 'keyed-two',
  baseUrl: 'http://keyed',
  model: 'keyed-1',
  keyEnv: 'ACCOUNT_TWO_KEYS',
  trainingPolicy: 'no',
};
const NEXT: FreeProvider = {
  name: 'next-keyless',
  baseUrl: 'http://next',
  model: 'next-1',
  trainingPolicy: 'no',
};

test('a 402 for no budget cools the account, so the second key is not tried', () => {
  const state = createRouterState();
  const now = 1_000_000;
  assert.equal(providerKeys(KEYED).length, 2, 'the variable holds two keys');

  const first = pickRoute([KEYED, NEXT], state, now);
  assert.equal(first?.provider.name, 'keyed-two');
  recordOutcome(state, first!, { ok: false, status: 402, detail: 'insufficient credit' }, now);

  assert.equal(accountCooling(state, KEYED, now), true, 'the account is out of budget');
  const after = pickRoute([KEYED, NEXT], state, now + 1);
  assert.equal(after?.provider.name, 'next-keyless', 'the sibling key is skipped, not retried');
  assert.equal(after?.key.id, 'keyless');
});

test('a 402 that names a rate limit is throttling: the sibling key stays usable', () => {
  const state = createRouterState();
  const now = 2_000_000;
  const first = pickRoute([KEYED, NEXT], state, now);
  recordOutcome(
    state,
    first!,
    {
      ok: false,
      status: 402,
      detail:
        '{"status":402,"error":{"code":"FREE_LIMIT","message":"Free limit reached: 1 reply every 45 seconds per IP. Retry after 40s"}}',
    },
    now,
  );

  assert.equal(first?.state.lastReason, 'quota');
  assert.equal(accountCooling(state, KEYED, now), false, 'a throttle is not an empty account');
  const second = pickRoute([KEYED, NEXT], state, now + 1);
  assert.equal(second?.provider.name, 'keyed-two', 'the other key of the account is still tried');
  assert.notEqual(second?.key.id, first?.key.id);
});

test('the account cooldown ends when the billing window ends', () => {
  const state = createRouterState();
  const now = 3_000_000;
  const first = pickRoute([KEYED, NEXT], state, now);
  recordOutcome(state, first!, { ok: false, status: 402, detail: 'payment required' }, now);

  assert.equal(accountCooling(state, KEYED, now + BILLING_COOLDOWN_MS - 1), true);
  assert.equal(accountCooling(state, KEYED, now + BILLING_COOLDOWN_MS), false);
  const later = pickRoute([KEYED, NEXT], state, now + BILLING_COOLDOWN_MS);
  assert.equal(later?.provider.name, 'keyed-two', 'the account is back in the chain');
});

test('one served request clears the account cooldown', () => {
  const state = createRouterState();
  const now = 4_000_000;
  const first = pickRoute([KEYED, NEXT], state, now);
  recordOutcome(state, first!, { ok: false, status: 402, detail: 'insufficient credit' }, now);
  assert.equal(accountCooling(state, KEYED, now), true);

  const route = pickRoute([NEXT], state, now);
  recordOutcome(state, route!, { ok: true, status: 200 }, now);
  assert.equal(accountCooling(state, NEXT, now), false, 'a provider that never cooled stays warm');
  assert.equal(accountCooling(state, KEYED, now), true, 'another provider keeps its own cooldown');
});

test('an auth rejection stays on the key that was rejected', () => {
  const state = createRouterState();
  const now = 5_000_000;
  const first = pickRoute([KEYED, NEXT], state, now);
  recordOutcome(state, first!, { ok: false, status: 401, detail: 'invalid api key' }, now);

  assert.equal(first?.state.lastReason, 'auth');
  assert.equal(
    accountCooling(state, KEYED, now),
    false,
    'a rejected key does not condemn the account',
  );
  const second = pickRoute([KEYED, NEXT], state, now + 1);
  assert.equal(second?.provider.name, 'keyed-two');
  assert.notEqual(second?.key.id, first?.key.id, 'the other key of the same variable is tried');
});
