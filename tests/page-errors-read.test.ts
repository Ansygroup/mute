import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  PAGE_ERROR_CAP_PREFIX,
  pageErrorSummary,
  readPageErrors,
} from '../scripts/lib/page-errors.mjs';

/*
 * The three facts a walk has to tell apart, and the reason this file exists: a missing page-error
 * file is not "no page errors". The app creates the file when it writes its first log line, so
 * absence means the app never got that far - and a run that reads absence as a clean page reports a
 * green it never checked.
 */

test('a missing file, an empty file and a file with errors are three different readings', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-page-errors-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'page-errors.log');

  const missing = await readPageErrors(path);
  assert.equal(missing.present, false);
  assert.match(pageErrorSummary(missing), /never reached its first log line/);

  await writeFile(path, '');
  const empty = await readPageErrors(path);
  assert.equal(empty.present, true);
  assert.equal(empty.count, 0);
  assert.equal(pageErrorSummary(empty), 'no page errors recorded');

  await writeFile(
    path,
    '2027-01-01T10:00:00.000Z Page error in AccountSettings: boom\n' +
      '2027-01-01T10:00:01.000Z Page error: other\n',
  );
  const two = await readPageErrors(path);
  assert.equal(two.count, 2);
  assert.equal(two.capped, false);
  assert.equal(pageErrorSummary(two), '2 page errors recorded');
  assert.equal(two.entries.length, 2);
});

test('a capped file says so, and the cap line is not counted as an error', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-page-errors-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'page-errors.log');
  await writeFile(
    path,
    '2027-01-01T10:00:00.000Z Page error: boom\n' +
      `${PAGE_ERROR_CAP_PREFIX} 200 entries; later errors are not recorded here.\n`,
  );
  const read = await readPageErrors(path);
  assert.equal(read.count, 1);
  assert.equal(read.capped, true);
  assert.match(pageErrorSummary(read), /1 page error recorded and the file is at its cap/);
});
