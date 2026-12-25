import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { accessCookie, accessKey } from '../src/server/access.ts';

// The post-screenshot choice, through the route that records it: the screen the owner keeps becomes
// an artifact in the open thread, and the next message carries it.
//
// This lives in its own file, and that is the point rather than tidiness. A block in this suite
// takes the module's one pool, and tests/browser.test.ts already spends it: its first block ends
// that pool on the way out, so a second block there would re-initialise a database whose pool is
// already closed. A file of its own gets a pool of its own, which is what the case needs anyway:
// an empty schema, so the first assertion is a real refusal, and one turn of its own.
test(
  'a kept screenshot is recorded, refused when there is nothing to take, and spent by the send',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 20_000 },
  async (t) => {
    const schema = `test_browser_shot_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = `${schema.slice(0, 40)}_shot`;
    const runtimeRoot = await mkdtemp(join(tmpdir(), 'mute-test-shot-'));
    t.after(async () => {
      await rm(runtimeRoot, { recursive: true, force: true });
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    process.env.MUTE_DATA_ROOT = runtimeRoot;
    const db = await import('../src/server/db.ts');
    const { createApp } = await import('../src/server/app.ts');
    const { activeThread, initializeThreads, stopThreadWorkers } =
      await import('../src/server/thread.ts');
    const { dataRoot, ownerId, port, configuration } = await import('../src/server/config.ts');
    const headers = {
      host: `localhost:${port}`,
      cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
    };
    const screen = Buffer.from('synthetic-screen-bytes');
    const shots: string[] = [];
    const submitted: Array<{ text: string; attachmentIds: string[] }> = [];
    const app = await createApp({
      configuration: () => ({ ...configuration(), llmReady: true }),
      submitMessage: (async (
        text: string,
        attachments: Array<{ id: string }>,
      ): Promise<{ id: string }> => {
        submitted.push({ text, attachmentIds: attachments.map((one) => one.id) });
        return { id: randomUUID() };
      }) as never,
      computer: {
        screenshot: async (id: string) => {
          shots.push(id);
          return screen;
        },
      } as never,
    });
    try {
      await db.initializeDatabase();
      await initializeThreads();
      // Payload required, spread into a fresh object: an optional one makes app.inject resolve to
      // an overload whose return type carries no statusCode, and the assertions below read it.
      const post = (path: string, payload: object) =>
        app.inject({ method: 'POST', url: path, payload: { ...payload }, headers });

      // 1. Nothing is running, so there is nothing to keep.
      const none = await post('/api/browser/screenshot', {});
      assert.equal(none.statusCode, 404);
      assert.match(none.json().error, /No machine is running this work/);
      assert.deepEqual(shots, []);

      // 2. A machine, and the screen it is on becomes an artifact in the open thread.
      const thread = await activeThread(db.pool);
      const turnId = randomUUID();
      // The machine the owner is on is the turn's own session, and a turn is only holding one once
      // it has used the browser: the read that names it looks for the browser event.
      const browserId = randomUUID();
      await db.pool.query(
        "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$4,'event','Synthetic screen','running')",
        [turnId, ownerId, thread.id, browserId],
      );
      await db.pool.query(
        "INSERT INTO turn_events(id,turn_id,type,summary) VALUES($1,$2,'tool_start','browser')",
        [randomUUID(), turnId],
      );
      const kept = await post('/api/browser/screenshot', {});
      assert.equal(kept.statusCode, 200);
      const artifactId = kept.json().artifactId as string;
      assert.match(artifactId, /^[0-9a-f-]{36}$/);
      assert.match(kept.json().name as string, /^screen-.*\.png$/);
      const stored = await db.pool.query(
        'SELECT size, mime_type, thread_id FROM artifacts WHERE id=$1 AND owner_id=$2',
        [artifactId, ownerId],
      );
      assert.equal(stored.rowCount, 1);
      assert.equal(stored.rows[0].size, screen.length);
      assert.equal(stored.rows[0].mime_type, 'image/png');
      assert.equal(stored.rows[0].thread_id, thread.id);

      // 3. Credential entry pauses observations, and a paused machine keeps nothing.
      await db.pool.query(
        "UPDATE turns SET status='waiting',waiting_reason='credentials' WHERE id=$1",
        [turnId],
      );
      const paused = await post('/api/browser/screenshot', {});
      assert.equal(paused.statusCode, 423);
      assert.match(paused.json().error, /paused during credential entry/);
      assert.deepEqual(shots, [browserId]);

      // 4. The next send spends it: the artifact rides on that message and on no other.
      await db.pool.query("UPDATE turns SET status='running',waiting_reason=NULL WHERE id=$1", [
        turnId,
      ]);
      const sent = await post('/api/messages', {
        text: 'Here is what you saw.',
        attachmentIds: [artifactId],
      });
      assert.equal(sent.statusCode, 200);
      assert.equal(submitted.length, 1);
      assert.deepEqual(submitted[0].attachmentIds, [artifactId]);
      const again = await post('/api/messages', { text: 'And this one carries nothing.' });
      assert.equal(again.statusCode, 200);
      assert.deepEqual(submitted[1].attachmentIds, []);
    } finally {
      await app.close();
      await stopThreadWorkers();
      await db.pool.end().catch(() => {});
    }
  },
);
