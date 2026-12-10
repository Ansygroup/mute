import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryRecall } from '../src/server/memory-recall.ts';

const note = {
  path: 'about/project-nilo',
  area: 'about' as const,
  text: 'The owner works on a project named Nilo from Cairo.',
  status: 'stated' as const,
  updated: '2026-12-09T00:00:00.000Z',
  edited: null,
  expires: null,
  learnedFrom: null,
  sources: [],
};

function recallWith(calls: { count: number }) {
  return createMemoryRecall({
    pool: { query: async () => ({ rows: [] }) } as never,
    ownerId: 'local-development',
    memory: {
      view: async () => ({ notes: [note] }),
      find: async ({ query }: { query: string }) => (query.includes('Nilo') ? [note] : []),
    } as never,
    curator: {
      configured: true,
      curate: async () => {
        calls.count += 1;
        throw new Error('a recall must not call a model');
      },
    } as never,
  });
}

test('recall answers from the saved notes without a model call', async () => {
  const calls = { count: 0 };
  const recall = recallWith(calls);
  const brief = await recall.prepare({
    prompt: 'What do you know about the Nilo project?',
    signal: new AbortController().signal,
    history: [],
    timeZone: 'Africa/Cairo',
  } as never);
  assert.equal(calls.count, 0);
  assert.ok(brief && brief.facts.length >= 1, 'the saved note is sent');
});
