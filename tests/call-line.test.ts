import assert from 'node:assert/strict';
import test from 'node:test';
import { callFacts, callLine, watchCall } from '../src/server/request-log.ts';
import { enterTurn, nextCallIndex } from '../src/shared/turn-scope.ts';

const body = (messages: Array<{ role: string; content: string }>, model = 'openai-fast') =>
  JSON.stringify({ model, messages, tools: [{ function: { name: 'send_message' } }] });

test('the facts name the model and split the messages by role', () => {
  const facts = callFacts(
    body([
      { role: 'system', content: 'a'.repeat(100) },
      { role: 'user', content: 'b'.repeat(10) },
      { role: 'user', content: 'c'.repeat(10) },
    ]),
  );
  assert.equal(facts.model, 'openai-fast');
  assert.match(facts.byRole, /^system:\d+,user:\d+$/);
  const system = Number(/system:(\d+)/.exec(facts.byRole)![1]);
  const user = Number(/user:(\d+)/.exec(facts.byRole)![1]);
  assert.ok(system > user);
  assert.ok(facts.promptChars > system + user);
  assert.equal(facts.stream, false);
});

test('a body that is not JSON still gets a line', () => {
  const facts = callFacts('not json at all');
  assert.deepEqual(facts, {
    model: '?',
    promptChars: 'not json at all'.length,
    byRole: '?',
    stream: false,
  });
  assert.match(callLine('host', facts, { total: 12, outChars: 0 }), /first_delta=none total=12ms/);
});

test('the call index counts within a turn and is absent outside one', () => {
  assert.equal(nextCallIndex(), undefined);
  enterTurn('turn-9');
  assert.equal(nextCallIndex(), 1);
  assert.equal(nextCallIndex(), 2);
});

test('a streamed answer reports the first token apart from the total', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"hi "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"there"}}]}\n\n',
    'data: {"choices":[{"delta":{}}],"usage":{"completion_tokens":7}}\n\n',
  ];
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
  );
  const lines: string[] = [];
  enterTurn('turn-7');
  const idx = nextCallIndex();
  await watchCall(
    response,
    callFacts(body([{ role: 'user', content: 'hello' }])),
    'text.pollinations.ai',
    Date.now(),
    idx,
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 1);
  const line = lines[0]!;
  assert.match(
    line,
    /^\[call\] text\.pollinations\.ai turn=turn-7 idx=1 model=openai-fast stream=no /,
  );
  assert.match(line, /out_tokens=7 in_tokens=none cache_read=none cache_write=none out_chars=8/);
  assert.match(line, /msgs=\[user:\d+\]$/);
  assert.match(line, /first_delta=\d+ms total=\d+ms/);
});

test('a streamed request says so in the line', () => {
  const facts = callFacts(
    JSON.stringify({
      model: 'openai-fast',
      stream: true,
      messages: [{ role: 'user', content: 'x' }],
    }),
  );
  assert.equal(facts.stream, true);
  assert.match(callLine('h', facts, { total: 5, outChars: 0 }), /stream=yes/);
});

test('a stream of bare JSON objects is counted, not skipped for missing the data prefix', async () => {
  const chunks = [
    '{"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n',
    '{"choices":[{"index":0,"delta":{"content":"pong!"}}],"usage":{"completion_tokens":3}}\n',
  ];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  const lines: string[] = [];
  enterTurn('turn-9');
  await watchCall(
    new Response(body),
    callFacts(JSON.stringify({ model: 'openai-fast', stream: true, messages: [] })),
    'text.pollinations.ai',
    Date.now(),
    nextCallIndex(),
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /out_chars=5/);
  assert.match(lines[0]!, /first_delta=\d+ms/);
});

test('an answer that arrives as one JSON body with no newline is counted', async () => {
  const payload = JSON.stringify({
    model: 'gemini-2.5-flash',
    choices: [{ message: { role: 'assistant', content: 'pong!' } }],
    usage: { completion_tokens: 3 },
  });
  const lines: string[] = [];
  enterTurn('turn-11');
  await watchCall(
    new Response(payload),
    callFacts(JSON.stringify({ model: 'gemini-2.5-flash', messages: [] })),
    'generativelanguage.googleapis.com',
    Date.now(),
    nextCallIndex(),
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 1);
  assert.match(
    lines[0]!,
    /out_tokens=3 in_tokens=none cache_read=none cache_write=none out_chars=5/,
  );
});

test('a reply with no text says which tools it carried instead', async () => {
  const payload = JSON.stringify({
    model: 'gemini-2.5-flash',
    choices: [
      {
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ function: { name: 'bash', arguments: '{"command":"ls"}' } }],
        },
      },
    ],
  });
  const lines: string[] = [];
  enterTurn('turn-12');
  await watchCall(
    new Response(payload),
    callFacts(JSON.stringify({ model: 'gemini-2.5-flash', messages: [] })),
    'generativelanguage.googleapis.com',
    Date.now(),
    nextCallIndex(),
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /out_chars=0/);
  assert.match(lines[1]!, /^\[empty\] host=generativelanguage\.googleapis\.com status=200 /);
  assert.match(lines[1]!, /tools=bash/);
  assert.match(lines[1]!, /head=/);
});

test('a native Gemini answer is counted by its parts, not by an OpenAI shape', async () => {
  const chunks = [
    'data: {"candidates":[{"content":{"parts":[{"text":"Hello"}],"role":"model"},"index":0}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":" there"}]},"index":0}],"usageMetadata":{"candidatesTokenCount":4}}\n\n',
  ];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  const lines: string[] = [];
  enterTurn('turn-13');
  await watchCall(
    new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    callFacts(JSON.stringify({ model: 'gemini-2.5-flash', messages: [] })),
    'generativelanguage.googleapis.com',
    Date.now(),
    nextCallIndex(),
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 1);
  assert.match(
    lines[0]!,
    /out_tokens=4 in_tokens=none cache_read=none cache_write=none out_chars=11/,
  );
});

test('a native Gemini function call names its tool and counts no text', async () => {
  const payload =
    'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"bash","args":{"command":"ls"}},"thoughtSignature":"x"}],"role":"model"},"index":0}]}\n\n';
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  const lines: string[] = [];
  enterTurn('turn-14');
  await watchCall(
    new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    callFacts(JSON.stringify({ model: 'gemini-2.5-flash', messages: [] })),
    'generativelanguage.googleapis.com',
    Date.now(),
    nextCallIndex(),
    (line) => lines.push(line),
  );
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /out_chars=0/);
  assert.match(lines[1]!, /tools=bash/);
});

test('a thought part is not counted as answer text', async () => {
  const payload =
    'data: {"candidates":[{"content":{"parts":[{"text":"thinking out loud","thought":true}]},"index":0}]}\n\n';
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  const lines: string[] = [];
  enterTurn('turn-15');
  await watchCall(
    new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    callFacts(JSON.stringify({ model: 'gemini-2.5-flash', messages: [] })),
    'generativelanguage.googleapis.com',
    Date.now(),
    nextCallIndex(),
    (line) => lines.push(line),
  );
  assert.match(lines[0]!, /out_chars=0/);
  assert.match(lines[1]!, /^\[empty\]/);
});
