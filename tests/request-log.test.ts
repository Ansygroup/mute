import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_SIZE_LIMIT,
  describeRequest,
  instrumentFetch,
  requestTallies,
} from '../src/server/request-log.ts';

const body = JSON.stringify({
  messages: [
    { role: 'system', content: 'x'.repeat(300) },
    { role: 'user', content: 'List the files.' },
  ],
  tools: [
    {
      type: 'function',
      function: { name: 'send_message', description: 'y'.repeat(200), parameters: {} },
    },
    { type: 'function', function: { name: 'task', description: 'z'.repeat(50), parameters: {} } },
  ],
});

test('a request breakdown names the parts that decide whether the budget fits', () => {
  const lines = describeRequest('https://example.test/v1/chat/completions', body);
  assert.equal(lines.length, 4);
  assert.equal(
    lines[0],
    `[body] https://example.test/v1/chat/completions ${body.length} characters`,
  );
  const parts = lines[1]!.match(/total=(\d+) messages=(\d+) tools=(\d+) count=(\d+)/)!;
  assert.equal(Number(parts[1]), body.length);
  assert.equal(Number(parts[4]), 2);
  assert.ok(Number(parts[2]) > 300 && Number(parts[2]) < 400);
  assert.ok(Number(parts[3]) > 200);
  assert.ok(lines[2]!.startsWith('[tools] send_message:'));
  assert.match(lines[3]!, /\[msgs\] #0\/system:3\d\d:/);
});

test('an unparseable body still reports its size instead of throwing', () => {
  assert.deepEqual(describeRequest('https://example.test/v1', 'not json'), [
    '[body] https://example.test/v1 8 characters',
  ]);
});

test('the instrument logs before sending and restores fetch when stopped', async () => {
  const sent: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    sent.push(String(input));
    return new Response('ok');
  }) as typeof globalThis.fetch;
  const logged: string[] = [];
  const restore = instrumentFetch(true, (line) => logged.push(line));
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  assert.equal(logged.length, 5);
  assert.equal(sent.length, 1);
  restore();
  assert.equal(globalThis.fetch === original, false);
  globalThis.fetch = original;
});

test('nothing is logged when the instrument is off', async () => {
  const logged: string[] = [];
  const restore = instrumentFetch(false, (line) => logged.push(line));
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body }).catch(() => {});
  assert.deepEqual(logged, []);
  restore();
});

test('an oversized body is logged once per size and counted every time', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('ok')) as typeof globalThis.fetch;
  const big = JSON.stringify({
    messages: [{ role: 'user', content: 'x'.repeat(REQUEST_SIZE_LIMIT + 40) }],
  });
  const logged: string[] = [];
  requestTallies.clear();
  const restore = instrumentFetch(false, (line) => logged.push(line));
  await globalThis.fetch('https://big.example.test/v1', { method: 'POST', body: big });
  const first = logged.length;
  await globalThis.fetch('https://big.example.test/v1', { method: 'POST', body: big });
  assert.equal(logged.length, first, 'the same size is logged once');
  assert.equal(first, 4);
  assert.equal(requestTallies.get('big.example.test')?.overLimit, 2);
  assert.equal(requestTallies.get('big.example.test')?.requests, 2);
  restore();
  globalThis.fetch = original;
});

test('a failed request is counted and logged with its status', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('too large', { status: 413 })) as typeof globalThis.fetch;
  const logged: string[] = [];
  requestTallies.clear();
  const restore = instrumentFetch(false, (line) => logged.push(line));
  await globalThis.fetch('https://groq.example.test/v1/chat/completions', {
    method: 'POST',
    body: '{}',
  });
  assert.deepEqual(logged, ['[request] groq.example.test failed 413 at 2 characters']);
  assert.deepEqual(requestTallies.get('groq.example.test'), {
    requests: 1,
    overLimit: 0,
    failed: 1,
    rejected: 1,
  });
  restore();
  globalThis.fetch = original;
});

test('overlapping requests report how many are open and the highest so far', async () => {
  const original = globalThis.fetch;
  const release: Array<() => void> = [];
  let hold = true;
  globalThis.fetch = (async () => {
    if (hold) await new Promise<void>((resolve) => release.push(resolve));
    return new Response('ok');
  }) as typeof globalThis.fetch;
  const logged: string[] = [];
  const restore = instrumentFetch(true, (line) => logged.push(line));
  const first = globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  const second = globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const open = logged.filter((line) => line.includes(' open=') && !line.includes(' closed '));
  assert.deepEqual(open, [
    '[inflight] example.test open=1 peak=1',
    '[inflight] example.test open=2 peak=2',
  ]);
  for (const resolve of release) resolve();
  await Promise.all([(await first).text(), (await second).text()]);
  hold = false;
  await (await globalThis.fetch('https://example.test/v1', { method: 'POST', body })).text();
  const last = logged
    .filter((line) => line.includes(' open=') && !line.includes(' closed '))
    .at(-1);
  assert.equal(last, '[inflight] example.test open=1 peak=2');
  const closed = logged.filter((line) => line.includes(' closed open='));
  assert.deepEqual(closed, [
    '[inflight] example.test closed open=1 peak=2',
    '[inflight] example.test closed open=0 peak=2',
    '[inflight] example.test closed open=0 peak=2',
  ]);
  restore();
  globalThis.fetch = original;
});
