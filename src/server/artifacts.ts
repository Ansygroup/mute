import { createHash, randomUUID } from 'node:crypto';
import { constants, type Dir } from 'node:fs';
import { lstat, mkdir, open, opendir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { pool } from './db.ts';
import { dataRoot, ownerId, previousDataRoot } from './config.ts';
import { transaction } from './transaction.ts';
import type { Artifact } from '../shared/contracts.ts';
import { sniffMimeType } from '../shared/file-type.ts';
import { fileBytes, fileMimeType, fileName } from '../shared/files.ts';
import type { MessagingAttachment } from '../ports/messaging.ts';
import { z } from 'zod';
import { artifactDirectories, ownedArtifactPath } from '../shared/artifact-path.ts';
import type { Pool, PoolClient } from 'pg';
import { unified } from 'unified';
import remarkParse from 'remark-parse';

const replyParser = unified().use(remarkParse);

export function replyFileReferences(text: string) {
  if (!text.includes('/workspace/')) return [];
  const nodes = [...replyParser.parse(text).children];
  const references: Array<{ path: string; start: number; end: number }> = [];
  for (const node of nodes) {
    const value =
      node.type === 'inlineCode'
        ? node.value
        : node.type === 'link' || node.type === 'image'
          ? node.url
          : undefined;
    if (value !== undefined) {
      let path = value.replace(/^sandbox:/, '');
      if (!path.startsWith('/workspace/') || path.endsWith('/')) continue;
      if (node.type === 'inlineCode' && !/^\/workspace\/[^/]+\/.+/.test(path)) continue;
      if (node.type !== 'inlineCode') {
        try {
          path = decodeURIComponent(path.replace(/%(?![\da-f]{2})/gi, '%25'));
        } catch {}
      }
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined)
        references.push({
          path,
          start,
          end,
        });
    } else if ('children' in node) nodes.push(...node.children);
  }
  return references.sort((a, b) => a.start - b.start);
}

export function artifactView(row: Record<string, any>): Artifact {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    size: row.size,
    version: Number.isInteger(row.version) ? row.version : 1,
    url: `/api/artifacts/${row.id}`,
  };
}

export type ArtifactVersionSource = 'upload' | 'publish' | 'store' | 'restore';
export const artifactVersionLimit = 20;
export interface ArtifactVersionView {
  version: number;
  size: number;
  mimeType: string;
  source: ArtifactVersionSource;
  createdAt: string;
}

export function artifactVersionView(row: Record<string, any>): ArtifactVersionView {
  return {
    version: row.version,
    size: row.size,
    mimeType: row.mime_type,
    source: row.source,
    createdAt: row.created_at,
  };
}
async function readLocal(path: string, size: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== size) throw new Error('An attachment is unavailable.');
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const result = await file.read(bytes, offset, size - offset, offset);
      if (!result.bytesRead) throw new Error('An attachment is unavailable.');
      offset += result.bytesRead;
    }
    if ((await file.read(Buffer.alloc(1), 0, 1, size)).bytesRead)
      throw new Error('An attachment is unavailable.');
    return bytes;
  } finally {
    await file.close();
  }
}

export function createArtifactService(options: {
  database: Pool;
  ownerId: string;
  localRoot: string;
  /** Roots this install stored files under before a rename. Read from, never written to. */
  previousRoots?: readonly string[];
}) {
  if (!options.ownerId) throw new Error('Private file storage is unavailable.');
  const root = resolve(options.localRoot);
  const legacyDirectory = join(root, 'artifacts');
  const directory = join(
    legacyDirectory,
    createHash('sha256').update(options.ownerId).digest('hex'),
  );
  const unavailable = () =>
    Object.assign(new Error('An attachment is unavailable.'), { statusCode: 400 });
  // Every id here is a uuid column, but the path is built from whatever a
  // caller passes. Check the shape at the boundary so a malformed id cannot
  // become a filesystem path, rather than relying on each caller staying right.
  const storageId = (id: string) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      throw unavailable();
    return id;
  };
  const location = (id: string) => join(directory, storageId(id));
  let cursor: Dir | undefined;
  let sweeping: Promise<{ removed: number; orphans: number; failed: number }> | undefined;
  let closing: Promise<void> | undefined;
  let closed = false;

  const transact = <T>(action: (client: Pick<PoolClient, 'query'>) => Promise<T>) =>
    transaction(action, options.database);
  async function checkDirectory(path: string, create = false) {
    for (const parent of [root, legacyDirectory, ...(path === directory ? [directory] : [])]) {
      if (create) await mkdir(parent, { recursive: true, mode: 0o700 });
      if (!(await lstat(parent)).isDirectory()) throw unavailable();
    }
  }
  /*
   * Two changes met here and both are kept. Main added `storageId`, the shape check that keeps a
   * malformed id out of a filesystem path; this branch moved the owned-path rule into
   * src/shared/artifact-path.ts, which also accepts the roots this install used before the rename
   * (previousRoots) and the flat form beside each root. The guard belongs on every id that becomes
   * a path, so it is applied here too rather than only inside `location`.
   */
  const versionLocation = (id: string, version: number) =>
    join(directory, `${storageId(id)}.${version}`);
  const ownedDirectories = artifactDirectories(options);
  const ownedPath = (id: string, value: unknown) =>
    ownedArtifactPath(storageId(id), value, ownedDirectories);
  function storagePath(row: Record<string, any>) {
    if (
      !z.uuid().safeParse(row.id).success ||
      !Number.isInteger(row.size) ||
      row.size < 1 ||
      row.size > fileBytes
    )
      throw unavailable();
    const owned = ownedPath(row.id, row.storage_path);
    if (!owned) throw unavailable();
    return owned.path;
  }
  function versionStoragePath(row: Record<string, any>) {
    if (
      !z.uuid().safeParse(row.artifact_id).success ||
      !Number.isInteger(row.version) ||
      row.version < 1 ||
      !Number.isInteger(row.size) ||
      row.size < 1 ||
      row.size > fileBytes
    )
      throw unavailable();
    const owned = ownedPath(row.artifact_id, row.storage_path);
    if (!owned || owned.version !== row.version) throw unavailable();
    return owned.path;
  }
  async function removeFiles(paths: string[]) {
    for (const path of new Set(paths)) await unlink(path).catch(() => {});
  }
  async function nextVersion(client: Pick<PoolClient, 'query'>, id: string) {
    const row = (
      await client.query(
        'SELECT COALESCE(max(version),0)+1 AS version FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2',
        [options.ownerId, id],
      )
    ).rows[0];
    const version = Number(row.version);
    if (!Number.isInteger(version) || version < 1) throw unavailable();
    return version;
  }
  async function pruneVersions(client: Pick<PoolClient, 'query'>, id: string) {
    const rows = (
      await client.query(
        `DELETE FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2 AND version <= (
           SELECT COALESCE(max(version),0) - $3 FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2
         ) RETURNING storage_path`,
        [options.ownerId, id, artifactVersionLimit],
      )
    ).rows;
    return rows.map((row) => String(row.storage_path));
  }
  async function readVersion(row: Record<string, any>) {
    const path = versionStoragePath(row);
    await checkDirectory(dirname(path));
    return readLocal(path, row.size);
  }
  function checkRow(row: Record<string, any>) {
    if (row.deleting_at) throw unavailable();
    return storagePath(row);
  }
  async function checkFile(row: Record<string, any>) {
    try {
      const path = checkRow(row);
      await checkDirectory(dirname(path));
      const file = await lstat(path);
      if (!file.isFile() || file.size !== row.size) throw unavailable();
    } catch {
      throw unavailable();
    }
  }
  function ownedIds(ids: string[], maximum?: number) {
    const parsed = z.array(z.uuid()).safeParse(ids);
    if (!parsed.success || (maximum !== undefined && ids.length > maximum)) throw unavailable();
    return [...new Set(parsed.data.map((id) => id.toLowerCase()))].sort();
  }
  async function readRow(row: Record<string, any>) {
    const path = checkRow(row);
    await checkDirectory(dirname(path));
    return readLocal(path, row.size);
  }
  async function readArtifact(id: string) {
    z.uuid().parse(id);
    const row = (
      await options.database.query('SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2', [
        id,
        options.ownerId,
      ])
    ).rows[0];
    if (!row) throw new Error('An attachment is unavailable.');
    return readRow(row);
  }
  async function storeArtifact(
    bytes: Buffer,
    name: string,
    mimeType: string,
    threadId?: string,
    database?: Pick<PoolClient, 'query'>,
    onCreated?: (cleanup: () => Promise<void>) => void,
    temporary = false,
    source: ArtifactVersionSource = temporary ? 'upload' : 'store',
    visibility: 'draft' | 'published' = 'published',
    captured = true,
  ): Promise<Artifact> {
    if (!bytes.length || bytes.length > fileBytes)
      throw Object.assign(
        new Error(`Files must be between 1 byte and ${fileBytes / 1024 / 1024} MB.`),
        { statusCode: 400 },
      );
    const safeName = fileName(basename(name).replace(/[\r\n\x00-\x1f]/g, '')) || 'file';
    const store = async (client: Pick<PoolClient, 'query'>) => {
      if (
        threadId &&
        !(
          await client.query('SELECT id FROM threads WHERE id=$1 AND owner_id=$2', [
            z.uuid().parse(threadId),
            options.ownerId,
          ])
        ).rowCount
      )
        throw new Error('The conversation is unavailable.');
      const existing =
        source === 'publish'
          ? (
              await client.query(
                `SELECT * FROM artifacts WHERE owner_id=$1 AND thread_id IS NOT DISTINCT FROM $2::uuid
                   AND name=$3 AND expires_at IS NULL AND deleting_at IS NULL
                 ORDER BY id LIMIT 1 FOR UPDATE`,
                [options.ownerId, threadId || null, safeName],
              )
            ).rows[0]
          : undefined;
      const id = (existing?.id as string | undefined) ?? randomUUID();
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (existing) {
        const newest = (
          await client.query(
            'SELECT sha256 FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2 ORDER BY version DESC LIMIT 1',
            [options.ownerId, id],
          )
        ).rows[0];
        if (newest?.sha256 === digest)
          return { artifact: artifactView(existing), pruned: [] as string[] };
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `artifact:${options.ownerId}:${id}`,
      ]);
      await checkDirectory(directory, true);
      const version = await nextVersion(client, id);
      const path = version === 1 ? location(id) : versionLocation(id, version);
      try {
        await writeFile(path, bytes, { mode: 0o600, flag: 'wx' });
        const row = existing
          ? (
              await client.query(
                `UPDATE artifacts SET storage_path=$3,size=$4,mime_type=$5,version=$7,
                   visibility=$8,captured=$9,
                   expires_at=CASE WHEN $6 THEN expires_at ELSE NULL END
                 WHERE owner_id=$1 AND id=$2 RETURNING *`,
                [
                  options.ownerId,
                  id,
                  path,
                  bytes.length,
                  mimeType,
                  source === 'upload',
                  version,
                  visibility,
                  captured,
                ],
              )
            ).rows[0]
          : (
              await client.query(
                `INSERT INTO artifacts(id,owner_id,thread_id,name,mime_type,size,storage_path,expires_at,version,visibility,captured)
                 VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8 THEN clock_timestamp()+interval '24 hours' END,$9,$10,$11) RETURNING *`,
                [
                  id,
                  options.ownerId,
                  threadId || null,
                  safeName,
                  mimeType,
                  bytes.length,
                  path,
                  temporary,
                  version,
                  visibility,
                  captured,
                ],
              )
            ).rows[0];
        await client.query(
          `INSERT INTO artifact_versions(id,artifact_id,owner_id,version,storage_path,size,mime_type,source,sha256)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            randomUUID(),
            id,
            options.ownerId,
            version,
            path,
            bytes.length,
            mimeType,
            source,
            digest,
          ],
        );
        const pruned = await pruneVersions(client, id);
        onCreated?.(async () => {
          const stored = await options.database.query(
            'SELECT 1 FROM artifact_versions WHERE artifact_id=$1 AND version=$2 AND owner_id=$3',
            [id, version, options.ownerId],
          );
          if (!stored.rowCount) await removeFiles([path]);
        });
        return { artifact: artifactView(row), pruned };
      } catch (error) {
        await removeFiles([path]);
        throw error;
      }
    };
    const stored = database ? await store(database) : await transact(store);
    await removeFiles(stored.pruned);
    return stored.artifact;
  }
  function storeUpload(bytes: Buffer, name: string, mimeType: string) {
    // The type is read from the file, not taken on trust from the client: measured 2026-12-15, an
    // Upload with no content type was stored as octet-stream and no reader would open it.
    return storeArtifact(
      bytes,
      name,
      sniffMimeType(bytes, name, mimeType),
      undefined,
      undefined,
      undefined,
      true,
    );
  }
  async function renewUploads(ids: string[]) {
    const unique = ownedIds(ids, 100);
    if (!unique.length) return [];
    return transact(async (client) => {
      const rows = (
        await client.query(
          'SELECT * FROM artifacts WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND deleting_at IS NULL ORDER BY id FOR UPDATE',
          [options.ownerId, unique],
        )
      ).rows;
      const available = [];
      for (const row of rows) {
        try {
          await checkFile(row);
          available.push(row);
        } catch {}
      }
      await client.query(
        "UPDATE artifacts SET expires_at=clock_timestamp()+interval '24 hours' WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND expires_at IS NOT NULL AND deleting_at IS NULL",
        [options.ownerId, available.map((row) => row.id)],
      );
      return available.map(artifactView);
    });
  }
  async function retainArtifacts(ids: string[], client: Pick<PoolClient, 'query'>) {
    const unique = ownedIds(ids);
    if (!unique.length) return;
    const rows = (
      await client.query(
        'SELECT * FROM artifacts WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',
        [options.ownerId, unique],
      )
    ).rows;
    if (rows.length !== unique.length) throw unavailable();
    for (const row of rows) await checkFile(row);
    await client.query(
      'UPDATE artifacts SET expires_at=NULL WHERE owner_id=$1 AND id=ANY($2::uuid[])',
      [options.ownerId, unique],
    );
  }
  function resolvePublication(threadId: string, path: string, name?: string) {
    z.uuid().parse(threadId);
    if (!path || path.length > 4096 || path.includes('\0') || path.includes('\\'))
      throw new Error('A workspace file path is required.');
    const base = `/workspace/${threadId}`;
    const actual = posix.resolve(base, path);
    if (!actual.startsWith(base + '/'))
      throw new Error('Only files inside this workspace can be published.');
    const file = posix.basename(actual);
    const suffix = /\.(?:n8n\.json|tar\.gz)$/i.exec(file)?.[0] ?? extname(file);
    return {
      relativePath: posix.relative(base, actual),
      fileName:
        name && !name.toLowerCase().endsWith(suffix.toLowerCase())
          ? `${name}${suffix}`
          : name || file,
      mimeType: fileMimeType(actual),
    };
  }
  async function publishArtifact(
    threadId: string,
    path: string,
    name: string | undefined,
    read: (
      threadId: string,
      path: string,
      maxBytes: number,
      purpose?: 'attachment' | 'publication',
    ) => Promise<Uint8Array>,
    database?: Pick<PoolClient, 'query'>,
    onCreated?: (cleanup: () => Promise<void>) => void,
  ) {
    const resolved = resolvePublication(threadId, path, name);
    return storeArtifact(
      Buffer.from(await read(threadId, resolved.relativePath, fileBytes, 'publication')),
      resolved.fileName,
      resolved.mimeType,
      threadId,
      database,
      onCreated,
      false,
      'publish',
    );
  }
  async function promoteArtifacts(ids: string[], database?: Pick<PoolClient, 'query'>) {
    const unique = ownedIds(ids, 500);
    if (!unique.length) return;
    const run = (client: Pick<PoolClient, 'query'>) =>
      client.query(
        "UPDATE artifacts SET visibility='published' WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND visibility='draft' AND deleting_at IS NULL",
        [options.ownerId, unique],
      );
    await (database ? run(database) : transact(run));
  }
  async function abandonArtifacts(ids: string[], database?: Pick<PoolClient, 'query'>) {
    const unique = ownedIds(ids, 500);
    if (!unique.length) return;
    const run = (client: Pick<PoolClient, 'query'>) =>
      client.query(
        "UPDATE artifacts SET expires_at=clock_timestamp()+interval '1 hour' WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND visibility='draft' AND deleting_at IS NULL",
        [options.ownerId, unique],
      );
    await (database ? run(database) : transact(run));
  }
  async function listVersions(id: string) {
    z.uuid().parse(id);
    const artifact = (
      await options.database.query(
        'SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL',
        [id, options.ownerId],
      )
    ).rows[0];
    if (!artifact) throw unavailable();
    if (artifact.visibility !== 'published' || !artifact.captured) throw unavailable();
    const versions = (
      await options.database.query(
        'SELECT * FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2 ORDER BY version DESC',
        [options.ownerId, id],
      )
    ).rows;
    return { artifact: artifactView(artifact), versions: versions.map(artifactVersionView) };
  }
  async function restoreVersion(id: string, version: number) {
    z.uuid().parse(id);
    if (!Number.isInteger(version) || version < 1) throw unavailable();
    const restored = await transact(async (client) => {
      const artifact = (
        await client.query(
          'SELECT id FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL FOR UPDATE',
          [id, options.ownerId],
        )
      ).rows[0];
      if (!artifact) throw unavailable();
      const source = (
        await client.query(
          'SELECT * FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2 AND version=$3',
          [options.ownerId, id, version],
        )
      ).rows[0];
      if (!source) throw unavailable();
      const bytes = await readVersion(source);
      const next = await nextVersion(client, id);
      const path = versionLocation(id, next);
      try {
        await writeFile(path, bytes, { mode: 0o600, flag: 'wx' });
        const row = (
          await client.query(
            `UPDATE artifacts SET storage_path=$3,size=$4,mime_type=$5,version=$6,expires_at=NULL
             WHERE owner_id=$1 AND id=$2 RETURNING *`,
            [options.ownerId, id, path, bytes.length, source.mime_type, next],
          )
        ).rows[0];
        await client.query(
          `INSERT INTO artifact_versions(id,artifact_id,owner_id,version,storage_path,size,mime_type,source,sha256)
           VALUES($1,$2,$3,$4,$5,$6,$7,'restore',$8)`,
          [
            randomUUID(),
            id,
            options.ownerId,
            next,
            path,
            bytes.length,
            source.mime_type,
            createHash('sha256').update(bytes).digest('hex'),
          ],
        );
        return {
          artifact: artifactView(row),
          version: next,
          pruned: await pruneVersions(client, id),
        };
      } catch (error) {
        await removeFiles([path]);
        throw error;
      }
    });
    await removeFiles(restored.pruned);
    return { artifact: restored.artifact, version: restored.version };
  }
  async function readThreadArtifacts(
    threadId: string,
    ids: string[],
  ): Promise<MessagingAttachment[]> {
    z.uuid().parse(threadId);
    z.array(z.uuid()).min(1).parse(ids);
    const unique = [...new Set(ids)];
    const rows = (
      await options.database.query(
        'SELECT a.id,a.name,a.mime_type,a.size,a.storage_path,a.deleting_at FROM artifacts a JOIN threads th ON th.id=a.thread_id WHERE a.id=ANY($1::uuid[]) AND a.owner_id=$2 AND th.owner_id=$2 AND a.thread_id=$3',
        [unique, options.ownerId, threadId],
      )
    ).rows;
    if (rows.length !== unique.length) throw new Error('An attachment is unavailable.');
    return unique.map((id) => {
      const row = rows.find((item) => item.id === id)!;
      checkRow(row);
      return {
        name: row.name,
        mimeType: row.mime_type,
        size: row.size,
        read: () => readRow(row),
      };
    });
  }
  async function closeCursor() {
    const current = cursor;
    cursor = undefined;
    await current?.close();
  }
  async function sweep() {
    if (closed) return { removed: 0, orphans: 0, failed: 0 };
    if (sweeping) return sweeping;
    sweeping = collect().finally(() => {
      sweeping = undefined;
    });
    return sweeping;
  }
  async function collect() {
    const counts = { removed: 0, orphans: 0, failed: 0 };
    const eligible = `a.owner_id=$1 AND (a.thread_id IS NULL OR a.visibility='draft')
      AND (a.deleting_at IS NOT NULL OR a.expires_at<=clock_timestamp())
      AND NOT EXISTS (SELECT 1 FROM artifact_versions v WHERE v.owner_id=$1
        AND v.artifact_id=a.id AND v.source<>'upload' AND a.visibility<>'draft')
      AND (a.visibility='draft' OR NOT EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=$1
        AND m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text))))`;
    try {
      const candidates = (
        await options.database.query(
          `SELECT a.id FROM artifacts a WHERE ${eligible} ORDER BY COALESCE(a.deleting_at,a.expires_at),a.id LIMIT 100`,
          [options.ownerId],
        )
      ).rows;
      const deadline = Date.now() + 500;
      for (const { id } of candidates) {
        if (closed || Date.now() >= deadline) break;
        try {
          const locked = await transact(async (client) => {
            const row = (
              await client.query(
                `SELECT a.* FROM artifacts a WHERE ${eligible} AND a.id=$2 FOR UPDATE SKIP LOCKED`,
                [options.ownerId, id],
              )
            ).rows[0];
            if (!row) return;
            await client.query(
              'UPDATE artifacts SET deleting_at=clock_timestamp() WHERE owner_id=$1 AND id=$2',
              [options.ownerId, id],
            );
            const versions = (
              await client.query(
                'SELECT storage_path FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2',
                [options.ownerId, id],
              )
            ).rows.map((version) => String(version.storage_path));
            return { row, versions };
          });
          if (!locked) continue;
          for (const path of [...new Set([...locked.versions, storagePath(locked.row)])]) {
            try {
              await checkDirectory(dirname(path));
              if (!(await lstat(path)).isFile()) throw unavailable();
              await unlink(path);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            }
          }
          await options.database.query(
            'DELETE FROM artifact_versions WHERE owner_id=$1 AND artifact_id=$2',
            [options.ownerId, id],
          );
          const removed = await options.database.query(
            'DELETE FROM artifacts WHERE owner_id=$1 AND id=$2 AND deleting_at IS NOT NULL',
            [options.ownerId, id],
          );
          counts.removed += removed.rowCount ?? 0;
        } catch {
          counts.failed++;
        }
      }
    } catch {
      counts.failed++;
    }
    try {
      await checkDirectory(directory);
      cursor ??= await opendir(directory);
      const deadline = Date.now() + 500;
      for (let inspected = 0; inspected < 100 && Date.now() < deadline && !closed; inspected++) {
        const entry = await cursor.read();
        if (!entry) {
          await closeCursor();
          break;
        }
        if (
          !entry.isFile() ||
          !z.uuid().safeParse(entry.name).success ||
          entry.name !== entry.name.toLowerCase()
        )
          continue;
        try {
          const path = location(entry.name);
          const info = await lstat(path);
          if (!info.isFile() || info.mtimeMs > Date.now() - 24 * 60 * 60 * 1000) continue;
          await transact(async (client) => {
            const locked = await client.query(
              'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',
              [`artifact:${options.ownerId}:${entry.name}`],
            );
            if (!locked.rows[0].locked) return;
            if (
              (
                await client.query('SELECT 1 FROM artifacts WHERE owner_id=$1 AND id=$2', [
                  options.ownerId,
                  entry.name,
                ])
              ).rowCount
            )
              return;
            const current = await lstat(path);
            if (!current.isFile() || current.mtimeMs > Date.now() - 24 * 60 * 60 * 1000) return;
            await unlink(path);
            counts.orphans++;
          });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') counts.failed++;
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') counts.failed++;
      await closeCursor().catch(() => {});
    }
    return counts;
  }
  function close() {
    closed = true;
    closing ??= (async () => {
      try {
        await sweeping;
      } finally {
        await closeCursor();
      }
    })();
    return closing;
  }
  return {
    storeArtifact,
    storeUpload,
    publishArtifact,
    resolvePublication,
    readArtifact,
    readThreadArtifacts,
    listVersions,
    restoreVersion,
    promoteArtifacts,
    abandonArtifacts,
    renewUploads,
    retainArtifacts,
    sweep,
    close,
  };
}

export type ArtifactService = ReturnType<typeof createArtifactService>;
export const localArtifacts = createArtifactService({
  database: pool,
  ownerId,
  localRoot: dataRoot,
  ...(previousDataRoot && previousDataRoot !== dataRoot
    ? { previousRoots: [previousDataRoot] }
    : {}),
});
