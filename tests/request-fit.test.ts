import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest } from '../src/server/request-log.ts';

const system = { role: 'system', content: 's'.repeat(200) };
const user = { role: 'user', content: 'u'.repeat(200) };
const turn = (index: number) => [
  { role: 'assistant', content: `answer ${index} ${'a'.repeat(2_000)}` },
  { role: 'tool', content: `result ${index} ${'r'.repeat(2_000)}` },
];
const body = (messages: unknown[]) => JSON.stringify({ model: 'm', messages });

test('a request inside the budget is sent as it is', () => {
  const raw = body([system, user]);
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.body, raw);
  assert.equal(fitted.trimmed, false);
  assert.equal(fitted.dropped, 0);
});

// The history budget decides how much of a conversation may go; a fifth of the messages is not
// A limit of its own. The fixture that used to lose eight of its twelve messages is now trimmed
// To the budget and sent.
test('a request that has to lose more than a fifth of its messages is trimmed, not refused', () => {
  const messages = [system, ...turn(1), ...turn(2), ...turn(3), ...turn(4), ...turn(5), user];
  const raw = body(messages);
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.refused, false);
  assert.equal(fitted.trimmed, true);
  assert.ok(fitted.dropped > 0);
  assert.equal(fitted.fits, true);
  assert.ok(fitted.dropped <= fitted.allowedDrop);
});

test('a request that needs one pair dropped keeps its conversation and fits', () => {
  const pair = (index: number) => [
    { role: 'assistant', content: `a${index} ${'a'.repeat(600)}` },
    { role: 'tool', content: `r${index} ${'r'.repeat(600)}` },
  ];
  const messages = [system, ...pair(1), ...pair(2), ...pair(3), ...pair(4), ...pair(5), user];
  const raw = body(messages);
  const limit = raw.length - 700;
  const fitted = fitRequest(raw, limit);
  assert.equal(fitted.refused, false);
  assert.equal(fitted.trimmed, true);
  assert.ok(fitted.dropped > 0);
  assert.ok(fitted.dropped <= fitted.allowedDrop);
  assert.ok(fitted.after <= limit);
  const sent = JSON.parse(fitted.body).messages as Array<{ role: string; content: string }>;
  assert.equal(sent[0].role, 'system');
  assert.equal(sent[sent.length - 1].content, user.content);
});

test('one huge message is cut rather than dropping everything before it', () => {
  const huge = { role: 'tool', content: 'x'.repeat(40_000) };
  const raw = body([system, huge, user]);
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.trimmed, true);
  assert.ok(fitted.after <= 16_000);
  const sent = JSON.parse(fitted.body).messages as Array<{ role: string; content: string }>;
  assert.equal(sent.length, 3);
  assert.ok(sent[1].content.endsWith('[truncated to fit the provider budget]'));
  assert.equal(sent[2].content, user.content);
});

test('a body that is not JSON is left alone', () => {
  const raw = 'x'.repeat(20_000);
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.body, raw);
  assert.equal(fitted.trimmed, false);
});

const declaredTools = (count: number, size: number) =>
  Array.from({ length: count }, (_, index) => ({
    type: 'function',
    function: {
      name: `tool_${index}`,
      description: 'd'.repeat(size),
      parameters: { type: 'object', properties: {} },
    },
  }));

test('a request whose tools plus system prompt exceed the budget is reported as not fitting', () => {
  // Measured 2026-12-09: 14 tools worth 11,711 characters over a system prompt still got 413.
  const bigSystem = { role: 'system', content: 's'.repeat(9_000) };
  const raw = JSON.stringify({
    model: 'm',
    messages: [bigSystem, user],
    tools: declaredTools(14, 800),
  });
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.fits, false);
  assert.ok(fitted.providerCharacters > 16_000);
});

test('the reported size counts the tool declarations, not only the messages', () => {
  const raw = JSON.stringify({
    model: 'm',
    messages: [system, user],
    tools: declaredTools(3, 100),
  });
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.fits, true);
  assert.ok(fitted.providerCharacters > JSON.stringify([system, user]).length);
});

// Measured 2026-12-10: the history lives inside the newest message, so a two-message request
// Carried 19,650 characters of recentConversation and was refused with nothing dropped.
test('rows of the newest message go before the turn is refused', () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({
    role: index % 2 ? 'assistant' : 'user',
    text: `message ${index} `.repeat(120),
    createdAt: '2026-12-10T08:00:00.000Z',
  }));
  const body = JSON.stringify({
    model: 'gemini-2.5-flash',
    messages: [
      { role: 'system', content: 'instructions '.repeat(100) },
      {
        role: 'user',
        content: JSON.stringify({
          mode: 'conversation',
          recentConversation: rows,
          currentInstruction: 'open the page',
        }),
      },
    ],
  });
  const fitted = fitRequest(body, 16_000);
  assert.equal(fitted.fits, true);
  assert.equal(fitted.refused, false);
  assert.ok((fitted.droppedHistory ?? 0) > 0);
  const sent = JSON.parse(fitted.body) as { messages: Array<{ content: string }> };
  const data = JSON.parse(sent.messages[1]!.content) as { recentConversation: unknown[] };
  assert.equal(data.recentConversation.length, rows.length - (fitted.droppedHistory ?? 0));
  assert.ok(fitted.providerCharacters <= 16_000);
  const newest = data.recentConversation.at(-1) as { text: string };
  assert.match(newest.text, /message 39/);
});
