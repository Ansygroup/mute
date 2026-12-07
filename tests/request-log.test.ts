import assert from 'node:assert/strict';
import test from 'node:test';
import { describeRequest, instrumentFetch } from '../src/server/request-log.ts';

const body = JSON.stringify({
  messages: [
    { role: 'system', content: 'x'.repeat(300) },
    { role: 'user', content: 'List the files.' },
  ],
  tools: [
    { type: 'function', function: { name: 'send_message', description: 'y'.repeat(200), parameters: {} } },
    { type: 'function', function: { name: 'task', description: 'z'.repeat(50), parameters: {} } },
  ],
});

test('a request breakdown names the parts that decide whether the budget fits', () => {
  const lines = describeRequest('https://example.test/v1/chat/completions', body);
  assert.equal(lines.length, 4);
  assert.equal(lines[0], `[body] https://example.test/v1/chat/completions ${body.length} characters`);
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
  assert.equal(logged.length, 4);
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
