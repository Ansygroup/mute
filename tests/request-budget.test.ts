import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEASURED_REQUEST_CHARACTERS,
  withoutEarlierTimes,
  fitRequestBody,
  requestCharacterCeiling,
  withoutOldestHistory,
  withoutSavedMemory,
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
  assert.equal(
    requestCharacterCeiling('https://api.groq.com/openai/v1/chat/completions'),
    undefined,
  );
  assert.equal(requestCharacterCeiling('https://notpollinations.ai.example/v1'), undefined);
  assert.equal(requestCharacterCeiling('not a url'), undefined);
});

test('a body already under the ceiling is left alone', () => {
  assert.equal(
    fitRequestBody(body([message('user', 100)]), MEASURED_REQUEST_CHARACTERS),
    undefined,
  );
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
  assert.ok(fitted.dropped > 0 || fitted.droppedTools.length > 0);
  assert.equal(fitted.before, oversized.length);
  const kept = JSON.parse(fitted.body).messages as Array<{ role: string; content: string }>;
  assert.equal(kept[0].role, 'system', 'the system message stays');
  assert.equal(kept[kept.length - 1].content, 'y'.repeat(2_000), 'the newest message stays');
  assert.deepEqual(fitted.droppedTools, ['read'], 'the loaded tool went before any message');
});

test('a body with nothing it may drop is reported as over the cap, not as trimmed', () => {
  const oversized = body([message('system', 20_000), message('user', 20_000)]);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted, 'a body over the cap is never reported as fine');
  assert.equal(fitted.overCap, true);
  assert.equal(fitted.dropped, 0);
  assert.deepEqual(fitted.droppedTools, []);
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
  const oversized = body([
    message('system', 8_001),
    message('user', 2_000),
    message('user', 2_000),
    message('user', 2_000),
    message('user', 2_000),
  ]);
  await globalThis.fetch('https://text.pollinations.ai/openai', {
    method: 'POST',
    body: oversized,
  });
  restore();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].length < oversized.length);
  assert.equal(logged.length, 1);
  assert.match(
    logged[0],
    /^\[budget\] trimmed \d+ message\(s\) and \d+ tool\(s\).* \d+ -> \d+ characters of 16000/,
  );
  assert.equal(globalThis.fetch, stub);
});

test('a body still over the cap after every drop is refused, never sent', async () => {
  const { enforceRequestBudget, REQUEST_OVER_BUDGET } =
    await import('../src/shared/request-budget.ts');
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

test('loaded tools go before any message, and tool search is never dropped', () => {
  const big = (name: string, characters: number) => ({
    type: 'function',
    function: { name, description: 'd'.repeat(characters) },
  });
  const oversized = body(
    [message('system', 9_000), message('user', 1_000), { role: 'user', content: 'z'.repeat(500) }],
    [
      big('mute_tool_search', 200),
      big('task', 3_209),
      big('flights', 1_214),
      big('skills', 903),
      big('sign_in', 687),
      big('memory', 629),
    ],
  );
  assert.ok(oversized.length > MEASURED_REQUEST_CHARACTERS, `sized ${oversized.length}`);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted);
  assert.ok(fitted.droppedTools.length > 0, 'tools were dropped');
  assert.equal(fitted.droppedTools.includes('mute_tool_search'), false, 'tool search survives');
  assert.equal(fitted.dropped, 0, 'no message went while a tool could still go');
  assert.ok(fitted.after <= fitted.cap, `after ${fitted.after}`);
  const keptTools = (JSON.parse(fitted.body).tools as Array<{ function: { name: string } }>).map(
    (tool) => tool.function.name,
  );
  assert.ok(keptTools.includes('mute_tool_search'));
  assert.deepEqual(
    JSON.parse(fitted.body).messages.map((entry: { role: string }) => entry.role),
    ['system', 'user', 'user'],
  );
});

const memoryBlock = () =>
  '<untrusted_tool_result source="saved memory">\n' +
  JSON.stringify({
    mode: 'request',
    facts: [{ path: 'fact-1.md', text: 'm'.repeat(300), status: 'stated' }],
  }) +
  '\n</untrusted_tool_result>';

const requestData = (memory: string, instruction: string, context: number) =>
  `Request data (JSON):\n${JSON.stringify({
    currentInstruction: instruction,
    memoryForThisRequest: memory,
    recentConversation: [{ role: 'user', text: 'c'.repeat(context) }],
  })}`;

const tool = (name: string, characters: number) => ({
  type: 'function',
  function: { name, description: 'd'.repeat(characters) },
});

test('a body over the ceiling loses the saved-memory block first and keeps the request', () => {
  const newest = { role: 'user', content: requestData(memoryBlock(), 'book the flight', 3_800) };
  const oversized = body(
    [message('system', 8_001), message('user', 2_000), newest],
    [tool('flights', 1_500)],
  );
  assert.ok(oversized.length > MEASURED_REQUEST_CHARACTERS, `sized ${oversized.length}`);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted, 'expected a trim');
  assert.ok(fitted.droppedMemory > 0, 'the memory block went');
  assert.equal(fitted.dropped, 0, 'no message went while the memory block could go');
  assert.deepEqual(fitted.droppedTools, [], 'no tool went while the memory block could go');
  assert.ok(fitted.after <= fitted.cap, `after ${fitted.after}`);
  const kept = JSON.parse(fitted.body).messages as Array<{ role: string; content: string }>;
  assert.equal(kept.length, 3, 'every message stayed');
  assert.equal(kept[0].role, 'system', 'the system message stays');
  const content = kept[2].content;
  assert.equal(content.includes('memoryForThisRequest'), false, 'the block is gone');
  const data = JSON.parse(content.slice(content.indexOf('{'))) as {
    currentInstruction: string;
    recentConversation: Array<{ text: string }>;
  };
  assert.equal(data.currentInstruction, 'book the flight', 'the instruction is intact');
  assert.equal(data.recentConversation[0].text.length, 3_800, 'the rest of the data is intact');
  assert.equal((JSON.parse(fitted.body).tools as unknown[]).length, 1, 'the loaded tool stayed');
});

test('a body under the ceiling keeps its saved-memory block and drops nothing', () => {
  const newest = { role: 'user', content: requestData(memoryBlock(), 'book the flight', 100) };
  const small = body([message('system', 500), newest]);
  assert.ok(small.length < MEASURED_REQUEST_CHARACTERS, `sized ${small.length}`);
  assert.equal(fitRequestBody(small, MEASURED_REQUEST_CHARACTERS), undefined);
  assert.ok(small.includes('memoryForThisRequest'), 'the block is still there');
});

test('the saved-memory field goes whether it is the first field or the last', () => {
  const first = withoutSavedMemory([
    {
      content: `Request data (JSON):\n${JSON.stringify({ memoryForThisRequest: 'b', currentInstruction: 'x' })}`,
    },
  ]);
  const last = withoutSavedMemory([
    {
      content: `Request data (JSON):\n${JSON.stringify({ currentInstruction: 'x', memoryForThisRequest: 'b' })}`,
    },
  ]);
  for (const result of [first, last]) {
    assert.ok(result.characters > 0, 'characters were taken out');
    const content = (result.messages[0] as { content: string }).content;
    assert.deepEqual(JSON.parse(content.slice(content.indexOf('{'))), { currentInstruction: 'x' });
  }
  const untouched = withoutSavedMemory([
    { content: 'Request data (JSON):\n{"currentInstruction":"x"}' },
  ]);
  assert.equal(untouched.characters, 0);
});

test('the trim record names the saved memory block that went first', async () => {
  const { enforceRequestBudget } = await import('../src/shared/request-budget.ts');
  const sent: string[] = [];
  globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
    sent.push(String(init?.body));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const logged: string[] = [];
  const restore = enforceRequestBudget((line) => logged.push(line));
  const oversized = body([
    message('system', 8_001),
    message('user', 2_000),
    { role: 'user', content: requestData(memoryBlock(), 'book the flight', 5_600) },
  ]);
  await globalThis.fetch('https://text.pollinations.ai/openai', {
    method: 'POST',
    body: oversized,
  });
  restore();
  assert.equal(sent.length, 1);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /the saved memory block went first \(\d+ characters\)/);
});

const historyRow = (index: number, characters: number) => ({
  role: 'user',
  text: `row-${index}`.padEnd(characters, 'h'),
});

const requestDataWithHistory = (rows: unknown[], instruction = 'answer the owner') =>
  `Request data (JSON):\n${JSON.stringify({
    currentInstruction: instruction,
    recentConversation: rows,
  })}`;

test('a body over the ceiling loses its oldest history rows and still goes out', () => {
  const rows = [1, 2, 3, 4, 5].map((index) => historyRow(index, 2_000));
  const oversized = body([
    message('system', 8_001),
    { role: 'user', content: requestDataWithHistory(rows) },
  ]);
  assert.ok(oversized.length > MEASURED_REQUEST_CHARACTERS, `sized ${oversized.length}`);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted, 'expected a trim');
  assert.ok(fitted.droppedHistory > 0, 'earlier rows were left out');
  assert.equal(fitted.dropped, 0, 'the request itself stayed');
  assert.deepEqual(fitted.droppedTools, []);
  assert.equal(fitted.overCap, false, 'the request goes out, it is not refused');
  assert.ok(fitted.after <= fitted.cap, `after ${fitted.after}`);
  const kept = JSON.parse(fitted.body).messages as Array<{ role: string; content: string }>;
  const data = JSON.parse(kept[1].content.slice(kept[1].content.indexOf('{'))) as {
    currentInstruction: string;
    recentConversation: Array<{ text: string }>;
  };
  assert.equal(data.currentInstruction, 'answer the owner', 'the instruction is intact');
  assert.equal(data.recentConversation.length, 5 - fitted.droppedHistory);
  assert.equal(
    data.recentConversation[0].text.startsWith('row-1'),
    false,
    'the oldest row is the one that went',
  );
  assert.equal(data.recentConversation.at(-1)?.text.startsWith('row-5'), true, 'the newest stays');
});

test('a body under the ceiling keeps every history row', () => {
  const rows = [1, 2].map((index) => historyRow(index, 100));
  const small = body([
    message('system', 500),
    { role: 'user', content: requestDataWithHistory(rows) },
  ]);
  assert.ok(small.length < MEASURED_REQUEST_CHARACTERS, `sized ${small.length}`);
  assert.equal(fitRequestBody(small, MEASURED_REQUEST_CHARACTERS), undefined);
});

test('a turn whose current message alone is over the cap is refused whole, never truncated', () => {
  const oversized = body([
    message('system', 8_001),
    { role: 'user', content: requestDataWithHistory([], 'i'.repeat(8_000)) },
  ]);
  assert.ok(oversized.length > MEASURED_REQUEST_CHARACTERS, `sized ${oversized.length}`);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted);
  assert.equal(fitted.droppedHistory, 0, 'there was no history to cut');
  assert.equal(fitted.overCap, true, 'the caller is told, instead of sending a refusal');
  assert.equal(fitted.body, oversized, 'the owner words are not cut to fit');
});

test('history goes before a loaded tool does', () => {
  const rows = [1, 2, 3, 4, 5, 6].map((index) => historyRow(index, 1_200));
  const oversized = body(
    [message('system', 8_001), { role: 'user', content: requestDataWithHistory(rows) }],
    [tool('flights', 1_500)],
  );
  assert.ok(oversized.length > MEASURED_REQUEST_CHARACTERS, `sized ${oversized.length}`);
  const fitted = fitRequestBody(oversized, MEASURED_REQUEST_CHARACTERS);
  assert.ok(fitted);
  assert.ok(fitted.droppedHistory > 0);
  assert.deepEqual(fitted.droppedTools, [], 'the tool the turn needed stayed');
  assert.equal(fitted.overCap, false);
});

const clock =
  'Current local time: 2026-12-10 10:42 Africa/Cairo. Current UTC time: 2026-12-10T08:42Z.';
const turnWithClock = (body: string) => ({ role: 'user', content: `${clock}\n${body}` });

// Measured 2026-12-10: a conversation carried five turns put five clock lines in one request,
// And the whole request came to 21,762 characters against a 16,000 cap.
test('only the newest clock line stays', () => {
  const { messages, characters } = withoutEarlierTimes([
    turnWithClock('one'),
    turnWithClock('two'),
    turnWithClock('three'),
  ]);
  assert.equal(characters > 0, true);
  const carrying = messages.filter((message) => String(message.content).includes('Current local'));
  assert.equal(carrying.length, 1);
  assert.match(String(messages[2]?.content), /Current local time/);
  assert.equal(messages[0]?.content, 'one');
  assert.equal(messages[1]?.content, 'two');
});

test('a conversation with one clock line is unchanged', () => {
  const before = [turnWithClock('only')];
  const { messages, characters } = withoutEarlierTimes(before);
  assert.equal(characters, 0);
  assert.deepEqual(messages, before);
});

test('a message without a clock line is untouched', () => {
  const { messages } = withoutEarlierTimes([
    { role: 'user', content: 'plain' },
    turnWithClock('x'),
  ]);
  assert.equal(messages[0]?.content, 'plain');
});
