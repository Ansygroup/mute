/**
 * What a backup holds, and how a restore proves it is sound.
 *
 * A backup is one archive: the database as SQL, the owner's files, and a manifest that says
 * What was in them. Secrets stay out of the archive on purpose: the vault, the access key and
 * The trace key are not user data to copy, and a copy of them is a copy of a secret.
 */
export type BackupManifest = {
  created: string;
  database: { tables: number; rows: number };
  files: Array<{ name: string; bytes: number }>;
  archive: { bytes: number; sha256: string };
};

/** The directories under the data root that hold the owner's own work. */
export const backedUpDirectories = [
  'artifacts',
  'workspaces',
  'sessions',
  'pi',
  'feedback-logs',
  'integration-identity',
] as const;

/** Never copied into an archive: a copy of a secret is a second secret to protect. */
export const excludedEntries = ['vault', 'access-key', 'trace-key'] as const;

const namePattern = /^mute-backup-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.tar\.gz$/;

/** A name that sorts by time, so the newest backup is the last one in a plain listing. */
export function backupName(at: Date): string {
  const iso = at.toISOString();
  return `mute-backup-${iso.slice(0, 10)}T${iso.slice(11, 19).replace(/:/g, '-')}Z.tar.gz`;
}

export function backupTime(name: string): Date | undefined {
  const found = namePattern.exec(name);
  if (!found) return undefined;
  const [, year, month, day, hour, minute, second] = found;
  const at = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isNaN(at.getTime()) ? undefined : at;
}

/**
 * The archives to delete so that `keep` newest ones remain and nothing older than
 * `maxAgeDays` is kept. An unreadable name is left alone rather than deleted.
 */
export function backupsToPrune(
  names: string[],
  options: { keep: number; maxAgeDays: number; now: Date },
): string[] {
  const dated = names
    .map((name) => ({ name, at: backupTime(name) }))
    .filter((entry): entry is { name: string; at: Date } => entry.at !== undefined)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  const oldestKept = options.now.getTime() - options.maxAgeDays * 86_400_000;
  return dated
    .filter((entry, index) => index >= options.keep || entry.at.getTime() < oldestKept)
    .map((entry) => entry.name);
}

/**
 * Why a restore is not the backup it came from. An empty list means the archive came back
 * With the same table count, the same row count and every directory it was written with.
 */
export function restoreProblems(
  expected: BackupManifest,
  actual: { tables: number; rows: number; directories: string[] },
): string[] {
  const problems: string[] = [];
  if (actual.tables !== expected.database.tables)
    problems.push(
      `tables: the manifest says ${expected.database.tables}, the restore has ${actual.tables}`,
    );
  if (actual.rows !== expected.database.rows)
    problems.push(
      `rows: the manifest says ${expected.database.rows}, the restore has ${actual.rows}`,
    );
  const missing = expected.files
    .map(({ name }) => name)
    .filter((name) => !actual.directories.includes(name));
  if (missing.length) problems.push(`missing directories: ${missing.join(', ')}`);
  return problems;
}
