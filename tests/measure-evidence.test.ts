import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
// @ts-expect-error plain .mjs with no declarations
import { rotatedStartupLog } from '../desktop/main/startup-log.mjs';
// @ts-expect-error plain .mjs with no declarations
import { appLogFiles, appLogText, appRecord } from '../scripts/lib/app-logs.mjs';
// @ts-expect-error plain .mjs with no declarations
import * as oneClock from '../scripts/lib/one-clock.mjs';

/*
 * Three definitions, each of which was wrong in a way that produced a plausible number.
 *
 * 1. A stage's evidence is what the app said, from both channels it says it on. An empty stderr was
 *    being reported as silence while the app had written a full record to logs/startup.log.
 * 2. A bounded log keeps the prologue. Keeping only the newest half bounded it and threw away the
 *    start record and the runtime preparation, which is what a cold-start number is made of.
 * 3. A duration is between two marks of one clock. Subtracting the app's stamp from this process's
 *    clock produced the skew plus the event, and read a 14.5-second shutdown as a 137.6-second one.
 */

const profile = () => {
  const root = mkdtempSync(join(tmpdir(), 'app-record-'));
  mkdirSync(join(root, 'logs'), { recursive: true });
  return root;
};

test('an empty stderr is not silence when the app wrote a record', () => {
  const root = profile();
  writeFileSync(
    join(root, 'logs', 'startup.log'),
    '2026-12-29T10:00:00.000Z start version=0.10.30\n' +
      '2026-12-29T10:00:02.000Z Preparing local runtime.\n' +
      '2026-12-29T10:01:40.000Z Local runtime prepared. ms=98512\n',
  );
  const line = appRecord({ stderr: '', root });
  assert.match(line, /app record \(startup\.log, last 3\)/);
  assert.match(line, /Local runtime prepared\. ms=98512/);
  assert.equal(line.includes('(none)'), false);
  assert.equal(/no \.log/.test(line), false);
});

test('stderr and the record are both carried when both exist', () => {
  const root = profile();
  writeFileSync(join(root, 'logs', 'startup.log'), '2026-12-29T10:00:00.000Z Mute is quitting.\n');
  const line = appRecord({ stderr: 'GPU process crashed', root });
  assert.match(line, /^app stderr: GPU process crashed; app record/);
});

test('no record and no stderr says so, which is a different fact from an empty stderr', () => {
  const root = profile();
  const line = appRecord({ stderr: '', root });
  assert.match(line, /app record: none/);
  assert.match(line, /stderr was empty/);
});

test('a bounded startup log keeps the first lines and the newest', () => {
  let text = '';
  for (let index = 0; index < 1200; index += 1)
    text += `2026-12-29T10:00:00.000Z line ${index} ${'x'.repeat(80)}\n`;
  const kept = rotatedStartupLog(text);
  assert.ok(Buffer.byteLength(kept) <= 40 * 1024, 'the file stays bounded');
  assert.ok(kept.includes('line 0 '), 'the start record survives');
  assert.ok(kept.includes('Local runtime prepared') === false);
  assert.ok(kept.includes('line 1199 '), 'the newest line survives');
  assert.match(kept, /bytes in between were left out/);
  // Every kept line is whole: the marker is its own line and nothing is cut mid-line.
  for (const line of kept.split('\n').filter(Boolean))
    assert.match(line, /^(\d{4}-\d{2}-\d{2}T|startup\.log kept)/);
});

test('a startup log under the cap is left exactly as it is', () => {
  const text = '2026-12-29T10:00:00.000Z start version=0.10.30\n';
  assert.equal(rotatedStartupLog(text), text);
});

test('a duration is only ever between two marks of one clock', () => {
  const launched = oneClock.harnessMark(1_000);
  assert.equal(oneClock.durationMs(launched, oneClock.harnessMark(15_500)), 14_500);
  // The app's own stamp for the same event, 5.3 seconds behind this process's clock. Subtracting it
  // from the harness reading is what turned a 14.5-second shutdown into a 137.6-second one.
  const appStamp = oneClock.appMark('2026-12-29T10:00:00.000Z Local runtime prepared. ms=98512');
  assert.equal(oneClock.durationMs(launched, appStamp), null);
  assert.equal(
    oneClock.skewMs(appStamp, oneClock.harnessMark(Date.parse('2026-12-29T10:00:05.300Z'))),
    -5300,
  );
});

test('the app stamps and its own millisecond field are read, not invented', () => {
  const line = '2026-12-29T10:01:40.250Z Local runtime prepared. ms=98512';
  assert.deepEqual(oneClock.appMark(line), {
    clock: 'app',
    at: Date.parse('2026-12-29T10:01:40.250Z'),
  });
  assert.equal(oneClock.appDurationMs(line), 98512);
  assert.equal(oneClock.appMark('no stamp here'), null);
  assert.equal(oneClock.appDurationMs('no field here'), null);
});

test('a reader with no root is a fault, not evidence that the app said nothing', () => {
  // The capture runs reported "the app never logged Local runtime prepared." against an app whose own
  // record said phase=ready: the harness called appLogText() with no root, readdirSync(undefined)
  // threw, the throw was swallowed, and the check blamed the app for the silence it had invented.
  assert.throws(() => appLogText(), /need the app data directory/);
  assert.throws(() => appLogFiles(''), /need the app data directory/);
  assert.throws(() => appLogFiles(undefined), /need the app data directory/);
  // The one caller that may have no root is appRecord, which reports "none" rather than reading.
  assert.match(appRecord({ stderr: '', root: '' }), /app record: none/);
});

test('the reader finds the log wherever the app put it under its data folder', () => {
  const root = profile();
  const nested = join(root, 'profiles', 'local', 'logs');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, 'startup.log'), '2026-12-30T10:00:00.000Z Local runtime prepared.\n');
  assert.equal(appLogFiles(root).length, 1);
  assert.match(appLogText(root), /Local runtime prepared\./);
});

test('a database journal is not counted as one of the app records', () => {
  // LevelDB keeps 000003.log beside startup.log, and the capture run's app record listed it four
  // times. A count that includes it reads as evidence about the app and is a fact about its database.
  const root = profile();
  const nested = join(root, 'profiles', 'local', 'logs');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, 'startup.log'), '2026-12-30T10:00:00.000Z Local runtime prepared.\n');
  const database = join(root, 'profiles', 'local', 'database', 'data');
  mkdirSync(database, { recursive: true });
  writeFileSync(join(database, '000003.log'), 'journal\n');
  const files = appLogFiles(root);
  assert.equal(files.length, 1);
  assert.match(files[0], /startup\.log$/);
});
