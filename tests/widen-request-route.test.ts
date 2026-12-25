import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLocalAccess } from '../src/server/access.ts';

/**
 * The decision route, over HTTP.
 *
 * `tests/widen-requests.test.ts` proves the store's rules and `tests/widen-request-wiring.test.ts`
 * reads the files that carry them, but neither of those is the thing the owner's tap actually hits.
 * This is: a real Fastify app, the same access guard the app registers, and a real Postgres behind
 * it, because the route is the one place where a wiring mistake means Mute grants itself a widening
 * and a fake would only prove the fake.
 *
 * The four refusals are the point of the test. Each of them is a way an answer could arrive that
 * nobody gave: an answer while Mute has just driven its own window, a second answer, an answer to a
 * request that lapsed, and an answer for a request that was never asked. Plus the guard in front of
 * all four, which is that a caller without the access key cannot reach the route at all.
 *
 * Skips without TEST_DATABASE_URL, the same way tests/widen-requests-db.test.ts and
 * tests/approval-store.test.ts do. CI sets it for the test shards, so it runs there.
 */

/*
 * The one link the test above cannot reach. It hands the store its own `driving`, so if composition
 * stopped wiring that to the driver's lease, the route would keep its guard and the guard would
 * never fire in the real app: Mute could tap its own approval and every test here would stay green.
 */
test("the route's guard is the driver's own window, wired both ways in composition", () => {
  const composition = readFileSync(
    new URL('../src/server/composition.ts', import.meta.url),
    'utf8',
  );
  assert.match(
    composition,
    /createWidenRequests\(pool, ownerId, \{ driving: \(\) => driverInWindow\(\) \}\)/,
  );
  assert.match(composition, /driverInWindow = \(\) => computerUse\.selfDrivenRecently\(\)/);
  assert.match(composition, /widened: \(section\) => widenRequests\.granted\(section \?\? ''\)/);
});

test('the decision route takes the owner one tap, and refuses the four ways it could go wrong', async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) {
    t.skip('TEST_DATABASE_URL is not set');
    return;
  }
  const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
  const schema = `test_widen_route_${suffix}`;
  const admin = new pg.Pool({ connectionString });
  await admin.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  });

  const url = new URL(connectionString);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: url.href });
  const reader = new pg.Pool({ connectionString: url.href });
  t.after(async () => {
    await pool.end();
    await reader.end();
  });

  const { createWidenRequests } = await import('../src/server/widen-requests.ts');
  const clock = { at: Date.parse('2026-12-23T13:00:00Z') };
  const state = { driving: false };
  const requests = createWidenRequests(pool, 'owner-1', {
    now: () => clock.at,
    driving: () => state.driving,
  });

  const key = randomBytes(32).toString('base64url');
  const app = Fastify({ trustProxy: false });
  t.after(() => app.close());
  registerLocalAccess(app, 4310, { key, origin: 'https://mute.example', bearer: true });
  requests.registerRoutes(app);

  const authorized = { host: 'mute.example', authorization: `Bearer ${key}` };
  const tap = (id: string, decision: unknown, headers: Record<string, string> = authorized) =>
    app.inject({
      method: 'POST',
      url: `/api/widen-requests/${id}/decision`,
      headers,
      payload: { decision },
    });
  const close = (id: string, headers: Record<string, string> = authorized) =>
    app.inject({ method: 'POST', url: `/api/widen-requests/${id}/close`, headers });
  const status = async (id: string) => {
    const { rows } = await reader.query('SELECT status FROM widen_requests WHERE id=$1', [id]);
    return rows[0]?.status;
  };

  const asked = await requests.ask({
    section: 'rules',
    reason: 'I would add a rule so I stop asking you before every git status.',
    askedBy: 'turn-42',
  });

  // The guard in front of the route: no access key, no answer. This is what keeps a page, an email
  // or anything else that can reach the port from tapping approve.
  const uninvited = await tap(asked.id, 'approved', { host: 'mute.example' });
  assert.equal(uninvited.statusCode, 401);
  assert.equal(await status(asked.id), 'pending');
  assert.equal(requests.granted('rules'), false);

  // The page's own read, with the key.
  const listed = await app.inject({
    method: 'GET',
    url: '/api/widen-requests',
    headers: authorized,
  });
  assert.equal(listed.statusCode, 200);
  const listedBody = listed.json() as { requests: { id: string; status: string }[] };
  assert.equal(listedBody.requests.length, 1);
  assert.equal(listedBody.requests[0]!.id, asked.id);
  assert.equal(listedBody.requests[0]!.status, 'pending');

  // Refusal one: Mute drove this window moments ago, so this tap cannot be told apart from its own.
  state.driving = true;
  const guarded = await tap(asked.id, 'approved');
  assert.equal(guarded.statusCode, 409);
  assert.match((guarded.json() as { message: string }).message, /could be the one tapping/);
  assert.equal(await status(asked.id), 'pending');
  assert.equal(requests.granted('rules'), false);
  state.driving = false;

  // The owner's tap.
  const approved = await tap(asked.id, 'approved');
  assert.equal(approved.statusCode, 200);
  const approvedBody = approved.json() as { request: { status: string; decidedBy: string | null } };
  assert.equal(approvedBody.request.status, 'approved');
  assert.equal(approvedBody.request.decidedBy, 'owner');
  assert.equal(await status(asked.id), 'approved');
  assert.equal(requests.granted('rules'), true);
  assert.equal(requests.granted('computer'), false);
  assert.equal(requests.granted('privacy'), false);

  // Refusal two: a second answer, which would otherwise rewrite a decision the owner already made.
  const twice = await tap(asked.id, 'declined');
  assert.equal(twice.statusCode, 409);
  assert.match((twice.json() as { message: string }).message, /already answered/);
  assert.equal(await status(asked.id), 'approved');
  assert.equal(requests.granted('rules'), true);

  // A decline goes in as a decline and comes out as one: the route must not turn every tap into a
  // yes, and a surface that was declined stays shut.
  const declinedAsk = await requests.ask({
    section: 'privacy',
    reason: 'I would stop sharing usage data until you ask me to turn it back on.',
    askedBy: 'turn-44',
  });
  const declined = await tap(declinedAsk.id, 'declined');
  assert.equal(declined.statusCode, 200);
  const declinedBody = declined.json() as { request: { status: string; decidedBy: string | null } };
  assert.equal(declinedBody.request.status, 'declined');
  assert.equal(declinedBody.request.decidedBy, 'owner');
  assert.equal(await status(declinedAsk.id), 'declined');
  assert.equal(requests.granted('privacy'), false);

  // Refusal three: an answer to a request that lapsed while nobody was looking.
  const late = await requests.ask({
    section: 'computer',
    reason: 'I would take Slack off the list of apps I must leave alone.',
    askedBy: 'turn-43',
  });
  clock.at += 25 * 60 * 60 * 1000;
  const afterLapse = await tap(late.id, 'approved');
  assert.equal(afterLapse.statusCode, 409);
  assert.match((afterLapse.json() as { message: string }).message, /lapsed before it was answered/);
  assert.equal(await status(late.id), 'pending');
  assert.equal(requests.granted('computer'), false);

  // Refusal four: an answer for a request that was never asked.
  const neverAsked = await tap(randomUUID(), 'approved');
  assert.equal(neverAsked.statusCode, 404);
  assert.match((neverAsked.json() as { message: string }).message, /no longer here/);
  assert.equal(requests.granted('privacy'), false);

  // An answer for another owner's request is a request that was never asked, too.
  const other = createWidenRequests(pool, 'owner-2', { now: () => clock.at });
  const theirs = await other.ask({
    section: 'rules',
    reason: 'I would add a rule so I stop asking you before every git status.',
    askedBy: 'turn-45',
  });
  const crossed = await tap(theirs.id, 'approved');
  assert.equal(crossed.statusCode, 404);
  assert.equal(await status(theirs.id), 'pending');
  assert.equal(requests.granted('privacy'), false);

  // And a body that is not an answer at all.
  const nonsense = await tap(asked.id, 'yes');
  assert.equal(nonsense.statusCode, 400);
  assert.match((nonsense.json() as { message: string }).message, /approved or declined/);

  // The owner ending an approval early, through the same route family.
  const ended = await close(asked.id);
  assert.equal(ended.statusCode, 200);
  assert.ok((ended.json() as { request: { closedAt: string | null } }).request.closedAt);
  assert.equal(requests.granted('rules'), false);
  const notOpen = await close(late.id);
  assert.equal(notOpen.statusCode, 409);
  assert.match((notOpen.json() as { message: string }).message, /not open/);

  // The read side afterwards: newest row per surface, and only this owner's.
  const final = await app.inject({
    method: 'GET',
    url: '/api/widen-requests',
    headers: authorized,
  });
  const finalBody = final.json() as { requests: { section: string; status: string }[] };
  assert.deepEqual(
    finalBody.requests.map((request) => `${request.section}:${request.status}`).sort(),
    ['computer:pending', 'privacy:declined', 'rules:approved'],
  );
});
