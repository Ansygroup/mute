import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_HARD_LIMIT,
  REQUEST_SIZE_LIMIT,
  describeRequest,
  instrumentFetch,
  rateLimitCounts,
  requestLimitFor,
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
    `[body] https://example.test/v1/chat/completions ${body.length} characters training=no`,
  );
  const parts = lines[1]!.match(/total=(\d+) messages=(\d+) tools=(\d+) count=(\d+) msgs=(\d+)/)!;
  assert.equal(Number(parts[1]), body.length);
  assert.equal(Number(parts[4]), 2);
  assert.equal(Number(parts[5]), 2);
  assert.ok(Number(parts[2]) > 300 && Number(parts[2]) < 400);
  assert.ok(Number(parts[3]) > 200);
  assert.ok(lines[2]!.startsWith('[tools] send_message:'));
  assert.match(lines[3]!, /\[msgs\] #0\/system:3\d\d:/);
});

test('an unparseable body still reports its size instead of throwing', () => {
  assert.deepEqual(describeRequest('https://example.test/v1', 'not json'), [
    '[body] https://example.test/v1 8 characters training=no',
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
  assert.ok(logged[0]!.startsWith('[toolblock] example.test '));
  assert.equal(sent.length, 1);
  restore();
  assert.equal(globalThis.fetch === original, false);
  globalThis.fetch = original;
});

test('the breakdown is not logged when the instrument is off', async () => {
  const logged: string[] = [];
  const restore = instrumentFetch(false, (line) => logged.push(line));
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body }).catch(() => {});
  assert.equal(logged.length, 1, 'only the tool block line is left');
  assert.ok(logged[0]!.startsWith('[toolblock] example.test '));
  restore();
});

test('every provider request logs the tool block it carries', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('ok')) as typeof globalThis.fetch;
  const tools = JSON.stringify((JSON.parse(body) as { tools: unknown[] }).tools).length;
  const logged: string[] = [];
  const restore = instrumentFetch(false, (line) => logged.push(line));
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  assert.deepEqual(logged, [
    `[toolblock] example.test characters=${tools} count=2`,
    `[toolblock] example.test characters=${tools} count=2`,
  ]);
  restore();
  globalThis.fetch = original;
});

test('a request with no tools logs no tool block line', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('ok')) as typeof globalThis.fetch;
  const logged: string[] = [];
  const restore = instrumentFetch(false, (line) => logged.push(line));
  const bare = JSON.stringify({ messages: [{ role: 'user', content: 'Name one colour.' }] });
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body: bare });
  assert.deepEqual(logged, []);
  restore();
  globalThis.fetch = original;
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
  // A refused call now leaves two lines: the tally, and a call line carrying the status, so a 429
  // Reads as a provider refusal instead of an unexplained gap.
  assert.equal(logged.length, 2);
  // The elapsed time is not part of what this test is about, and pinning it made the test fail on a
  // Runner that took one millisecond longer.
  assert.match(
    logged[0]!,
    /^\[call\] groq\.example\.test turn=- idx=- model=\? stream=no prompt_chars=2 first_delta=none total=\d+ms out_tokens=none in_tokens=none cache_read=none cache_write=none out_chars=0 at=\S+ status=413 msgs=\[none\]$/,
  );
  assert.equal(logged[1], '[request] groq.example.test failed 413 at 2 characters');
  assert.deepEqual(requestTallies.get('groq.example.test'), {
    requests: 1,
    overLimit: 0,
    failed: 1,
    rejected: 1,
  });
  restore();
  globalThis.fetch = original;
});

test('our own gateway is not held to a provider character budget', async () => {
  // Measured 2026-12-09: a 46,810-character turn was refused at 16,000 for 127.0.0.1:3000,
  // Which is the gateway's own address. The gateway applies each provider's ceiling itself.
  assert.equal(requestLimitFor('http://127.0.0.1:3000/v1/free-tier/chat/completions'), Infinity);
  assert.equal(requestLimitFor('http://localhost:3000/v1'), Infinity);
  assert.equal(
    requestLimitFor('https://openrouter.ai/api/v1/chat/completions'),
    REQUEST_HARD_LIMIT,
  );

  const original = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    sent.push(String(input));
    return new Response('ok');
  }) as typeof globalThis.fetch;
  const big = JSON.stringify({
    messages: [
      { role: 'system', content: 'x'.repeat(20_000) },
      { role: 'user', content: 'Name one colour.' },
    ],
  });
  const restore = instrumentFetch(false, () => {});
  const toGateway = await globalThis.fetch('http://127.0.0.1:3000/v1/free-tier/chat/completions', {
    method: 'POST',
    body: big,
  });
  assert.equal(toGateway.status, 200);
  assert.equal(sent.length, 1, 'the request reached the gateway');
  restore();
  globalThis.fetch = original;
});

test('a real provider still refuses a body over its budget', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('ok')) as typeof globalThis.fetch;
  const big = JSON.stringify({
    messages: [
      { role: 'system', content: 'x'.repeat(20_000) },
      { role: 'user', content: 'Name one colour.' },
    ],
  });
  const restore = instrumentFetch(false, () => {});
  const refused = await globalThis.fetch('https://example.test/v1/chat/completions', {
    method: 'POST',
    body: big,
  });
  assert.equal(refused.status, 413);
  restore();
  globalThis.fetch = original;
});

test('a provider 429 is counted, and the line says how many that provider has taken', async () => {
  const lines: string[] = [];
  rateLimitCounts.clear();
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('{}', { status: calls < 3 ? 429 : 200 });
  }) as typeof globalThis.fetch;
  const restore = instrumentFetch(false, (line) => lines.push(line));
  try {
    for (let attempt = 0; attempt < 3; attempt += 1)
      await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        body: '{"messages":[]}',
      });
  } finally {
    restore();
    globalThis.fetch = original;
  }
  assert.deepEqual(
    lines.filter((line) => line.startsWith('[provider]')),
    ['[provider] api.groq.com 429 n=1', '[provider] api.groq.com 429 n=2'],
  );
  assert.equal(rateLimitCounts.get('api.groq.com'), 2);
});

test('a successful answer logs the token counts it was billed', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ usage: { prompt_tokens: 8123, completion_tokens: 41 } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof globalThis.fetch;
  const logged: string[] = [];
  const restore = instrumentFetch(true, (line) => logged.push(line));
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  await new Promise((resolve) => setImmediate(resolve));
  restore();
  globalThis.fetch = original;
  assert.ok(logged.some((line) => line === '[usage] example.test prompt=8123 completion=41'));
});

test('a 429 logs the token limit, what is left, and the wait it asks for', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('{}', {
      status: 429,
      headers: {
        'x-ratelimit-limit-tokens': '8000',
        'x-ratelimit-remaining-tokens': '120',
        'retry-after': '7',
      },
    })) as typeof globalThis.fetch;
  const logged: string[] = [];
  const restore = instrumentFetch(true, (line) => logged.push(line));
  await globalThis.fetch('https://example.test/v1', { method: 'POST', body });
  restore();
  globalThis.fetch = original;
  assert.ok(
    logged.includes('[limit] example.test tokens=8000 remaining=120 retry_after=7'),
    logged.join('\n'),
  );
});
