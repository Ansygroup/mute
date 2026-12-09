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

// The fixture that used to lose eight of its twelve messages now refuses the turn instead.
test('a request that would lose more than a fifth of its messages is refused', () => {
  const messages = [system, ...turn(1), ...turn(2), ...turn(3), ...turn(4), ...turn(5), user];
  const raw = body(messages);
  const fitted = fitRequest(raw, 16_000);
  assert.equal(fitted.refused, true);
  assert.equal(fitted.body, raw);
  assert.ok(fitted.allowedDrop > 0);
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
