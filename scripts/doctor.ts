import '../src/server/env.ts';
import { readFile, stat, statfs } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { doctorReport, doctorSummary, type DoctorFacts } from '../src/server/doctor.ts';

const root = resolve(import.meta.dirname, '..');

async function packageInfo() {
  const parsed = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')) as {
    version?: string;
    engines?: { node?: string };
  };
  return {
    version: parsed.version ?? 'unknown',
    nodeRequired: (parsed.engines?.node ?? '>=24').replace(/[^\d.]/g, ''),
  };
}

async function dataFolder(path: string): Promise<DoctorFacts['dataRootState']> {
  try {
    const info = await stat(path);
    if (info.isSymbolicLink()) return 'symlink';
    if (!info.isDirectory()) return 'not-a-directory';
  } catch {
    return 'missing';
  }
  try {
    await readFile(resolve(path, '.doctor-probe'), 'utf8').catch(() => undefined);
    const probe = resolve(path, '.doctor-probe');
    const { writeFile, rm } = await import('node:fs/promises');
    await writeFile(probe, 'probe', { mode: 0o600 });
    await rm(probe, { force: true });
    return 'ok';
  } catch {
    return 'not-writable';
  }
}

async function database(): Promise<DoctorFacts['database']> {
  const url = process.env.DATABASE_URL;
  if (!url) return { state: 'unset' };
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 4_000 });
  try {
    await client.connect();
    const { rows } = await client.query(
      "SELECT to_regclass('public.turns') IS NOT NULL AS present",
    );
    return { state: 'reachable', migrated: Boolean(rows[0]?.present) };
  } catch (error) {
    return { state: 'unreachable', reason: (error as Error).message.replace(/password=\S+/g, '') };
  } finally {
    await client.end().catch(() => {});
  }
}

async function freeSpace(path: string): Promise<DoctorFacts['disk']> {
  try {
    const info = await statfs(path);
    return { freeGb: Math.floor((info.bavail * info.bsize) / 1024 ** 3) };
  } catch {
    return { state: 'unknown' };
  }
}

async function portFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', () => done(false));
    server.once('listening', () => server.close(() => done(true)));
    server.listen(port, '127.0.0.1');
  });
}

const info = await packageInfo();
const dataRoot = resolve(process.env.MUTE_DATA_ROOT || resolve(root, '.local'));
const port = Number(process.env.PORT || 4310);
const facts: DoctorFacts = {
  node: process.versions.node,
  nodeRequired: info.nodeRequired,
  platform: `${process.platform} ${process.arch}`,
  version: info.version,
  dataRoot,
  dataRootState: await dataFolder(dataRoot),
  database: await database(),
  model: { state: 'unknown' },
  channels: { state: 'unknown' },
  disk: await freeSpace(dataRoot),
  port: { port, free: await portFree(port) },
  build: { present: existsSync(resolve(root, 'dist', 'web')) },
};

const { checks, ok } = doctorReport(facts);
const width = Math.max(...checks.map((check) => check.title.length));
for (const check of checks) {
  const mark = check.state === 'ok' ? 'ok  ' : check.state === 'fail' ? 'FAIL' : check.state;
  console.log(`${mark.padEnd(5)} ${check.title.padEnd(width)}  ${check.detail}`);
  if (check.state === 'fail' && check.next)
    console.log(`${' '.repeat(6)}${' '.repeat(width)}  -> ${check.next}`);
}
console.log('');
console.log(doctorSummary(facts, checks));
process.exit(ok ? 0 : 1);
