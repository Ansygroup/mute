// A stop the person presses has to reach the road they are waiting on.
//
// Measured 2026-12-26: the gateway's upstream fetch carried only its own timeout, so stopping a turn
// ended the turn while the road kept generating for nobody. The fix is in the gateway's own route -
// the close of the request it is answering aborts the attempt - and this case drives it over a real
// socket, because the defect lives in the wire between the client and the handler rather than in a
// function either of them calls.

import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import type { FreeProvider } from '../src/server/free-tier/router.ts';

const A: FreeProvider = {
  name: 'a-keyless',
  baseUrl: 'http://a',
  model: 'a-1',
  trainingPolicy: 'no',
};

test('stopping the request aborts the road it was waiting on', async () => {
  let upstreamAborted = false;
  let opened: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    opened = resolve;
  });
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    const signal = init?.signal;
    assert.ok(signal, 'the upstream fetch carries a signal');
    opened();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // A road that opens a stream and then thinks: the shape a model on this computer has while
        // it is working, which is exactly when a person reaches for the stop control.
        controller.enqueue(new TextEncoder().encode(': thinking\n\n'));
      },
    });
    return await new Promise<Response>((resolve) => {
      signal.addEventListener('abort', () => {
        upstreamAborted = true;
      });
      resolve(
        new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
      );
    });
  }) as unknown as typeof fetch;

  const app = Fastify();
  registerFreeTierGateway(app, { ownerContent: false, chain: [A], fetchFn, probe: false });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  const stop = new AbortController();
  const pending = fetch(`http://127.0.0.1:${port}/v1/free-tier/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'mute',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
    }),
    signal: stop.signal,
  }).catch(() => undefined);

  await started;
  stop.abort();
  await pending;
  for (let waited = 0; waited < 2_000 && !upstreamAborted; waited += 50)
    await new Promise((resolve) => setTimeout(resolve, 50));

  assert.equal(upstreamAborted, true, 'the road was still generating after the person stopped');
  await app.close();
});
