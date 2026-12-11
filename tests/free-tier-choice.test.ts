import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { createAccountStore } from '../src/server/account-store.ts';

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
