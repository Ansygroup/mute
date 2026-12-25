import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;

// Expand phase of the lock-table rename. The legacy table stays, and every
// lock is taken on both tables, legacy first: a process from before the
// rename locks only the legacy row, so it still excludes this process, and a
// later process that locks only the new row will still exclude this one.
// The contract phase (dropping the legacy table) may only ship once no
// pre-rename process can share the database. Rows are sentinels: the mutex
// is the row lock held to the end of the caller's transaction, so there is
// no owner, expiry or heartbeat to migrate, and copying a row copies no lock.
const legacyTable = 'nod_locks';
const muteTable = 'mute_locks';
const tables = [legacyTable, muteTable] as const;

export const legacyLocksTable =
  `CREATE TABLE IF NOT EXISTS ${legacyTable} (key text PRIMARY KEY)`;
export const muteLocksTable = `CREATE TABLE IF NOT EXISTS ${muteTable} (key text PRIMARY KEY)`;
export const locksTable = `${legacyLocksTable}; ${muteLocksTable}`;

// Idempotent merge of existing sentinel keys into the new table. Run as its
// own statement at startup, never inside a caller's transaction: it locks
// the source rows it copies, so holding it open would hold every lock.
// SKIP LOCKED leaves a key another transaction currently holds to be created
// on demand by lockKey (or copied at the next startup), and it is what keeps
// this statement out of a deadlock with a first-time lockKey insert: a key
// being inserted into the new table is always a key whose legacy row its
// inserter already holds, so the copy skips it instead of waiting on it.
export const locksBackfill =
  `WITH source AS (SELECT key FROM ${legacyTable} FOR UPDATE SKIP LOCKED) ` +
  `INSERT INTO ${muteTable}(key) SELECT key FROM source ON CONFLICT DO NOTHING`;

async function lockRow(client: Query, table: string, key: string) {
  while (!(await client.query(`SELECT 1 FROM ${table} WHERE key=$1 FOR UPDATE`, [key])).rowCount)
    await client.query(`INSERT INTO ${table}(key) VALUES($1) ON CONFLICT DO NOTHING`, [key]);
}

export async function lockKey(client: Query, key: string) {
  for (const table of tables) await lockRow(client, table, key);
}

// For callers that delete their sentinel instead of leaving it behind
// (per-turn keys that would otherwise grow the table without bound). Both
// rows go, in the same order lockKey took them; a pre-rename process deletes
// only the legacy row, which leaves the new row as a harmless sentinel.
export async function deleteLockKey(client: Query, key: string) {
  for (const table of tables) await client.query(`DELETE FROM ${table} WHERE key=$1`, [key]);
}

export function lockProactivity(client: Query, ownerId: string) {
  return lockKey(client, `proactivity:${ownerId}`);
}

async function createTable(client: Query, statement: string) {
  await client.query('SAVEPOINT mute_locks');
  try {
    await client.query(statement);
    await client.query('RELEASE SAVEPOINT mute_locks');
  } catch (error) {
    if (!['23505', '42P07', '42710'].includes(String((error as { code?: unknown }).code)))
      throw error;
    await client.query('ROLLBACK TO SAVEPOINT mute_locks');
  }
}

export async function lockSetup(client: Query, key: string) {
  // Separate savepoints: a create race on one table must not roll back the
  // other table's creation in the same transaction.
  await createTable(client, legacyLocksTable);
  await createTable(client, muteLocksTable);
  await lockKey(client, key);
}
