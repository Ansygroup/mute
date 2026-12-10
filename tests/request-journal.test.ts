import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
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
