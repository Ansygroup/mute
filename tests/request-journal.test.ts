import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createWriteQueue,
  journalFile,
  journalRequest,
  journalRouting,
  parseJournalLine,
  recordRequest,
} from '../src/server/request-journal.ts';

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

// The file holds the owner's own words, so it is private to them and it cannot grow forever.
// These two properties are the difference between a measurement aid and a leak or a full disk.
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

// Routing facts are written where the reply lands, from what the call site actually knows. A fact
// It does not have is written as "unknown": a default that claims knowledge is how a measurement
// Starts lying, and the routing decision is measured from these lines.

test('a routed request records the provider, model, reason, outcome and time', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'requests.jsonl');
  await journalRouting(
    {
      difficulty: 'hard',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      reason: 'fallback',
      outcome: 'ok',
      durationMs: 1234,
    },
    { MUTE_REQUEST_JOURNAL: path },
  );
  const line = JSON.parse((await readFile(path, 'utf8')).trim());
  assert.equal(line.kind, 'routing');
  assert.equal(line.difficulty, 'hard');
  assert.equal(line.provider, 'gemini');
  assert.equal(line.model, 'gemini-2.5-flash');
  assert.equal(line.reason, 'fallback');
  assert.equal(line.outcome, 'ok');
  assert.equal(line.durationMs, 1234);
  // The routing line carries no request text: the request line already holds it once.
  assert.equal('ask' in line, false);
});

test('a fact the call site does not have is written as unknown, not guessed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'requests.jsonl');
  await journalRouting(
    { difficulty: 'light', outcome: 'unavailable' },
    { MUTE_REQUEST_JOURNAL: path },
  );
  const line = JSON.parse((await readFile(path, 'utf8')).trim());
  assert.equal(line.provider, 'unknown');
  assert.equal(line.model, 'unknown');
  assert.equal(line.reason, 'unknown');
  assert.equal(line.durationMs, 'unknown');
  assert.equal(line.outcome, 'unavailable');
});

// The journal has rows from before lines had a kind. They are all request lines, and reading them
// As anything else would make the rows a deployment already holds unreadable - and the measurement
// Is built on them. This row is copied verbatim from a journal file written before the change.

test('a row written before kinds existed is read as a request row', () => {
  const legacy =
    '{"at":"2026-12-10T23:38:30.158Z","difficulty":"light","score":0,"chars":16,"ask":"hey, you around?"}';
  const line = parseJournalLine(legacy);
  assert.ok(line);
  assert.equal(line.kind, 'request');
  assert.equal(line.difficulty, 'light');
  assert.equal((line as { ask?: string }).ask, 'hey, you around?');
});

test('a slow first write still lands before a fast second one', async () => {
  // Without the queue the second write finishes first: the first is held here for 30 ms, which is
  // The same interleaving that put a routing row above its request row in CI.
  const queue = createWriteQueue();
  const order: string[] = [];
  const slow = queue(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    order.push('first');
  });
  const fast = queue(async () => {
    order.push('second');
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ['first', 'second']);
});

test('the routing row lands after the request row, even when both are fired at once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'));
  const path = join(dir, 'requests.jsonl');
  const env = { MUTE_REQUEST_JOURNAL: path };
  // The gateway fires both without waiting, so neither delays the owner's answer.
  const request = journalRequest('write the brief and send it', env);
  const routing = journalRouting({ difficulty: 'standard', outcome: 'ok' }, env);
  await Promise.all([request, routing]);
  const lines = (await readFile(path, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { kind: string; ask?: string });
  assert.equal(lines.length, 2);
  assert.equal(lines[0]!.kind, 'request');
  assert.equal(lines[0]!.ask, 'write the brief and send it');
  assert.equal(lines[1]!.kind, 'routing');
});

test('a routing row keeps its own kind when it is read back', () => {
  const line = parseJournalLine(
    '{"kind":"routing","at":"2026-12-11T00:00:00.000Z","difficulty":"hard","provider":"gemini","model":"gemini-2.5-flash","reason":"primary","outcome":"ok","durationMs":900}',
  );
  assert.ok(line);
  assert.equal(line.kind, 'routing');
  assert.equal((line as { provider?: string }).provider, 'gemini');
});
