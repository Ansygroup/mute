import assert from 'node:assert/strict';
import test from 'node:test';
import { instrumentFetch } from '../src/server/request-log.ts';

const url = 'https://text.pollinations.ai/openai/chat/completions';
const body = JSON.stringify({
  model: 'openai-fast',
  stream: true,
  messages: [{ role: 'user', content: 'hello' }],
});

const eventStream = (chunks: string[], silenceMs = 0): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        if (silenceMs) await new Promise((resolve) => setTimeout(resolve, silenceMs));
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/plain' } },
  );

test('a stream that answers at once reaches the caller unchanged', async () => {
  const lines: string[] = [];
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return eventStream(['data: {"choices":[{"delta":{"content":"hi"}}]}\n\n']);
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => lines.push(line),
    async () => {},
    100,
  );
  try {
    const response = await globalThis.fetch(url, { method: 'POST', body });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.match(text, /"content":"hi"/);
    assert.equal(calls, 1);
    assert.equal(lines.filter((line) => line.startsWith('[first-token]')).length, 0);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('a stream that stays silent is dropped and repeated, then runs unguarded', async () => {
  const lines: string[] = [];
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return eventStream(['data: {"choices":[{"delta":{"content":"late"}}]}\n\n'], 300);
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => lines.push(line),
    async () => {},
    60,
  );
  try {
    const response = await globalThis.fetch(url, { method: 'POST', body });
    assert.equal(calls, 3, 'two guarded calls and one unguarded');
    assert.equal(
      response.status,
      200,
      'a slow provider still answers rather than failing the turn',
    );
    assert.match(await response.text(), /late/);
    const silent = lines.filter((line) => line.startsWith('[first-token]'));
    assert.equal(silent.length, 3);
    assert.match(silent[0]!, /silent=60ms attempt=1 of 2/);
    assert.match(silent[1]!, /attempt=2 of 2/);
    assert.match(silent[2]!, /one more call without the guard/);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('a silent first attempt that answers on the retry is used', async () => {
  const lines: string[] = [];
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return calls === 1
      ? eventStream(['data: {"choices":[]}\n\n'], 300)
      : eventStream(['data: {"choices":[{"delta":{"content":"second"}}]}\n\n']);
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => lines.push(line),
    async () => {},
    60,
  );
  try {
    const response = await globalThis.fetch(url, { method: 'POST', body });
    assert.equal(calls, 2);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /second/);
    assert.equal(lines.filter((line) => line.startsWith('[first-token]')).length, 1);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('a host that is not serialized keeps its old path', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return eventStream(['data: {"choices":[]}\n\n'], 300);
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    () => {},
    async () => {},
    60,
  );
  try {
    const response = await globalThis.fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      body,
    });
    assert.equal(calls, 1);
    assert.equal(response.status, 200);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('a silent stream under text/plain is caught, because the request asked for a stream', async () => {
  const lines: string[] = [];
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return eventStream(['data: {"choices":[{"delta":{"content":"plain"}}]}\n\n'], 300);
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => lines.push(line),
    async () => {},
    60,
  );
  try {
    const response = await globalThis.fetch(url, { method: 'POST', body });
    assert.equal(calls, 3, 'the plain-text stream is guarded and repeated like any other');
    assert.equal(response.status, 200);
    assert.match(await response.text(), /plain/);
    assert.equal(lines.filter((line) => line.startsWith('[first-token]')).length, 3);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('a request that did not ask for a stream is left alone', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ choices: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    () => {},
    async () => {},
    60,
  );
  try {
    const response = await globalThis.fetch(url, {
      method: 'POST',
      body: JSON.stringify({ model: 'openai-fast', stream: false, messages: [] }),
    });
    assert.equal(calls, 1);
    assert.equal(response.status, 200);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('a role-only opening chunk does not count as the first token', async () => {
  const lines: string[] = [];
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder();
        // The real shape: a chunk at once that carries only the role, then silence, then text.
        controller.enqueue(
          encoder.encode('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n'),
        );
        await new Promise((resolve) => setTimeout(resolve, 300));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    });
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(
    false,
    (line) => lines.push(line),
    async () => {},
    60,
  );
  try {
    const response = await globalThis.fetch(url, { method: 'POST', body });
    assert.equal(calls, 3, 'the role-only opening chunk is not an answer');
    assert.equal(response.status, 200);
    assert.match(await response.text(), /"content":"hi"/);
    assert.equal(lines.filter((line) => line.startsWith('[first-token]')).length, 3);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});
