import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import pg from 'pg';
import { retryOnRestart } from './helpers/db-retry.ts';

const run = promisify(execFile);

// One artifact with two saved versions survives the process that saved it: a real database, a real data root, and a read in a second process that never saw the first one.
test(
  'a saved file and its versions survive a real restart',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const name = 'test_artifacts_restart_' + randomUUID().replaceAll('-', '');
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    // Measured 2026-12-19 in shard 2/3: the postgres service restarted mid-job, every live
    // Connection took SQLSTATE 57P01, and the old budget of ten tries in two seconds gave up
    // Before the server was back. A service restart takes tens of seconds, so this waits longer.
    const restart = { attempts: 40, deadlineMs: 90_000, pauseMs: 1_000 } as const;
    await retryOnRestart(() => admin.query(`CREATE DATABASE ${name}`), restart);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.pathname = `/${name}`;
    const root = await mkdtemp(join(tmpdir(), 'nod-artifact-restart-'));
    t.after(async () => {
      // The drop runs after the body, so it meets the same restart with no retry around it and
      // Fails the test in teardown instead of in the work. It gets the same budget.
      await retryOnRestart(
        () => admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
        restart,
      ).catch(() => {});
      await admin.end().catch(() => {});
      await rm(root, { recursive: true, force: true });
    });
    const database = new pg.Pool({ connectionString: databaseUrl.toString() });
    await retryOnRestart(() =>
      database.query(`
      CREATE TABLE threads(id uuid PRIMARY KEY, owner_id text NOT NULL);
      CREATE TABLE messages(id uuid PRIMARY KEY, owner_id text NOT NULL, attachments jsonb NOT NULL DEFAULT '[]');
      CREATE TABLE artifacts(id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid REFERENCES threads(id),
        name text NOT NULL, mime_type text NOT NULL, size integer NOT NULL, storage_path text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, deleting_at timestamptz,
        version integer NOT NULL DEFAULT 1,visibility text NOT NULL,captured boolean NOT NULL);
      CREATE TABLE artifact_versions(id uuid PRIMARY KEY,
        artifact_id uuid NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE, owner_id text NOT NULL,
        version integer NOT NULL CHECK (version > 0), storage_path text NOT NULL, size integer NOT NULL,
        mime_type text NOT NULL, source text NOT NULL CHECK (source IN ('upload','publish','store','restore')), sha256 text,
        created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (artifact_id, version));
    `),
    );
    await database.end();
    const helper = join(import.meta.dirname, 'helpers', 'artifact-restart.ts');
    const child = (mode: string) =>
      retryOnRestart(() =>
        run(
          globalThis.process.execPath,
          ['--import', 'tsx', helper, mode, databaseUrl.toString(), root],
          {
            timeout: 60_000,
          },
        ).then((result) => JSON.parse(result.stdout.trim().split('\n').at(-1)!)),
      );

    const written = await child('write');
    assert.equal(written.sameArtifact, true);
    assert.deepEqual(written.versions, [2, 1]);
    assert.equal(written.id.length, 36);

    const read = await child('read');
    assert.equal(read.id, written.id);
    assert.deepEqual(read.versions, [2, 1]);
    assert.equal(read.newest, 'the second saved version');
    assert.equal(read.restore, 3);
    assert.equal(read.afterRestore, 'the first saved version');

    const remaining = new pg.Pool({ connectionString: databaseUrl.toString() });
    const rows = await remaining.query(
      'SELECT version, source, size FROM artifact_versions WHERE artifact_id=$1 ORDER BY version',
      [written.id],
    );
    await remaining.end();
    assert.deepEqual(
      rows.rows.map((row) => [row.version, row.source, row.size]),
      [
        [1, 'publish', Buffer.byteLength('the first saved version')],
        [2, 'publish', Buffer.byteLength('the second saved version')],
        [3, 'restore', Buffer.byteLength('the first saved version')],
      ],
    );
  },
);
