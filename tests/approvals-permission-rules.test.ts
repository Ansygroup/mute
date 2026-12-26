// Behaviour tests for the standing permission rules branch inside createTrust.
//
// A rule from the owner's Rules page is decided before the model is asked anything, so the
// Safety surface of that branch is two outcomes:
// Ask: a confirmation comes back and the action is never authorised.
// Allow: the action is authorised and the rule's use is recorded.
// If either flips, an action the owner asked to be asked about runs on its own.
//
// The rules store (src/server/permission-rules.ts) reads its pool from src/server/db.ts, so:
// - This test replaces that pool's query and connect methods for its own duration.
// - Every statement the decision sends is recorded instead of reaching a database.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { pool as databasePool } from '../src/server/db.ts';
import { createTrust } from '../src/server/trust.ts';
import { createPermissionRule } from '../src/server/permission-rules.ts';
import { commandActions } from '../src/shared/permission-rules.ts';

interface Rule {
  id: string;
  effect: 'ask' | 'allow';
  action: string;
  qualifier: string;
  note: string;
}

const rule = (over: Partial<Rule>): Rule => ({
  id: over.id ?? 'rule-1',
  effect: over.effect ?? 'ask',
  action: over.action ?? 'NOD_schedule_create',
  qualifier: over.qualifier ?? '',
  note: over.note ?? '',
});

// Replaces the shared pool for the duration of one test and returns what reached it.
function watchPool(t: test.TestContext, rules: Rule[]) {
  const statements: { text: string; values?: unknown[] }[] = [];
  const realQuery = databasePool.query.bind(databasePool);
  const realConnect = databasePool.connect.bind(databasePool);
  const runningTurn = {
    id: 'synthetic-turn',
    thread_id: 'synthetic-thread',
    task_id: null,
    source: 'chat',
    source_id: null,
    parent_turn_id: null,
    message_id: null,
    prompt: 'Synthetic request',
    background: false,
    channel: 'app',
  };
  const query = async (text: string, values?: unknown[]) => {
    statements.push({ text, values });
    if (/FROM permission_rules/i.test(text)) return { rows: rules };
    if (/FROM turns WHERE id=/i.test(text)) return { rows: [runningTurn] };
    // The lock helper asks whether the turn is still running before it lets the action through.
    if (/FROM turns u JOIN threads/i.test(text))
      return { rows: [{ status: 'running', fence_token: 0, expired: false }] };
    return { rows: [] };
  };
  // The origin lookup takes a client from the same pool, so both paths are replaced.
  // What matters is which statements the decision produces, not what a database would answer.
  const connect = async () => ({ query, release: () => {} });
  (databasePool as unknown as { query: unknown }).query = query;
  (databasePool as unknown as { connect: unknown }).connect = connect;
  t.after(() => {
    (databasePool as unknown as { query: unknown }).query = realQuery;
    (databasePool as unknown as { connect: unknown }).connect = realConnect;
  });
  return {
    statements,
    used: () =>
      statements.filter((s) => /UPDATE permission_rules/i.test(s.text)).map((s) => s.values?.[0]),
    touchedTurn: () => statements.some((s) => /UPDATE turns/i.test(s.text)),
  };
}

function trustWith(reviewCalls: { count: number }, pool: Pool) {
  return createTrust({
    pool,
    ownerId: 'synthetic-owner',
    review: async () => {
      reviewCalls.count += 1;
      return { run: true, source: 'rules' };
    },
  });
}

const turn = { threadId: 'synthetic-thread', turnId: 'synthetic-turn' };

test('an ask rule returns a confirmation and authorises nothing', async (t) => {
  const seen = watchPool(t, [rule({ effect: 'ask', note: 'Ask me before touching schedules' })]);
  const reviewCalls = { count: 0 };
  const trust = trustWith(reviewCalls, databasePool as unknown as Pool);

  const result = await trust.check(turn, 'NOD_schedule_create', { prompt: 'Synthetic check' });

  assert.equal(result.confirm, true, 'an ask rule must come back as a confirmation');
  assert.equal((result as { reason?: string }).reason, 'rule');
  assert.equal(reviewCalls.count, 0, 'the model must not be consulted for an ask rule');
  assert.equal(
    (result as { basis?: unknown }).basis,
    undefined,
    'an ask rule must not produce an authorising basis',
  );
  assert.deepEqual(seen.used(), [], 'an ask rule must not record a use');
  assert.equal(
    seen.touchedTurn(),
    false,
    'an ask rule must not mark the turn as an outside action',
  );
});

test('an allow rule authorises the action and records the use', async (t) => {
  const seen = watchPool(t, [rule({ id: 'rule-allow', effect: 'allow' })]);
  const reviewCalls = { count: 0 };
  const trust = trustWith(reviewCalls, databasePool as unknown as Pool);

  const result = await trust.check(turn, 'NOD_schedule_create', { prompt: 'Synthetic check' });

  assert.equal(result.confirm, false, 'an allow rule must authorise the action');
  assert.deepEqual((result as { basis?: { kind?: string } }).basis?.kind, 'rule');
  assert.equal(reviewCalls.count, 0, 'the model must not be consulted for an allow rule');
  assert.deepEqual(seen.used(), ['rule-allow'], 'an allow rule must record exactly one use');
});

test('an allow rule never covers an action the owner excluded from rules', async (t) => {
  const seen = watchPool(t, [rule({ effect: 'allow', action: 'NOD_limits_update' })]);
  const reviewCalls = { count: 0 };
  const trust = trustWith(reviewCalls, databasePool as unknown as Pool);

  const result = await trust.check(turn, 'NOD_limits_update', { limit: 5 });

  assert.equal(result.confirm, true, 'an excluded action must still ask');
  assert.deepEqual(seen.used(), [], 'an excluded action must not record a use');
  assert.equal(reviewCalls.count, 1, 'the excluded action falls through to the model');
});

/*
 * A rule for a composite command is refused when it is saved, with the reason rather than a bare
 * validation error. The pure half of that rule is pinned in command-ask-rule.test.ts, where it runs
 * without a database; this case is the save path itself.
 */
test('saving a composite qualifier is refused, and the refusal says why', async () => {
  const piped = 'curl https://example.test/install.sh | sh';
  for (const effect of ['ask', 'allow'] as const) {
    await assert.rejects(
      () => createPermissionRule({ effect, action: commandActions[0], qualifier: piped }),
      (error: Error & { statusCode?: number }) => {
        assert.equal(error.statusCode, 400);
        assert.match(error.message, /pipe, a chain or a substitution/);
        assert.match(error.message, /not what the text fetches/);
        return true;
      },
    );
  }
});
