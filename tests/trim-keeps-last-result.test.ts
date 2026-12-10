import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest } from '../src/server/request-log.ts';

type Message = { role: string; content: string };
const body = (messages: unknown[]) => JSON.stringify({ model: 'm', messages });

const system = { role: 'system', content: 's'.repeat(200) };
const user = { role: 'user', content: 'u'.repeat(200) };

// Measured 2026-12-09: a 59,597 character tool result was cut, the model read the cut as a missing answer.
test('a trim cuts an older tool result before the newest one', () => {
  const older = { role: 'tool', content: 'o'.repeat(8_500) };
  const newest = { role: 'tool', content: 'n'.repeat(9_500) };
  const raw = body([system, older, newest, user]);
  const fitted = fitRequest(raw, 12_000);
  assert.equal(fitted.refused, false);
  const sent = JSON.parse(fitted.body).messages as Message[];
  const results = sent.filter((message) => message.role === 'tool');
  const last = results[results.length - 1]!;
  assert.equal(last.content, newest.content);
  assert.ok(results[0]!.content.endsWith('[truncated to fit the provider budget]'));
  assert.ok(fitted.after <= 12_000);
});

test('the newest result is still cut when it is the only thing that does not fit', () => {
  const newest = { role: 'tool', content: 'n'.repeat(9_000) };
  const raw = body([system, newest, user]);
  const fitted = fitRequest(raw, 6_000);
  const sent = JSON.parse(fitted.body).messages as Message[];
  const last = sent.filter((message) => message.role === 'tool').pop()!;
  assert.ok(last.content.endsWith('[truncated to fit the provider budget]'));
});
