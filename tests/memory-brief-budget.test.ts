import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryBriefBudget, memoryForPrompt } from '../src/runtime/prompt.ts';

type Brief = Parameters<typeof memoryForPrompt>[0];

const fact = (n: number, size = 200) =>
  ({
    path: `knowledge/facts/fact-${n}.md`,
    text: 'x'.repeat(size),
    status: 'current',
    fact: `fact ${n}`,
    sources: [{ id: `msg-${n}`, at: '2026-12-07T00:00:00.000Z' }],
  }) as unknown as Brief['facts'][number];

const message = (n: number) =>
  ({
    id: `m-${n}`,
    role: 'user',
    text: 'y'.repeat(900),
    at: '2026-12-07T00:00:00.000Z',
    shortened: false,
  }) as unknown as Brief['messages'][number];

const brief = (facts: number, messages: number): Brief =>
  ({ mode: 'recall', facts: [], messages: [], searches: [] }) as unknown as Brief;

test('the budget is 8,000 characters', () => {
  assert.equal(memoryBriefBudget, 8_000);
});

test('a brief inside the budget is returned untouched', () => {
  const b = { ...brief(), facts: [fact(1)], messages: [message(1)] } as Brief;
  const out = memoryForPrompt(b, memoryBriefBudget) as unknown as { shortened?: boolean };
  assert.equal(out.shortened, undefined);
});

test('an oversized brief keeps every fact and drops messages first', () => {
  const facts = Array.from({ length: 12 }, (_, i) => fact(i));
  const messages = Array.from({ length: 20 }, (_, i) => message(i));
  const b = { ...brief(), facts, messages } as Brief;
  assert.ok(JSON.stringify(b).length > memoryBriefBudget);
  const out = memoryForPrompt(b, memoryBriefBudget) as unknown as {
    shortened?: boolean;
    facts: unknown[];
    messages: unknown[];
    overBudget?: boolean;
  };
  assert.equal(out.shortened, true);
  assert.equal(out.overBudget, undefined);
  assert.equal(out.facts.length, facts.length, 'no fact may be dropped');
  assert.ok(JSON.stringify(out).length <= memoryBriefBudget);
});

test('facts alone over the budget send the full brief with a flag, never a silent cut', () => {
  const facts = Array.from({ length: 60 }, (_, i) => fact(i));
  const b = { ...brief(), facts } as Brief;
  const out = memoryForPrompt(b, memoryBriefBudget) as unknown as {
    facts: unknown[];
    overBudget?: boolean;
    shortened?: boolean;
  };
  assert.equal(out.facts.length, facts.length);
  assert.equal(out.overBudget, true);
  assert.equal(out.shortened, true);
});
