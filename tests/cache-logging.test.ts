import assert from 'node:assert/strict';
import test from 'node:test';

import { stableRequestCache } from '../src/providers/pi/index.ts';
import { callLine, watchCall } from '../src/server/request-log.ts';

const facts = { model: 'm', stream: true, promptChars: 100, byRole: 'user:1' };

/** Runs the cache hook over one payload and collects whatever it logs. */
function runCache(payload: unknown, cached = { owner: 'OWNER', stable: ['STABLE'] }) {
  const logged: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => void logged.push(args.join(' '));
  try {
    let hook: ((input: { payload: unknown }) => unknown) | undefined;
    const pi = {
      on: (name: string, handler: typeof hook) => {
        if (name === 'before_provider_request') hook = handler;
      },
    };
    stableRequestCache(cached, 'long', false, { turnId: 'turn-1', threadId: 'thread-1' })(
      pi as never,
    );
    assert.ok(hook, 'the hook was never registered');
    return { result: hook({ payload }) as any, logged };
  } finally {
    console.log = original;
  }
}

/** Feeds one streamed provider body through the request log and returns the call line. */
async function callLineFor(body: string): Promise<string> {
  const lines: string[] = [];
  const response = new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
  await watchCall(
    response as never,
    facts as never,
    'host',
    Date.now(),
    1,
    (line: string) => void lines.push(line),
  );
  const line = lines.find((entry) => entry.startsWith('[call]'));
  assert.ok(line, 'the call was never logged');
  return line;
}

test('a request that already carries two system breakpoints is left alone, and says so', () => {
  const { result, logged } = runCache({
    system: [
      { type: 'text', text: 'a', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'b', cache_control: { type: 'ephemeral' } },
    ],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'OWNER' }] }],
  });
  assert.equal(result, undefined, 'the hook changed a request it decided not to touch');
  const skipped = logged.filter((line) => line.startsWith('[cache] skipped'));
  assert.equal(skipped.length, 1, 'the skip was not logged exactly once');
  const line = skipped[0]!;
  assert.match(line, /reason=system-breakpoints/);
  assert.match(line, /system_marked=2/);
  // The identity is the whole value of the line: without it the skip cannot be joined to the
  // [call] line that says what the request cost, and an unattributable line is not a diagnostic.
  assert.match(line, /turn=turn-1/);
  assert.match(line, /thread=thread-1/);
});

test('a request with no breakpoints still gets its stable blocks, and no skip line', () => {
  const { result, logged } = runCache({
    system: [{ type: 'text', text: 'sys' }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'STABLE and more' }] },
      { role: 'user', content: [{ type: 'text', text: 'OWNER' }] },
    ],
  });
  assert.ok(result, 'the hook skipped a request it should have marked');
  assert.equal(
    logged.filter((entry) => entry.startsWith('[cache]')).length,
    0,
    'a normal request was reported as a skip',
  );
  const marked = JSON.stringify(result.messages);
  assert.match(marked, /"ttl":"1h"/, 'the durable block lost its retention');
});

test('the call line carries the cache numbers in each provider shape', async () => {
  const anthropic = await callLineFor(
    [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":1200,"cache_read_input_tokens":900,"cache_creation_input_tokens":300}}}',
      'data: {"type":"content_block_delta","delta":{"text":"hi"}}',
      '',
    ].join('\n'),
  );
  assert.match(anthropic, /in_tokens=1200/);
  assert.match(anthropic, /cache_read=900/);
  assert.match(anthropic, /cache_write=300/);

  const openai = await callLineFor(
    [
      'data: {"choices":[{"delta":{"content":"hello"}}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":800,"completion_tokens":12,"prompt_tokens_details":{"cached_tokens":640}}}',
      'data: [DONE]',
      '',
    ].join('\n'),
  );
  assert.match(openai, /in_tokens=800/);
  assert.match(openai, /cache_read=640/);

  const google = await callLineFor(
    'data: {"candidates":[{"content":{"parts":[{"text":"hey"}]}}],"usageMetadata":{"promptTokenCount":700,"candidatesTokenCount":9,"cachedContentTokenCount":512}}\n',
  );
  assert.match(google, /in_tokens=700/);
  assert.match(google, /cache_read=512/);
});

test('a host that said nothing prints none, not zero', () => {
  // The distinction is the point: a host that does not report caching must not look like a host
  // that reported a miss, or a silent provider reads as a cache that never works.
  const line = callLine('host', facts as never, { total: 10, outChars: 5, outTokens: 2 });
  assert.match(line, /in_tokens=none/);
  assert.match(line, /cache_read=none/);
  assert.match(line, /cache_write=none/);
  assert.doesNotMatch(line, /cache_read=0/);
});
