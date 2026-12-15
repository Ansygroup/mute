// A reasoning model left to its own effort spends the answer's budget on thinking.
// Measured 2026-12-15 on openai/gpt-oss-20b with the real key: six calls, completion_tokens 80 of
// 80 and then 512 of 512, content empty every time. The same question with reasoning_effort low
// Came back in 64 tokens, content present, twice.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const groq = freeTierChain.find((provider) => provider.name === 'groq-20b')!;
const plain: FreeProvider = {
  name: 'plain',
  baseUrl: 'http://plain',
  model: 'plain-1',
  trainingPolicy: 'no',
};

const answer = () =>
  new Response(
    JSON.stringify({ created: 1_765_000_000, choices: [{ message: { content: 'ok' } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

async function sentBody(provider: FreeProvider) {
  let sent = '';
  const fetchFn = (async (_url: string, init: RequestInit) => {
    sent = String(init.body);
    return answer();
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain: [provider],
    fetchFn,
    probe: false,
  });
  await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', messages: [{ role: 'user', content: 'hi' }] },
  });
  await app.close();
  handle.close();
  return JSON.parse(sent) as Record<string, unknown>;
}

test('a thinking model is asked for low effort, so the answer is not spent on reasoning', async () => {
  process.env.GROQ_API_KEY = 'test-key';
  const body = await sentBody(groq);
  assert.equal(body.reasoning_effort, 'low');
  assert.equal(body.model, 'openai/gpt-oss-20b', 'the provider model still wins over the caller');
  delete process.env.GROQ_API_KEY;
});

test('a provider that does not reason is not sent the field', async () => {
  const body = await sentBody(plain);
  assert.equal('reasoning_effort' in body, false);
});
