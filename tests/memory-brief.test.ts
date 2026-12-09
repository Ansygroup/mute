import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareSentMemory } from '../src/runtime/prompt.ts';
import type { MemoryBrief } from '../src/ports/memory-recall.ts';
import type { MemoryNote } from '../src/shared/memory.ts';

const note = (path: string, text: string): MemoryNote => ({
  path,
  area: 'about',
  text,
  status: 'stated',
  updated: '2026-12-09T00:00:00.000Z',
  edited: null,
  expires: null,
  learnedFrom: null,
  sources: [],
});

const message = (id: string, text: string) => ({
  id,
  role: 'user',
  text,
  at: '2026-12-09T00:00:00.000Z',
  shortened: false,
});

function brief(messages: ReturnType<typeof message>[]): MemoryBrief {
  return {
    mode: 'recall',
    facts: [note('about/project-nilo', 'The owner works on a project named Nilo from Cairo.')],
    messages,
    searches: [{ query: 'nilo', totalMatches: messages.length, complete: true, nextCursor: null }],
  };
}

const long = (label: string) => `${label} `.padEnd(400, 'x');

test('the first request of a turn carries at most four history messages', () => {
  const prepared = prepareSentMemory(
    'session-first',
    brief(Array.from({ length: 10 }, (_, index) => message(`m${index}`, long(`message ${index}`)))),
    'record',
    new Map(),
  );
  assert.ok(prepared.brief.messages.length <= 4, `sent ${prepared.brief.messages.length}`);
  assert.equal(prepared.brief.messages[0].text.length <= 250, true);
});

test('the first request of a turn keeps every fact untouched', () => {
  const prepared = prepareSentMemory(
    'session-facts',
    brief(Array.from({ length: 10 }, (_, index) => message(`m${index}`, long(`message ${index}`)))),
    'record',
    new Map(),
  );
  assert.equal(prepared.brief.facts.length, 1);
  assert.equal(prepared.brief.facts[0].text, 'The owner works on a project named Nilo from Cairo.');
});

test('a later request in the same turn is not capped at four messages', () => {
  const store = new Map();
  const first = prepareSentMemory(
    'session-later',
    brief([message('m0', long('message 0'))]),
    'record',
    store,
  );
  first.commit();
  const later = prepareSentMemory(
    'session-later',
    brief(
      Array.from({ length: 5 }, (_, index) => message(`n${index}`, `${index} `.padEnd(300, 'y'))),
    ),
    'reuse',
    store,
  );
  assert.equal(later.brief.messages.length, 5);
});
