// Two roads reach a provider: our own gateway, and the runtime calling the provider with its
// Key. The setting that keeps a reasoning model from spending the answer on thinking lives on
// One road only today (src/server/free-tier/providers.ts), so the other sends nothing, and
// The same model answers empty on one road and answers on the other.
//
// This test states the rule both roads must obey: for the same model, the request that leaves
// Carries the same effort and the same token cap, whichever road it took.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';
import { createPiModelRuntime } from '../src/providers/pi/models.ts';
import type { ModelAccess } from '../src/ports/models.ts';

const groq = freeTierChain.find((provider) => provider.name === 'groq-20b')!;
const cap = 512;

const answer = () =>
  new Response(
    JSON.stringify({ created: 1_765_000_000, choices: [{ message: { content: 'ok' } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

/** The body the gateway sends to the provider. */
async function throughGateway() {
  let sent = '';
  const fetchFn = (async (_url: string, init: RequestInit) => {
    sent = String(init.body);
    return answer();
  }) as unknown as typeof fetch;
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain: [groq],
    fetchFn,
    probe: false,
  });
  await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', max_tokens: cap, messages: [{ role: 'user', content: 'hi' }] },
  });
  await app.close();
  handle.close();
  return JSON.parse(sent) as Record<string, unknown>;
}

/** The body the runtime sends when it holds the key itself. */
async function throughTheRuntime() {
  const access: ModelAccess = {
    provider: 'compatible',
    method: 'api_key',
    effort: 'off',
    read: async () => ({ type: 'endpoint', url: groq.baseUrl, key: 'fixture-key' }),
    definition: {
      choice: {
        id: groq.model,
        name: groq.model,
        efforts: ['off'],
        images: false,
        contextWindow: 131072,
      },
      spec: {
        id: groq.model,
        name: groq.model,
        provider: 'compatible',
        api: 'openai-completions',
        baseUrl: groq.baseUrl,
        reasoning: true,
        input: ['text'],
        contextWindow: 131072,
        maxTokens: 1024,
        cost: { input: 0, output: 0 },
        compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens' },
      },
    },
  };
  const { runtime, model } = await createPiModelRuntime(access);
  let sent = '';
  await runtime.completeSimple(
    model,
    { messages: [{ role: 'user', content: 'hi', timestamp: 1 }] },
    {
      maxTokens: cap,
      maxRetries: 0,
      fetch: async (_input, init) => {
        sent = String(init?.body);
        return new Response(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
          { headers: { 'content-type': 'text/event-stream' } },
        );
      },
    },
  );
  return JSON.parse(sent) as Record<string, unknown>;
}

test('both roads send the same reasoning effort and the same token cap', async () => {
  process.env.GROQ_API_KEY = 'test-key';
  const viaGateway = await throughGateway();
  const direct = await throughTheRuntime();
  delete process.env.GROQ_API_KEY;
  const tokenCap = (body: Record<string, unknown>) => body.max_tokens ?? body.max_completion_tokens;
  assert.equal(
    direct.reasoning_effort,
    viaGateway.reasoning_effort,
    'the road that holds the key must send the effort the gateway sends',
  );
  assert.equal(direct.reasoning_effort, 'low');
  assert.equal(tokenCap(direct), tokenCap(viaGateway), 'both roads cap the reply the same way');
  assert.equal(tokenCap(direct), cap);
});
