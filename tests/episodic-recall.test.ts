import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryRecall } from '../src/server/memory-recall.ts';

const note = {
  path: 'about/work',
  area: 'about' as const,
  text: 'The owner works on Mute.',
  status: 'stated' as const,
  updated: '2026-12-19T00:00:00.000Z',
  edited: null,
  expires: null,
  learnedFrom: null,
  sources: [],
};

const episode = {
  id: '11111111-1111-4111-8111-111111111111',
  at: '2026-12-18T09:15:00.000Z',
  project: 'mute',
  asked: 'Move the memory work onto its own branch',
  answered: 'Done on branch feat/memory.',
  tools: ['files'],
  files: ['src/server/episodic-memory.ts'],
  turnId: '22222222-2222-4222-8222-222222222222',
  messageId: '33333333-3333-4333-8333-333333333333',
  replyId: '44444444-4444-4444-8444-444444444444',
};

function recall(
  episodes: (typeof episode)[] | undefined,
  calls = { models: 0, searches: 0 },
  notes: (typeof note)[] = [note],
) {
  return createMemoryRecall({
    pool: { query: async () => ({ rows: [] }) } as never,
    ownerId: 'local-development',
    memory: {
      view: async () => ({ notes }),
      find: async () => notes,
    } as never,
    episodes: episodes
      ? {
          recall: async () => {
            calls.searches += 1;
            return {
              episodes,
              matched: 'full-text' as const,
              totalMatches: episodes.length,
              complete: true,
            };
          },
        }
      : undefined,
    curator: {
      configured: true,
      curate: async () => {
        calls.models += 1;
        throw new Error('a recall must not call a model');
      },
    } as never,
  });
}

test('the brief carries the turn the request is about, cited, with no model call', async () => {
  const calls = { models: 0, searches: 0 };
  const brief = await recall([episode], calls).prepare({
    prompt: 'which branch has the memory work?',
    signal: new AbortController().signal,
    history: [],
    timeZone: 'Africa/Cairo',
  } as never);
  assert.equal(calls.models, 0, 'the episode lookup is Postgres, not a model');
  assert.equal(calls.searches, 1, 'the record is searched once per request');
  assert.ok(brief?.episodes?.length, 'the earlier turn reaches the brief');
  assert.equal(brief?.episodes?.[0].messageId, episode.messageId);
  assert.equal(brief?.episodes?.[0].turnId, episode.turnId);
});

test('with no notes and no episodes the brief stays empty instead of costing a call', async () => {
  const calls = { models: 0, searches: 0 };
  const brief = await recall(undefined, calls, []).prepare({
    prompt: 'hello',
    signal: new AbortController().signal,
    history: [],
    timeZone: 'Africa/Cairo',
  } as never);
  assert.equal(calls.models, 0);
  assert.equal(brief, undefined);
});
