// Runs in its own process so a test can prove that saved versions survive a real restart.
// `node --import tsx tests/helpers/artifact-restart.ts write|read <database url> <data root>`.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { createArtifactService } from '../../src/server/artifacts.ts';

const [mode, databaseUrl, root] = process.argv.slice(2);
const ownerId = 'restart-owner';
const marker = join(root, 'artifact-id');

const service = createArtifactService({
  database: new pg.Pool({ connectionString: databaseUrl }),
  ownerId,
  localRoot: root,
});

async function write() {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const thread = randomUUID();
  await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [thread, ownerId]);
  await pool.end();
  const publish = (text: string) =>
    service.publishArtifact(thread, 'notes.txt', undefined, async () => Buffer.from(text));
  const first = await publish('the first saved version');
  const second = await publish('the second saved version');
  await writeFile(marker, second.id);
  console.log(
    JSON.stringify({
      id: second.id,
      sameArtifact: first.id === second.id,
      versions: (await service.listVersions(second.id)).versions.map((row) => row.version),
    }),
  );
}

async function read() {
  const id = (await readFile(marker, 'utf8')).trim();
  const listed = await service.listVersions(id);
  const newest = Buffer.from(await service.readArtifact(id)).toString();
  const restore = await service.restoreVersion(id, 1);
  console.log(
    JSON.stringify({
      id,
      versions: listed.versions.map((row) => row.version),
      newest,
      restore: restore.version,
      afterRestore: Buffer.from(await service.readArtifact(id)).toString(),
    }),
  );
}

await (mode === 'write' ? write() : read());
await service.close();
process.exit(0);
