import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { journalFile, journalRequest, recordRequest } from '../src/server/request-journal.ts';

// The journal exists so a held-out set can come from real traffic. These cases pin the two things
// That make it safe: it writes nothing unless it is asked to, and a journal it cannot write never
// Breaks the reply it was recording.

test('no journal is configured unless the environment names a file', () => {
  assert.equal(journalFile({}), undefined);
  assert.equal(journalFile({ MUTE_REQUEST_JOURNAL: '   ' }), undefined);
  assert.equal(journalFile({ MUTE_REQUEST_JOURNAL: '/tmp/j.jsonl' }), '/tmp/j.jsonl');
});

test('a configured journal gets one line per request, with the class and the text', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'nested', 'requests.jsonl');
  await journalRequest('hey, you around?', { MUTE_REQUEST_JOURNAL: path });
  await journalRequest('اكتبلي ثلاث خطوات لمراجعة كود قبل الدمج.', { MUTE_REQUEST_JOURNAL: path });
  const lines = (await readFile(path, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].difficulty, 'light');
  assert.equal(lines[0].ask, 'hey, you around?');
  assert.equal(lines[1].difficulty, 'hard');
  assert.equal(lines[1].chars, 'اكتبلي ثلاث خطوات لمراجعة كود قبل الدمج.'.length);
  assert.match(lines[0].at, /^\d{4}-\d{2}-\d{2}T/);
});

test('an unset journal writes nothing at all', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'requests.jsonl');
  await journalRequest('anything', {});
  await assert.rejects(readFile(path, 'utf8'));
});

test('a journal that cannot be written does not throw', async () => {
  await recordRequest('anything', '/dev/null/not-a-directory/requests.jsonl');
});

// The file holds the owner's own words, so it is private to them and it cannot grow forever: these
// two properties are the difference between a measurement aid and a leak or a full disk.
test('the journal file is private to the owner, and an existing wide file is tightened', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'requests.jsonl');
  await journalRequest('hey, you around?', { MUTE_REQUEST_JOURNAL: path });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await writeFile(path, '', { mode: 0o644 });
  await journalRequest('hey, you around?', { MUTE_REQUEST_JOURNAL: path });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('the journal rotates at five megabytes, keeping one backup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'requests.jsonl');
  const cap = 5 * 1024 * 1024;
  await writeFile(path, 'x'.repeat(cap));
  await journalRequest('اكتبلي ثلاث خطوات لمراجعة كود قبل الدمج.', { MUTE_REQUEST_JOURNAL: path });
  assert.equal((await stat(`${path}.1`)).size, cap);
  const lines = (await readFile(path, 'utf8')).trim().split('\n');
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0] as string).difficulty, 'hard');
});

test('the journal is documented and left off in the example environment', async () => {
  const example = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
  const docs = await readFile(
    new URL('../docs/src/content/docs/deploy/configuration.md', import.meta.url),
    'utf8',
  );
  assert.match(example, /^# MUTE_REQUEST_JOURNAL=$/m);
  assert.match(docs, /MUTE_REQUEST_JOURNAL/);
  assert.match(docs, /mode `600`/);
});
