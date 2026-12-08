import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEASURED_REQUEST_CHARACTERS,
  fitRequestBody,
  requestCharacterCeiling,
} from '../src/shared/request-budget.ts';

const message = (role: string, characters: number) => ({
  role,
  content: 'x'.repeat(characters),
});

const body = (messages: unknown[], tools?: unknown[]) =>
  JSON.stringify({ model: 'openai-fast', messages, ...(tools ? { tools } : {}) });

test('a host with a measured ceiling is recognised, and only that host', () => {
  assert.equal(requestCharacterCeiling('https://text.pollinations.ai/openai'), 16_000);
  assert.equal(requestCharacterCeiling('https://gen.pollinations.ai/v1/chat/completions'), 16_000);
  assert.equal(requestCharacterCeiling('https://api.groq.com/openai/v1/chat/completions'), undefined);
  assert.equal(requestCharacterCeiling('https://notpollinations.ai.example/v1'), undefined);
  assert.equal(requestCharacterCeiling('not a url'), undefined);
});

test('a body already under the ceiling is left alone', () => {
  assert.equal(fitRequestBody(body([message('user', 100)]), MEASURED_REQUEST_CHARACTERS), undefined);
});

test('the measured failing turn is trimmed under the ceiling', () => {
  const messages = [
    message('system', 8_001),
    message('user', 2_000),
    message('assistant', 2_000),
    message('user', 2_000),
    message('assistant', 2_000),
    message('user', 2_000),
    { role: 'user', content: 'y'.repeat(2_000) },
  ];
  const oversized = body(messages, [{ type: 'function', function: { name: 'read' } }]);
  assert.ok(oversized.length > MEASURED_REQUEST_CHARACTERS, `sized ${oversized.length}`);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted, 'expected a trim');
  assert.ok(fitted.after <= fitted.cap, `after ${fitted.after}`);
  assert.ok(fitted.dropped > 0);
  assert.equal(fitted.before, oversized.length);
  const kept = JSON.parse(fitted.body).messages as Array<{ role: string; content: string }>;
  assert.equal(kept[0].role, 'system', 'the system message stays');
  assert.equal(kept[kept.length - 1].content, 'y'.repeat(2_000), 'the newest message stays');
  assert.deepEqual(JSON.parse(fitted.body).tools, [{ type: 'function', function: { name: 'read' } }]);
});

test('a body with nothing it may drop is not reported as trimmed', () => {
  const oversized = body([message('system', 20_000), message('user', 20_000)]);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.equal(fitted, undefined);
});

test('a body that cannot fit even after every drop says so instead of hiding it', () => {
  const oversized = body([message('system', 30_000), message('user', 100), message('user', 100)]);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted);
  assert.equal(fitted.overCap, true);
  assert.equal(fitted.dropped, 1);
});

test('a body that is not a chat request is left alone', () => {
  const audio = JSON.stringify({ input: 'x'.repeat(20_000) });
  assert.equal(fitRequestBody(audio, MEASURED_REQUEST_CHARACTERS), undefined);
  assert.equal(fitRequestBody('not json at all and quite long', 1), undefined);
});

test('the wrapper sends the trimmed body and records the trim', async () => {
  const { enforceRequestBudget } = await import('../src/shared/request-budget.ts');
  const sent: string[] = [];
  const stub = (async (_input: unknown, init?: { body?: string }) => {
    sent.push(String(init?.body));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  globalThis.fetch = stub;
  const logged: string[] = [];
  const restore = enforceRequestBudget((line) => logged.push(line));
  const oversized = body(
    [
      message('system', 8_001),
      message('user', 2_000),
      message('user', 2_000),
      message('user', 2_000),
      message('user', 2_000),
    ],
  );
  await globalThis.fetch('https://text.pollinations.ai/openai', { method: 'POST', body: oversized });
  restore();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].length < oversized.length);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /^\[budget\] trimmed \d+ message\(s\) \d+ -> \d+ characters of 16000/);
  assert.equal(globalThis.fetch, stub);
});

test('a body still over the cap after every drop is refused, never sent', async () => {
  const { enforceRequestBudget, REQUEST_OVER_BUDGET } = await import('../src/shared/request-budget.ts');
  const sent: string[] = [];
  globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
    sent.push(String(init?.body));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const logged: string[] = [];
  const restore = enforceRequestBudget((line) => logged.push(line));
  const hopeless = body([message('system', 18_000), message('user', 100), message('user', 100)]);
  await assert.rejects(
    () =>
      globalThis.fetch('https://text.pollinations.ai/openai', { method: 'POST', body: hopeless }),
    (error: Error) => error.message === REQUEST_OVER_BUDGET,
  );
  restore();
  assert.deepEqual(sent, [], 'nothing was sent');
  assert.equal(logged.length, 1);
  assert.match(logged[0], /still over the cap, not sent/);
  assert.doesNotMatch(REQUEST_OVER_BUDGET, /pollinations|openai|413|api key/i);
});

test('the wrapper leaves a request to a host with no measured ceiling untouched', async () => {
  const { enforceRequestBudget } = await import('../src/shared/request-budget.ts');
  const sent: string[] = [];
  globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
    sent.push(String(init?.body));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const logged: string[] = [];
  const restore = enforceRequestBudget((line) => logged.push(line));
  const oversized = body([message('system', 20_000), message('user', 20_000)]);
  await globalThis.fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    body: oversized,
  });
  restore();
  assert.deepEqual(sent, [oversized]);
  assert.deepEqual(logged, []);
});
