// A road that answers one JSON body instead of an SSE stream must be read as a body.
//
// Measured 2026-12-31 on the keyless road: text.pollinations.ai returned 200 with 249 characters
// of assistant content in 5.4 s, and the gateway logged "stream with no content: reasoning only,
// failing over". The cause is not the provider: `outboundBody` drops `stream` for a keyless
// pollinations call, so the upstream answers one JSON object, and reading that object as SSE finds
// no `data:` lines and calls a real answer empty. The decision has to follow what was sent, not
// what the caller asked for.
//
// Both cases have to stay distinguishable: a body with content is an answer, a body whose only
// text is reasoning is still an empty call.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { STATUS_PATH, registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { createRouterState, type FreeProvider } from '../src/server/free-tier/router.ts';

const KEYLESS: FreeProvider = {
  name: 'pollinations',
  baseUrl: 'http://keyless',
  model: 'openai',
  trainingPolicy: 'no',
};
const BACKUP: FreeProvider = {
  name: 'b-keyed',
  baseUrl: 'http://b',
  model: 'b-1',
  keyEnv: 'B_KEY',
  trainingPolicy: 'no',
};

const jsonBody = (message: Record<string, unknown>) =>
  new Response(JSON.stringify({ choices: [{ index: 0, message, finish_reason: 'stop' }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

function gateway(chain: FreeProvider[], fetchFn: typeof fetch) {
  const app = Fastify();
  const handle = registerFreeTierGateway(app, {
    ownerContent: false,
    chain,
    fetchFn,
    probe: false,
  });
  return { app, handle };
}

const ask = (app: ReturnType<typeof Fastify>) =>
  app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'mute', stream: true, messages: [{ role: 'user', content: 'hi' }] },
  });

test('a JSON body with content is an answer, not an empty stream', async () => {
  const asked: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    asked.push(String(url));
    const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal('stream' in sent, false, 'the keyless road is sent no stream field');
    return jsonBody({
      role: 'assistant',
      content: 'I am Mute, and I finish what you hand me. '.repeat(6).slice(0, 249),
    });
  }) as unknown as typeof fetch;

  const { app } = gateway([KEYLESS, BACKUP], fetchFn);
  const response = await ask(app);
  assert.equal(response.statusCode, 200);
  assert.ok(
    response.body.includes('I am Mute'),
    'the 249 characters the keyless road returned reach the caller',
  );
  assert.equal(asked.length, 1, 'a road that answered is not failed over');

  const status = await app.inject({ method: 'GET', url: STATUS_PATH });
  const body = status.json() as {
    providers: Array<{ name: string; keys: Array<{ lastReason?: string }> }>;
  };
  const keyless = body.providers.find((provider) => provider.name === 'pollinations');
  assert.notEqual(keyless?.keys[0]?.lastReason, 'empty', 'it is not recorded as an empty call');
  await app.close();
});

test('a JSON body whose only text is reasoning is still an empty call', async () => {
  process.env.B_KEY = 'key-b';
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    asked.push(String(url));
    if (String(url).startsWith('http://keyless')) {
      return jsonBody({ role: 'assistant', content: '', reasoning: 'The user said hi.' });
    }
    // A keyed road is sent `stream` and answers SSE, which is the shape the other tests pin.
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'hello' } }] })}\n\n`,
            ),
          );
          controller.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  }) as unknown as typeof fetch;

  const { app } = gateway([KEYLESS, BACKUP], fetchFn);
  const response = await ask(app);
  assert.equal(response.statusCode, 200);
  assert.ok(response.body.includes('hello'), 'the backup road answered');
  assert.equal(asked.length, 2, 'reasoning alone did not end the request');
  await app.close();
  delete process.env.B_KEY;
});
