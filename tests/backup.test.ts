import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backupName,
  backupTime,
  backupsToPrune,
  restoreProblems,
  type BackupManifest,
} from '../src/server/backup.ts';

const manifest: BackupManifest = {
  created: '2026-12-10T12:00:00.000Z',
  database: { tables: 58, rows: 1_240 },
  files: [
    { name: 'artifacts', bytes: 120 },
    { name: 'sessions', bytes: 480 },
  ],
  archive: { bytes: 2_048, sha256: 'a'.repeat(64) },
};

test('a backup name sorts by time and reads back as the time it was written', () => {
  const earlier = backupName(new Date('2026-12-10T09:00:00Z'));
  const later = backupName(new Date('2026-12-10T12:30:05Z'));
  assert.ok(earlier < later, 'the later backup must sort after the earlier one');
  assert.equal(backupTime(later)?.toISOString(), '2026-12-10T12:30:05.000Z');
});

test('a name this tool did not write is left alone rather than guessed at', () => {
  assert.equal(backupTime('mute-backup-manual.tar.gz'), undefined);
  assert.deepEqual(
    backupsToPrune(['notes.txt', 'mute-backup-manual.tar.gz'], {
      keep: 0,
      maxAgeDays: 1,
      now: new Date('2026-12-10T12:00:00Z'),
    }),
    [],
  );
});

test('pruning keeps the newest backups and drops the ones past the age limit', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const names = [
    backupName(new Date('2026-12-10T11:00:00Z')),
    backupName(new Date('2026-12-10T10:00:00Z')),
    backupName(new Date('2026-12-10T09:00:00Z')),
    backupName(new Date('2026-11-01T09:00:00Z')),
  ];
  const pruned = backupsToPrune(names, { keep: 2, maxAgeDays: 30, now });
  assert.deepEqual(pruned.sort(), [names[2]!, names[3]!].sort());
});

test('a restore that comes back short says exactly what is missing', () => {
  assert.deepEqual(
    restoreProblems(manifest, { tables: 58, rows: 1_240, directories: ['artifacts', 'sessions'] }),
    [],
  );
  assert.deepEqual(
    restoreProblems(manifest, { tables: 57, rows: 1_240, directories: ['artifacts', 'sessions'] }),
    ['tables: the manifest says 58, the restore has 57'],
  );
  assert.deepEqual(
    restoreProblems(manifest, { tables: 58, rows: 1_239, directories: ['artifacts', 'sessions'] }),
    ['rows: the manifest says 1240, the restore has 1239'],
  );
  assert.deepEqual(
    restoreProblems(manifest, { tables: 58, rows: 1_240, directories: ['artifacts'] }),
    ['missing directories: sessions'],
  );
});
