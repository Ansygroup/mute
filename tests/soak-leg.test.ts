import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerFloor,
  legVerdict,
  plannedExchanges,
  quotaRefusals,
  refusalsIn,
  threadIdFrom,
  turnOutcome,
} from '../scripts/soak.mjs';

// The leg that ran on 2026-12-12 answered nothing for five hours and forty-five minutes: it read the
// Thread id from `state.thread.id`, `/api/state` returns it as `threadId`, and every exchange asked
// For `?threadId=undefined`, which the server refused. Sixty-nine rows, all failed, and the job was
// Green because the script exited 0 anyway.
//
// A leg now fails for one of two reasons, and the message has to say which: fewer exchanges than it
// Planned means the measurement is invalid (the tool broke); the exchanges made and most of them
// Unanswered means the measurement is valid and the product broke. Both exit 1.

test('the thread id is read where the state actually puts it', () => {
  assert.equal(threadIdFrom({ threadId: 'thread-1', messages: [] }), 'thread-1');
  assert.equal(threadIdFrom({ thread: { id: 'nested' } }), undefined, 'the nested shape is gone');
  assert.equal(threadIdFrom(undefined), undefined);
  assert.equal(threadIdFrom({}), undefined);
});

test('a leg plans one exchange for every interval it was given', () => {
  assert.equal(plannedExchanges(345, 300_000), 69);
  assert.equal(plannedExchanges(1, 300_000), 1, 'never less than one');
});

test('too few exchanges is an invalid measurement, not a product failure', () => {
  assert.deepEqual(legVerdict(69, 0, 0), { code: 1, reason: 'invalid' });
  assert.deepEqual(legVerdict(69, 1, 1), { code: 1, reason: 'invalid' });
  assert.deepEqual(legVerdict(69, 68, 68), { code: 1, reason: 'invalid' });
});

test('every exchange made and most of them unanswered is a product failure', () => {
  assert.deepEqual(legVerdict(69, 69, 0), { code: 1, reason: 'product' });
  assert.deepEqual(
    legVerdict(69, 69, 62),
    { code: 1, reason: 'product' },
    '89.9% is under the floor',
  );
  assert.equal(answerFloor, 0.9);
});

test('a leg that made its exchanges and answered them is green', () => {
  assert.deepEqual(legVerdict(69, 69, 69), { code: 0, reason: 'ok' });
  assert.deepEqual(legVerdict(69, 69, 63), { code: 0, reason: 'ok' }, '91% clears the floor');
});

test('the run path uses the verdict, not an unwired helper', () => {
  const source = readFileSync(new URL('../scripts/soak.mjs', import.meta.url), 'utf8');
  // The quota handed to the verdict is the log count plus the replies that reported a refusal, so
  // The argument is an expression rather than the bare name; the call itself must still be there.
  assert.match(
    source,
    /legVerdict\(planned, sent, ok, [^)]*quota[^)]*\)/,
    'main() must call legVerdict with the quota it counted',
  );
  assert.ok(!source.includes('legExitCode'), 'no leftover call to a helper that is not defined');
  assert.ok(
    source.includes("capabilitiesState = 'not gated'") &&
      source.includes('capabilities: capabilitiesState'),
    'the summary row must say on its face that the capability checks are not gated',
  );
});

test('a leg the provider refused for quota is blocked, not a product failure', () => {
  assert.deepEqual(legVerdict(69, 0, 0, 69), { code: 1, reason: 'quota' });
  assert.deepEqual(
    legVerdict(69, 69, 40, 29),
    { code: 1, reason: 'quota' },
    '29 refusals, 29 lost',
  );
});

test('quota that cannot explain the loss leaves the verdict to the product', () => {
  assert.deepEqual(legVerdict(69, 69, 40, 2), { code: 1, reason: 'product' });
  assert.deepEqual(legVerdict(69, 30, 30, 1), { code: 1, reason: 'invalid' });
  assert.deepEqual(
    legVerdict(69, 69, 69, 1),
    { code: 0, reason: 'ok' },
    'one refusal, nothing lost',
  );
});

test('quota refusals are counted off the server log, with the time each one ended', () => {
  const log = [
    '[call] text.pollinations.ai turn=t1 model=openai-fast stream=no prompt_chars=9000 out_chars=0 at=2026-12-13T10:00:00.000Z status=429 msgs=[system:8000]',
    '[call] text.pollinations.ai turn=t2 model=openai-fast stream=no prompt_chars=9000 out_chars=0 at=2026-12-13T10:05:00.000Z status=ok msgs=[system:8000]',
    '[call] text.pollinations.ai turn=t3 model=openai-fast stream=no prompt_chars=9000 out_chars=0 at=2026-12-13T10:10:00.000Z status=429 msgs=[system:8000]',
  ].join('\n');
  const refusals = quotaRefusals(log);
  assert.equal(refusals.length, 2);
  assert.equal(quotaRefusals('nothing here').length, 0);
  const at = (iso: string) => Date.parse(iso);
  assert.equal(
    refusalsIn(refusals, at('2026-12-13T09:59:00.000Z'), at('2026-12-13T10:01:00.000Z')),
    1,
    'only the refusal inside the window counts',
  );
  assert.equal(
    refusalsIn(refusals, at('2026-12-13T10:02:00.000Z'), at('2026-12-13T10:06:00.000Z')),
    0,
    'a refusal outside the turn does not explain it',
  );
});

test('the script runs end to end: picks the free tier, plans, and reports a verdict', async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === '/api/account') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
      return;
    }
    if (request.url === '/api/state') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ threadId: 'thread-1' }));
      return;
    }
    response.writeHead(503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'no model' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const out = join(tmpdir(), `soak-run-${process.pid}-${port}.jsonl`);
  const child = spawn(
    process.execPath,
    [
      'scripts/soak.mjs',
      '--base',
      `http://127.0.0.1:${port}`,
      '--token',
      'x',
      '--minutes',
      '0',
      '--every',
      '1',
      '--out',
      out,
    ],
    { cwd: new URL('..', import.meta.url).pathname },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += String(chunk)));
  child.stderr.on('data', (chunk) => (stderr += String(chunk)));
  const status = await new Promise<number | null>((resolve) => child.on('close', resolve));
  server.close();
  assert.ok(!/ReferenceError/.test(stderr), stderr.slice(0, 300));
  assert.ok(
    requests.some((one) => one === 'PATCH /api/account'),
    `the leg must choose the free tier first, saw ${requests.join(', ')}`,
  );
  const summary = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}');
  assert.equal(summary.capabilities, 'not gated');
  assert.equal(summary.verdict, 'invalid');
  assert.equal(status, 1);
});

test('a leg that cannot pick the free tier stops before it spends five hours', () => {
  const out = join(tmpdir(), `soak-run-${process.pid}-refused.jsonl`);
  const run = spawnSync(
    process.execPath,
    [
      'scripts/soak.mjs',
      '--base',
      'http://127.0.0.1:1',
      '--token',
      'x',
      '--minutes',
      '0',
      '--every',
      '1',
      '--out',
      out,
    ],
    { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' },
  );
  assert.ok(!/ReferenceError/.test(run.stderr), run.stderr.slice(0, 300));
  assert.match(run.stderr, /the free tier could not be chosen/);
  assert.equal(run.status, 1);
});

test('a provider that ran out of budget is a quota refusal, not an answered turn', () => {
  const log = [
    '[call] text.pollinations.ai turn=a idx=1 model=openai-fast stream=yes prompt_chars=9045 first_delta=none total=391ms out_tokens=none out_chars=0 at=2026-12-13T20:03:43.622Z status=402 msgs=[user:8337]',
    '[call] text.pollinations.ai turn=b idx=1 model=openai-fast stream=yes prompt_chars=2994 first_delta=none total=547ms out_tokens=none out_chars=0 at=2026-12-13T21:10:00.000Z status=429 msgs=[user:40]',
  ].join('\n');
  const refusals = quotaRefusals(log);
  assert.equal(refusals.length, 2, 'both the 402 and the 429 refuse a call');
  assert.equal(
    refusalsIn(
      refusals,
      Date.parse('2026-12-13T20:03:00.000Z'),
      Date.parse('2026-12-13T20:04:00.000Z'),
    ),
    1,
  );
});

test('a repeated notice is not an answer, and a refusal inside the turn is quota', () => {
  const notice = 'x'.repeat(461);
  assert.equal(turnOutcome('60.', undefined, 0), 'ok');
  assert.equal(turnOutcome(notice, '60.', 1), 'quota', 'a refused call inside the turn');
  assert.equal(turnOutcome(notice, notice, 0), 'repeat', 'the same reply twice is not an answer');
  assert.equal(turnOutcome('62.', '60.', 0), 'ok', 'a new short answer is an answer');
});
