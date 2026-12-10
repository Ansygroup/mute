import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest } from '../src/server/request-log.ts';

const call = (id: string) => ({
  id,
  type: 'function',
  function: { name: 'workspace_read', arguments: '{"path":"known.docx"}' },
});
const pair = (id: string, result: string) => [
  { role: 'assistant', content: '', tool_calls: [call(id)] },
  { role: 'tool', tool_call_id: id, content: result },
];
const body = (messages: unknown[]) => JSON.stringify({ model: 'm', messages });
type Message = { role?: string; content?: string };

// Measured 2026-12-09: the same call was made eight times in one turn and the guard kept one copy.
test('a repeated call leaves a line saying it already ran', () => {
  const messages = [
    { role: 'system', content: 's' },
    ...pair('c1', 'the file says 42,777'),
    ...pair('c2', 'the file says 42,777'),
    { role: 'user', content: 'now answer' },
  ];
  const fitted = fitRequest(body(messages), 16_000);
  const sent = JSON.parse(fitted.body).messages as Message[];
  assert.equal(fitted.deduped, 1);
  const trace = sent.filter((message) => message.content?.startsWith('[repeated call:'));
  assert.equal(trace.length, 1);
  assert.match(trace[0]!.content!, /workspace_read ran earlier/);
  assert.equal(sent.filter((message) => message.content === 'the file says 42,777').length, 1);
});

test('a call made once leaves no trace line', () => {
  const messages = [
    { role: 'system', content: 's' },
    ...pair('c1', 'the file says 42,777'),
    { role: 'user', content: 'now answer' },
  ];
  const fitted = fitRequest(body(messages), 16_000);
  assert.equal(fitted.deduped, 0);
  const sent = JSON.parse(fitted.body).messages as Message[];
  assert.equal(sent.filter((message) => message.content?.startsWith('[repeated call:')).length, 0);
});
