import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { createAccountStore } from '../src/server/account-store.ts';
import { storedFreeTier } from '../src/server/free-tier-choice.ts';

test('the free-tier choice round-trips, and an account without one reports none', async (t) => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  t.after(() => pool.end());
  const store = createAccountStore(pool);
  await store.initialize();
  const ownerId = `free-tier-choice-${randomUUID()}`;
  assert.equal((await store.read(ownerId)).freeTier, false);
  await store.update(ownerId, { freeTier: true });
  assert.equal((await store.read(ownerId)).freeTier, true);
  await store.update(ownerId, { freeTier: false });
  assert.equal((await store.read(ownerId)).freeTier, false);
});

test('a read on a fresh database creates the table instead of reporting no choice', async (t) => {
  const schema = `free_choice_${randomUUID().replace(/-/g, '')}`;
  const root = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  t.after(() => root.end());
  await root.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: `-c search_path=${schema}`,
  });
  t.after(() => pool.end());
  const ownerId = `free-tier-race-${randomUUID()}`;
  assert.equal(await storedFreeTier(pool, ownerId)(), false, 'no row yet, and no table yet');
  const created = await pool.query<{ name: string | null }>(
    "SELECT to_regclass('account_settings')::text AS name",
  );
  assert.equal(created.rows[0]?.name, 'account_settings', 'the read created the table it needs');
  await createAccountStore(pool).update(ownerId, { freeTier: true });
  assert.equal(await storedFreeTier(pool, ownerId)(), true);
});
