/**
 * Backs up the database and the owner's files, prunes old archives, and restores one.
 *
 * The database is copied as the cluster's data directory while the cluster is stopped: the
 * embedded install ships no matching pg_dump, and a copy of a stopped directory is the whole
 * database, schema and rows alike. The manifest records the counts the copy was taken at, so a
 * restore is proven by counting again rather than by hoping.
 *
 * Usage:
 *   tsx scripts/backup.ts run --pg-data DIR --pg-ctl PATH --port N --data-root DIR [--out DIR] [--keep N] [--max-age-days N]
 *   tsx scripts/backup.ts restore ARCHIVE --pg-data DIR --pg-ctl PATH --port N [--data-root DIR]
 *   tsx scripts/backup.ts prune --out DIR [--keep N] [--max-age-days N]
 *
 * Secrets stay out of the archive: the vault, the access key and the trace key are not copied.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  backedUpDirectories,
  backupName,
  backupsToPrune,
  restoreProblems,
  type BackupManifest,
} from '../src/server/backup.ts';

function argument(name: string, fallback?: string) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) {
    if (fallback !== undefined) return fallback;
    throw new Error(`--${name} is required.`);
  }
  return process.argv[index + 1]!;
}

function psql(port: number, sql: string, database = 'postgres') {
  return execFileSync(
    'psql',
    [
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      'postgres',
      '-d',
      database,
      '-v',
      'ON_ERROR_STOP=1',
      '-tAc',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

function cluster(port: number, ctl: string, data: string, action: 'start' | 'stop') {
  if (action === 'stop')
    execFileSync(ctl, ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'pipe' });
  else
    execFileSync(
      ctl,
      [
        '-D',
        data,
        '-o',
        `-p ${port} -k /tmp`,
        '-l',
        join(tmpdir(), 'pg-backup.log'),
        '-w',
        'start',
      ],
      {
        stdio: 'pipe',
      },
    );
}

/** Exact counts of every table in every database, because an approximate one proves nothing. */
function counts(port: number, database: string) {
  const names = psql(
    port,
    "select table_name from information_schema.tables where table_schema='public' order by 1",
    database,
  )
    .split('\n')
    .filter(Boolean);
  let rows = 0;
  for (const name of names)
    rows += Number(
      execFileSync(
        'psql',
        [
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'postgres',
          '-d',
          database,
          '-tAc',
          `select count(*) from "${name}"`,
        ],
        { encoding: 'utf8' },
      ).trim(),
    );
  return { tables: names.length, rows };
}

function directoryBytes(path: string): number {
  if (!existsSync(path)) return 0;
  return readdirSync(path).reduce((total, entry) => {
    const full = join(path, entry);
    const info = statSync(full);
    return total + (info.isDirectory() ? directoryBytes(full) : info.size);
  }, 0);
}

/**
 * Where an archive lives when nobody names a directory: beside the data root, never in a
 * Temporary directory, because a backup has to outlive the event it is needed for.
 */
export function defaultBackupDirectory(dataRoot: string) {
  return dataRoot ? join(dataRoot, 'backups') : join(homedir(), '.mute', 'backups');
}

/** A port nothing is listening on, for the throwaway cluster that proves a copy opens. */
function freePort(from: number) {
  for (let port = from; port < from + 200; port += 1) {
    try {
      execFileSync(
        'psql',
        [
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'postgres',
          '-d',
          'postgres',
          '-tAc',
          'select 1',
        ],
        {
          stdio: 'pipe',
        },
      );
    } catch {
      return port;
    }
  }
  throw new Error('No free port for the verification cluster.');
}

/**
 * Copies a running cluster and proves the copy opens. Postgres recovers a copy that was taken
 * While it ran, so a copy that reaches ready is a copy of a whole database, taken with no stop.
 */
function copyRunningCluster(pgData: string, pgCtl: string, port: number, into: string) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    rmSync(into, { recursive: true, force: true });
    cpSync(pgData, into, {
      recursive: true,
      filter: (source) => !source.endsWith('postmaster.pid'),
    });
    const checkPort = freePort(port + 1);
    try {
      cluster(checkPort, pgCtl, into, 'start');
      return checkPort;
    } catch {
      if (attempt === 2) throw new Error('The copied cluster did not open, so it is not a backup.');
    }
  }
  throw new Error('The copied cluster did not open, so it is not a backup.');
}

function run() {
  const pgData = argument('pg-data');
  const pgCtl = argument('pg-ctl');
  const port = Number(argument('port'));
  const dataRoot = argument('data-root', '');
  const out = argument('out', defaultBackupDirectory(dataRoot));
  const keep = Number(argument('keep', '7'));
  const maxAgeDays = Number(argument('max-age-days', '30'));
  const database = argument('database', 'mute24');
  const online = process.argv.includes('--online');
  mkdirSync(out, { recursive: true });
  const created = new Date();
  const name = backupName(created);
  const archivePath = join(out, name);
  const work = mkdtempSync(join(tmpdir(), 'mute-backup-'));
  let stopped = false;
  let checkPort: number | undefined;
  try {
    let before: { tables: number; rows: number };
    if (online) {
      // No stop: the copy is taken from the running cluster and counted from the copy itself.
      checkPort = copyRunningCluster(pgData, pgCtl, port, join(work, basename(pgData)));
      before = counts(checkPort, database);
      // The verification cluster writes its own postmaster.pid into the copy, and an archive
      // That carries one cannot be started as a restore.
      cluster(checkPort, pgCtl, join(work, basename(pgData)), 'stop');
      rmSync(join(work, basename(pgData), 'postmaster.pid'), { force: true });
      checkPort = undefined;
    } else {
      before = counts(port, database);
      cluster(port, pgCtl, pgData, 'stop');
      stopped = true;
      cpSync(pgData, join(work, basename(pgData)), { recursive: true });
      cluster(port, pgCtl, pgData, 'start');
      stopped = false;
    }
    const files = backedUpDirectories
      .filter((directory) => dataRoot && existsSync(join(dataRoot, directory)))
      .map((directory) => {
        cpSync(join(dataRoot, directory), join(work, directory), { recursive: true });
        return { name: directory, bytes: directoryBytes(join(work, directory)) };
      });
    const manifest: BackupManifest = {
      created: created.toISOString(),
      database: before,
      files,
      archive: { bytes: 0, sha256: '' },
    };
    writeFileSync(join(work, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    execFileSync('tar', ['-czf', archivePath, '-C', work, '.']);
    const bytes = readFileSync(archivePath);
    manifest.archive = {
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    writeFileSync(`${archivePath}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
    const pruned = backupsToPrune(
      readdirSync(out).filter((entry) => entry.endsWith('.tar.gz')),
      { keep, maxAgeDays, now: created },
    );
    for (const entry of pruned) rmSync(join(out, entry), { force: true });
    console.log(
      JSON.stringify(
        {
          event: 'backup',
          path: archivePath,
          bytes: bytes.length,
          created: manifest.created,
          database: manifest.database,
          files: manifest.files,
          pruned,
        },
        null,
        2,
      ),
    );
  } finally {
    if (stopped) cluster(port, pgCtl, pgData, 'start');
    if (checkPort !== undefined) cluster(checkPort, pgCtl, join(work, basename(pgData)), 'stop');
    rmSync(work, { recursive: true, force: true });
  }
}

function restore() {
  const archive = process.argv[3];
  if (!archive) throw new Error('restore needs an archive path.');
  const pgData = argument('pg-data');
  const pgCtl = argument('pg-ctl');
  const port = Number(argument('port'));
  const dataRoot = argument('data-root', '');
  const database = argument('database', 'mute24');
  const work = mkdtempSync(join(tmpdir(), 'mute-restore-'));
  const started = Date.now();
  try {
    execFileSync('tar', ['-xzf', archive, '-C', work]);
    const manifest = JSON.parse(
      readFileSync(join(work, 'manifest.json'), 'utf8'),
    ) as BackupManifest;
    const clusterDir = readdirSync(work).find((entry) =>
      existsSync(join(work, entry, 'PG_VERSION')),
    );
    if (!clusterDir) throw new Error('The archive has no cluster directory.');
    if (existsSync(join(pgData, 'postmaster.pid'))) cluster(port, pgCtl, pgData, 'stop');
    if (existsSync(pgData)) renameSync(pgData, `${pgData}.before-restore-${started}`);
    cpSync(join(work, clusterDir), pgData, { recursive: true });
    cluster(port, pgCtl, pgData, 'start');
    const directories = manifest.files.map(({ name }) => name);
    if (dataRoot)
      for (const name of directories)
        if (existsSync(join(work, name)))
          cpSync(join(work, name), join(dataRoot, name), { recursive: true });
    const problems = restoreProblems(manifest, { ...counts(port, database), directories });
    console.log(
      JSON.stringify(
        {
          event: 'restore',
          archive,
          pgData,
          ms: Date.now() - started,
          database: counts(port, database),
          manifest: manifest.database,
          directories,
          ok: problems.length === 0,
          problems,
        },
        null,
        2,
      ),
    );
    if (problems.length) process.exitCode = 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function prune() {
  const out = argument('out');
  const keep = Number(argument('keep', '7'));
  const maxAgeDays = Number(argument('max-age-days', '30'));
  const pruned = backupsToPrune(
    existsSync(out) ? readdirSync(out).filter((entry) => entry.endsWith('.tar.gz')) : [],
    { keep, maxAgeDays, now: new Date() },
  );
  for (const entry of pruned) rmSync(join(out, entry), { force: true });
  console.log(JSON.stringify({ event: 'prune', pruned }, null, 2));
}

const command = process.argv[2];
const everyHours = Number(argument('every-hours', '0'));
if (command === 'run' && everyHours > 0) {
  // A backup that only runs when someone remembers is not a backup schedule.
  const tick = () => {
    try {
      run();
    } catch (error) {
      console.error(JSON.stringify({ event: 'backup_failed', message: String(error) }));
    }
    setTimeout(tick, everyHours * 3_600_000).unref();
  };
  tick();
} else if (command === 'run') run();
else if (command === 'restore') restore();
else if (command === 'prune') prune();
else throw new Error('Use run, restore or prune.');
