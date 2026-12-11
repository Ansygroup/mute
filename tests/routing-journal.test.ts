// The routing journal answers one question from the record: which provider served a real request,
// And may that provider train on what it receives. It is on by default because the question had no
// Answer at all while the only journal was the one that also holds the owner's words, and it holds
// No request text and no user identity, so being on by default costs nothing private.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { routingJournalFile } from '../src/server/request-journal.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const marker = `marker-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const ask = `here is what I need before Friday: the contract signed and the invoice sent ${marker}`;

const plain: FreeProvider = {
  name: 'plain',
  baseUrl: 'http://plain',
  model: 'plain-1',
  keyEnv: 'PLAIN_JOURNAL_KEY',
  trainingPolicy: 'no',
};

test('the routing journal is on unless the deployment turns it off', () => {
  assert.match(routingJournalFile({}), /\.mute\/routing\.jsonl$/);
  assert.equal(routingJournalFile({ MUTE_ROUTING_JOURNAL: 'off' }), '');
  assert.equal(
    routingJournalFile({ MUTE_ROUTING_JOURNAL: ' /tmp/named.jsonl ' }),
    '/tmp/named.jsonl',
  );
});

test('one real request writes one line with the provider, its terms and the outcome', async () => {
  process.env.PLAIN_JOURNAL_KEY = 'plain-key';
  const dir = await mkdtemp(join(tmpdir(), 'routing-journal-'));
  const path = join(dir, 'routing.jsonl');
  process.env.MUTE_ROUTING_JOURNAL = path;
  const app = Fastify();
  registerFreeTierGateway(app, {
    chain: [plain],
    probe: false,
    ownerContent: false,
    fetchFn: (async () =>
      new Response(
        JSON.stringify({ created: 1_765_000_000, choices: [{ message: { content: 'done' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch,
  });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { messages: [{ role: 'user', content: ask }] },
  });
  assert.equal(res.statusCode, 200, res.body);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const lines = (await readFile(path, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const routing = lines.filter((line) => line.kind === 'routing');
  assert.equal(routing.length, 1, JSON.stringify(lines));
  const line = routing[0]!;
  assert.equal(line.provider, 'plain');
  assert.equal(line.model, 'plain-1');
  assert.equal(line.trainingPolicy, 'no');
  assert.equal(line.outcome, 'ok');
  assert.match(line.at, /^\d{4}-\d{2}-\d{2}T/);
  const raw = await readFile(path, 'utf8');
  assert.equal(raw.includes(marker), false, 'the request text never reaches the journal');
  assert.equal(raw.includes('contract signed'), false, 'no request text reaches the journal');
  assert.equal(/owner|user_id|userId|email/i.test(raw), false, raw);
  delete process.env.PLAIN_JOURNAL_KEY;
  delete process.env.MUTE_ROUTING_JOURNAL;
});

test('a day of routing lines closes into its own file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'routing-rotate-'));
  const path = join(dir, 'routing.jsonl');
  process.env.MUTE_ROUTING_JOURNAL = path;
  await writeFile(path, '{"kind":"routing","at":"2026-12-09T23:59:00.000Z"}\n');
  await utimes(path, new Date('2026-12-09T23:59:00Z'), new Date('2026-12-09T23:59:00Z'));
  const { recordRouting } = await import('../src/server/request-journal.ts');
  await recordRouting(
    { difficulty: 'light', provider: 'plain', model: 'plain-1', outcome: 'ok', durationMs: 1 },
    path,
    () => new Date('2026-12-10T00:01:00Z'),
  );
  const files = await readdir(dir);
  assert.deepEqual(files.sort(), ['routing.jsonl', 'routing.jsonl.2026-12-09']);
  delete process.env.MUTE_ROUTING_JOURNAL;
});

test('a key that shows up in a provider error never reaches the journal', async () => {
  const { recordRouting, redactSecrets } = await import('../src/server/request-journal.ts');
  const dir = await mkdtemp(join(tmpdir(), 'routing-redact-'));
  const path = join(dir, 'routing.jsonl');
  const key = 'cf_live_9f4c1d7a2b3e5f60718293a4b5c6d7e8';
  assert.equal(redactSecrets(`Bearer ${key}`).includes(key), false);
  await recordRouting(
    {
      difficulty: 'light',
      provider: 'plain',
      model: 'plain-1',
      trainingPolicy: 'no',
      reason: `401 from upstream, sent authorization: Bearer ${key}`,
      outcome: 'unavailable',
      durationMs: 5,
    },
    path,
  );
  const raw = await readFile(path, 'utf8');
  assert.equal(raw.includes(key), false, raw);
  assert.equal(raw.includes('[redacted]'), true, raw);
});
