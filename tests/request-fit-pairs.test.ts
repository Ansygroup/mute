import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest } from '../src/server/request-log.ts';

const call = (id: string) => ({
  id,
  type: 'function',
  function: { name: 'read', arguments: '{}' },
});
const text = 'x'.repeat(600);

type Message = {
  role?: string;
  content?: string;
  tool_calls?: Array<{ id: string }>;
  tool_call_id?: string;
};

function orphans(messages: Message[]) {
  const called = new Set<string>();
  const answered = new Set<string>();
  for (const message of messages)
    for (const entry of message.tool_calls ?? []) called.add(entry.id);
  for (const message of messages)
    if (message.role === 'tool' && message.tool_call_id) answered.add(message.tool_call_id);
  return {
    orphanResults: [...answered].filter((id) => !called.has(id)),
    unanswered: [...called].filter((id) => !answered.has(id)),
  };
}

const conversation = [
  { role: 'system', content: 's' },
  ...Array.from({ length: 20 }, (_, index) => [
    { role: 'assistant', content: '', tool_calls: [call(`c${index}`)] },
    { role: 'tool', tool_call_id: `c${index}`, content: `${index}:${text}` },
  ]).flat(),
  { role: 'user', content: 'now answer' },
];

const body = JSON.stringify({ messages: conversation });

test('a request that must drop one message never drops a call and keeps its result', () => {
  const fitted = fitRequest(body, body.length - 10);
  assert.ok(fitted.trimmed);
  assert.ok(fitted.dropped >= 1);
  assert.deepEqual(orphans(JSON.parse(fitted.body).messages as Message[]), {
    orphanResults: [],
    unanswered: [],
  });
});

test('a request that has to drop most of its history is trimmed to the budget, not refused', () => {
  const fitted = fitRequest(body, Math.floor(body.length / 3));
  assert.equal(fitted.refused, false);
  assert.equal(fitted.trimmed, true);
  assert.ok(fitted.dropped > 0);
  assert.equal(fitted.fits, true);
  assert.deepEqual(orphans(JSON.parse(fitted.body).messages as Message[]), {
    orphanResults: [],
    unanswered: [],
  });
});

test('a trimmed request still carries the system message and the newest message', () => {
  const fitted = fitRequest(body, Math.floor(body.length / 3));
  const messages = JSON.parse(fitted.body).messages as Message[];
  assert.equal(messages[0]?.role, 'system');
  assert.equal(messages[messages.length - 1]?.content, 'now answer');
});
