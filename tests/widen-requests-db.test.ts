import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/**
 * The widening store against a real Postgres.
 *
 * `tests/widen-requests.test.ts` runs the same rules against a table that lives in memory, which is
 * the shape of test that passes while the real thing fails: it mirrors the five statements I wrote
 * rather than the database's reading of them. This one creates the table the way the store creates it
 * at startup, writes through the store, and reads back with a second connection so that "the ask
 * persisted" means a row in Postgres and not an object in a Map.
 *
 * It skips without TEST_DATABASE_URL, the same way tests/approval-store.test.ts does.
 */

test('a widening ask, an approval and a decline, against Postgres', async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) {
    t.skip('TEST_DATABASE_URL is not set');
    return;
  }
  const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
  const schema = `test_widen_${suffix}`;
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
  const requests = createWidenRequests(pool, 'owner-1', { now: () => clock.at });

  const ask = () =>
    requests.ask({
      section: 'rules',
      reason: 'I would add a rule so I stop asking you before every git status.',
      askedBy: 'turn-42',
    });

  // The store creates its own table, so an empty schema is enough to start from.
  const asked = await ask();
  assert.equal(asked.status, 'pending');

  // Read back on a different connection: this is the row, not the object the store returned.
  const stored = await reader.query(
    'SELECT section,reason,asked_by,status,decided_at,decided_by,closed_at FROM widen_requests WHERE id=$1',
    [asked.id],
  );
  assert.equal(stored.rowCount, 1);
  assert.equal(stored.rows[0].section, 'rules');
  assert.equal(stored.rows[0].asked_by, 'turn-42');
  assert.equal(stored.rows[0].status, 'pending');
  assert.match(stored.rows[0].reason, /git status/);
  assert.equal(stored.rows[0].decided_at, null);
  assert.equal(stored.rows[0].decided_by, null);

  // Nothing is approved by asking.
  assert.equal(requests.granted('rules'), false);

  // A second ask for the same surface is refused while the first is unanswered.
  await assert.rejects(ask(), /already asked to widen Rules/);

  // The owner's tap, and only that surface opens.
  const approved = await requests.decide(asked.id, 'approved');
  assert.equal(approved.status, 'approved');
  assert.equal(requests.granted('rules'), true);
  assert.equal(requests.granted('computer'), false);
  assert.equal(requests.granted('privacy'), false);
  const decided = await reader.query(
    'SELECT status,decided_by,decided_at FROM widen_requests WHERE id=$1',
    [asked.id],
  );
  assert.equal(decided.rows[0].status, 'approved');
  assert.equal(decided.rows[0].decided_by, 'owner');
  assert.ok(decided.rows[0].decided_at);

  // A second answer cannot overwrite the first.
  await assert.rejects(requests.decide(asked.id, 'declined'), /already answered/);

  // Closing it early ends the grant without turning it into a decline.
  const closed = await requests.close(asked.id);
  assert.ok(closed.closedAt);
  assert.equal(requests.granted('rules'), false);
  const closedRow = await reader.query('SELECT closed_at FROM widen_requests WHERE id=$1', [
    asked.id,
  ]);
  assert.ok(closedRow.rows[0].closed_at);

  // A decline stands: the row says declined, the surface stays closed, and the next ask is refused.
  const second = await requests.ask({
    section: 'computer',
    reason: 'I would take Slack off the list of apps I must leave alone.',
    askedBy: 'turn-43',
  });
  const declined = await requests.decide(second.id, 'declined');
  assert.equal(declined.status, 'declined');
  assert.equal(requests.granted('computer'), false);
  await assert.rejects(
    requests.ask({
      section: 'computer',
      reason: 'I would take Slack off the list of apps I must leave alone.',
      askedBy: 'turn-44',
    }),
    /declined widening Computer use/,
  );
  const declinedRow = await reader.query(
    'SELECT status,decided_by FROM widen_requests WHERE id=$1',
    [second.id],
  );
  assert.equal(declinedRow.rows[0].status, 'declined');
  assert.equal(declinedRow.rows[0].decided_by, 'owner');

  // An ask nobody answers lapses, and cannot be approved after it has.
  const third = await requests.ask({
    section: 'privacy',
    reason: 'I would stop sharing usage data until you ask me to turn it back on.',
    askedBy: 'turn-45',
  });
  clock.at += 25 * 60 * 60 * 1000;
  await assert.rejects(requests.decide(third.id, 'approved'), /lapsed before it was answered/);
  assert.equal(requests.granted('privacy'), false);
  const lapsed = await reader.query('SELECT status FROM widen_requests WHERE id=$1', [third.id]);
  assert.equal(lapsed.rows[0].status, 'pending');
});

test('the table refuses a status nobody can mean', async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) {
    t.skip('TEST_DATABASE_URL is not set');
    return;
  }
  const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
  const schema = `test_widen_check_${suffix}`;
  const admin = new pg.Pool({ connectionString });
  await admin.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  });
  const url = new URL(connectionString);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: url.href });
  t.after(() => pool.end());

  const { createWidenRequests } = await import('../src/server/widen-requests.ts');
  const requests = createWidenRequests(pool, 'owner-1');
  await requests.ask({
    section: 'rules',
    reason: 'I would add a rule so I stop asking you before every git status.',
    askedBy: 'turn-42',
  });

  // The constraint is the database's, not the store's: a fourth state cannot be written even by hand.
  await assert.rejects(
    pool.query(
      "INSERT INTO widen_requests(id,owner_id,section,reason,asked_by,asked_at,expires_at,status) VALUES(gen_random_uuid(),'owner-1','rules','x','turn-1',now(),now()+interval '1 hour','maybe')",
    ),
    /widen_requests_status_check/,
  );
});
