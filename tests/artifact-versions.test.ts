import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { createArtifactService } from '../src/server/artifacts.ts';

const schema = `
  CREATE TABLE threads(id uuid PRIMARY KEY,owner_id text NOT NULL);
  CREATE TABLE messages(id uuid PRIMARY KEY,owner_id text NOT NULL,attachments jsonb NOT NULL DEFAULT '[]');
  CREATE TABLE artifacts(id uuid PRIMARY KEY,owner_id text NOT NULL,thread_id uuid REFERENCES threads(id),
    name text NOT NULL,mime_type text NOT NULL,size integer NOT NULL,storage_path text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz,deleting_at timestamptz,version integer NOT NULL DEFAULT 1,visibility text NOT NULL,captured boolean NOT NULL);
  CREATE TABLE artifact_versions(id uuid PRIMARY KEY,artifact_id uuid NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    owner_id text NOT NULL,version integer NOT NULL CHECK(version > 0),storage_path text NOT NULL,
    size integer NOT NULL,mime_type text NOT NULL,
    source text NOT NULL CHECK(source IN ('upload','publish','store','restore')),sha256 text,
    created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(artifact_id,version));
`;

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'mute-artifact-versions-'));
  const name = 'test_artifact_versions_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.query(`CREATE SCHEMA ${name}`);
  const database = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: `-c search_path=${name}`,
  });
  const services: ReturnType<typeof createArtifactService>[] = [];
  const owner = 'version-owner';
  const thread = randomUUID();
  const otherThread = randomUUID();
  const create = () => {
    const service = createArtifactService({ database, ownerId: owner, localRoot: root });
    services.push(service);
    return service;
  };
  t.after(async () => {
    await Promise.all(services.map((service) => service.close()));
    await database.end();
    await admin.query(`DROP SCHEMA ${name} CASCADE`);
    await admin.end();
    await rm(root, { recursive: true, force: true });
  });
  await database.query(schema);
  await database.query('INSERT INTO threads VALUES($1,$2),($3,$4)', [
    thread,
    owner,
    otherThread,
    owner,
  ]);
  const directory = join(root, 'artifacts', createHash('sha256').update(owner).digest('hex'));
  const exists = async (path: string) => {
    try {
      await readFile(path);
      return true;
    } catch {
      return false;
    }
  };
  return { root, database, create, owner, thread, otherThread, directory, exists };
}

test(
  'the same name in one conversation keeps one artifact and adds a version per save',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { create, thread, otherThread, database } = await fixture(t);
    const service = create();
    const publish = (threadId: string, text: string) =>
      service.publishArtifact(threadId, 'notes.txt', undefined, async () => Buffer.from(text));
    const first = await publish(thread, 'first save');
    const second = await publish(thread, 'second save');
    assert.equal(second.id, first.id);
    const listed = await service.listVersions(first.id);
    assert.equal(listed.artifact.id, first.id);
    assert.deepEqual(
      listed.versions.map((version) => version.version),
      [2, 1],
    );
    assert.deepEqual(
      listed.versions.map((version) => version.source),
      ['publish', 'publish'],
    );
    assert.equal(Buffer.from(await service.readArtifact(first.id)).toString(), 'second save');
    assert.equal(
      (await database.query('SELECT count(*)::int AS rows FROM artifacts')).rows[0].rows,
      1,
    );
    const elsewhere = await publish(otherThread, 'other conversation');
    assert.notEqual(elsewhere.id, first.id);
    const upload = await service.storeUpload(Buffer.from('upload'), 'notes.txt', 'text/plain');
    assert.notEqual(upload.id, first.id);
    assert.deepEqual(
      (await service.listVersions(upload.id)).versions.map((version) => version.version),
      [1],
    );
    const attachment = await service.storeArtifact(
      Buffer.from('chat attachment'),
      'notes.txt',
      'text/plain',
      thread,
    );
    assert.notEqual(attachment.id, first.id);
  },
);

test(
  'a restore adds a version with the old bytes and keeps the later ones',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { create, thread, database } = await fixture(t);
    const service = create();
    const publish = (text: string) =>
      service.publishArtifact(thread, 'report.txt', undefined, async () => Buffer.from(text));
    const saved = await publish('original bytes');
    await publish('later bytes');
    const restored = await service.restoreVersion(saved.id, 1);
    assert.equal(restored.version, 3);
    assert.equal(restored.artifact.id, saved.id);
    assert.equal(Buffer.from(await service.readArtifact(saved.id)).toString(), 'original bytes');
    const listed = await service.listVersions(saved.id);
    assert.deepEqual(
      listed.versions.map((version) => version.version),
      [3, 2, 1],
    );
    assert.equal(listed.versions[0].source, 'restore');
    assert.equal(Buffer.from(await service.readArtifact(saved.id)).toString(), 'original bytes');
    await assert.rejects(service.restoreVersion(saved.id, 9), /unavailable/);
    await assert.rejects(service.restoreVersion(randomUUID(), 1), /unavailable/);
  },
);

test(
  'saving more than twenty versions keeps the newest twenty and deletes the older files',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const { create, thread, directory, exists } = await fixture(t);
    const service = create();
    let id = '';
    for (let index = 1; index <= 25; index++) {
      const saved = await service.publishArtifact(thread, 'log.txt', undefined, async () =>
        Buffer.from(`save ${index}`),
      );
      id = saved.id;
    }
    const listed = await service.listVersions(id);
    assert.equal(listed.versions.length, 20);
    assert.deepEqual(
      listed.versions.map((version) => version.version),
      Array.from({ length: 20 }, (_, index) => 25 - index),
    );
    assert.equal(await exists(join(directory, `${id}.1`)), false);
    assert.equal(await exists(join(directory, `${id}.5`)), false);
    assert.equal(await exists(join(directory, `${id}.6`)), true);
    assert.equal(await exists(join(directory, `${id}.25`)), true);
    assert.equal(Buffer.from(await service.readArtifact(id)).toString(), 'save 25');
    const restored = await service.restoreVersion(id, 6);
    assert.equal(restored.version, 26);
    assert.equal(Buffer.from(await service.readArtifact(id)).toString(), 'save 6');
    assert.equal((await service.listVersions(id)).versions.length, 20);
  },
);

test(
  'the same bytes are not saved again and a draft stays out of the list until it is published',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const { create, thread, database } = await fixture(t);
    const service = create();
    const publish = (text: string) =>
      service.publishArtifact(thread, 'report.txt', undefined, async () => Buffer.from(text));
    const first = await publish('identical bytes');
    const again = await publish('identical bytes');
    assert.equal(again.id, first.id);
    assert.deepEqual(
      (await service.listVersions(first.id)).versions.map((version) => version.version),
      [1],
    );

    const draft = await service.storeArtifact(
      Buffer.from('draft bytes'),
      'draft.txt',
      'text/plain',
      thread,
      undefined,
      undefined,
      false,
      'publish',
      'draft',
      true,
    );
    await assert.rejects(service.listVersions(draft.id), /unavailable/);
    await service.promoteArtifacts([draft.id]);
    assert.deepEqual(
      (await service.listVersions(draft.id)).versions.map((version) => version.version),
      [1],
    );

    const abandoned = await service.storeArtifact(
      Buffer.from('abandoned bytes'),
      'abandoned.txt',
      'text/plain',
      thread,
      undefined,
      undefined,
      false,
      'publish',
      'draft',
      true,
    );
    await service.abandonArtifacts([abandoned.id]);
    const row = (
      await database.query('SELECT visibility,expires_at FROM artifacts WHERE id=$1', [
        abandoned.id,
      ])
    ).rows[0];
    assert.equal(row.visibility, 'draft');
    assert.ok(row.expires_at, 'an abandoned draft is given an expiry');
    await database.query("UPDATE artifacts SET expires_at=now()-interval '1 minute' WHERE id=$1", [
      abandoned.id,
    ]);
    assert.equal((await service.sweep()).removed, 1);
    await assert.rejects(service.listVersions(abandoned.id), /unavailable/);
  },
);

test(
  'the sweep keeps an artifact with a saved version and still removes an expired upload',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const { create, database } = await fixture(t);
    const service = create();
    const saved = await service.storeArtifact(
      Buffer.from('saved bytes'),
      'saved.txt',
      'text/plain',
    );
    const upload = await service.storeUpload(
      Buffer.from('upload bytes'),
      'upload.txt',
      'text/plain',
    );
    await database.query(
      "UPDATE artifacts SET expires_at=now()-interval '1 hour' WHERE owner_id=$1",
      ['version-owner'],
    );
    const swept = await service.sweep();
    assert.equal(swept.removed, 1);
    const remaining = await database.query('SELECT id FROM artifacts ORDER BY id');
    assert.deepEqual(
      remaining.rows.map((row) => row.id),
      [saved.id],
    );
    assert.equal(Buffer.from(await service.readArtifact(saved.id)).toString(), 'saved bytes');
    assert.deepEqual(
      (await service.listVersions(saved.id)).versions.map((version) => version.version),
      [1],
    );
    await assert.rejects(service.listVersions(upload.id), /unavailable/);
  },
);
