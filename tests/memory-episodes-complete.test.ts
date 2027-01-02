import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { createPersonalService } from '../src/server/personal.ts';

// GET /api/memory/episodes answers "is this the whole record?" in a field called `complete`. It
// answered `true` when no episode provider was wired at all: an empty list, nothing missing, all
// of it present. A reader cannot tell that from a record that was read to the end, so an install
// with no episode store reported a complete record of nothing.

function service(episodes?: unknown) {
  return createPersonalService({
    pool: {
      query: async () => ({ rows: [], rowCount: 0 }),
      connect: async () => {
        throw new Error('no database in this test');
      },
    } as never,
    ownerId: 'local-development',
    scheduler: { send: async () => 'id' } as never,
    now: () => new Date('2035-10-26T12:00:00.000Z'),
    awakeMs: () => Number.POSITIVE_INFINITY,
    refresh() {},
    ownerChannel: () => Promise.resolve('web'),
    validateModel: (choice: unknown) => choice as never,
    ...(episodes === undefined ? {} : { episodes }),
  } as never);
}

async function page(episodes?: unknown) {
  const app = Fastify();
  service(episodes).registerRoutes(app);
  const response = await app.inject({ method: 'GET', url: '/api/memory/episodes' });
  await app.close();
  assert.equal(response.statusCode, 200);
  return response.json() as { episodes: unknown[]; totalMatches: number; complete: boolean };
}

test('an install with no episode store does not report a complete record', async () => {
  const body = await page();
  assert.deepEqual(body.episodes, []);
  assert.equal(body.complete, false);
});

test('a store that read to the end still reports complete, and one that stopped says so', async () => {
  const episode = {
    id: 'e1',
    at: '2035-10-26T11:00:00.000Z',
    project: 'mute',
    asked: 'what changed',
    answered: 'the tray timing',
    tools: [],
    files: [],
    turnId: null,
    messageId: null,
  };
  const store = (complete: boolean) => ({
    recall: async () => ({ episodes: [episode], matched: 'recent', totalMatches: 1, complete }),
  });
  const whole = await page(store(true));
  assert.equal(whole.complete, true);
  assert.equal(whole.episodes.length, 1);
  const partial = await page(store(false));
  assert.equal(partial.complete, false);
});
