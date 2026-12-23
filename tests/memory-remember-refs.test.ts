import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMemoryLearning,
  rememberRefs,
  resolveMessageRefs,
} from '../src/server/memory-learning.ts';
import { emptyTree, type Tree } from '../src/server/memory-tree.ts';

const older = '2f1c1f9e-0d1b-4c2a-9c2f-1f1d5c0a7b11';
const newer = '9a7b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';
const candidates = [
  { id: older, text: 'My office number is 0223456789.' },
  { id: newer, text: 'Call me after 6.' },
];

test('memory_learn takes no messages, message ids, or the messages themselves', () => {
  assert.deepEqual(rememberRefs({}), []);
  assert.deepEqual(rememberRefs({ messages: [older] }), [older]);
  assert.deepEqual(rememberRefs({ messages: [{ role: 'user', text: 'Call me after 6.' }] }), [
    'Call me after 6.',
  ]);
  assert.deepEqual(rememberRefs({ messages: [{ role: 'user', content: 'Call me after 6.' }] }), [
    'Call me after 6.',
  ]);
});

test('a message id names the message it points at', () => {
  assert.deepEqual(resolveMessageRefs([older], candidates).ids, [older]);
});

test('a repeated message text names the owner message it repeats', () => {
  assert.deepEqual(resolveMessageRefs(['My office number is 0223456789.'], candidates).ids, [
    older,
  ]);
  assert.deepEqual(resolveMessageRefs(['Call me after 6.'], candidates).ids, [newer]);
});

test('a reference that names no message comes back so the call can refuse it', () => {
  const result = resolveMessageRefs(['something the owner never wrote'], candidates);
  assert.deepEqual(result.ids, []);
  assert.deepEqual(result.unmatched, ['something the owner never wrote']);
  assert.deepEqual(resolveMessageRefs(['not-a-uuid', older], candidates).ids, [older]);
});

test('the same message named twice is one message', () => {
  assert.deepEqual(
    resolveMessageRefs([older, 'My office number is 0223456789.', older], candidates).ids,
    [older],
  );
});

// A model writes `content` as naturally as `text`. Both name the message, exactly one of them.
// The refusal names the fields so the next call can fix itself.
test('a message names its text as text or as content, never both and never neither', () => {
  assert.deepEqual(rememberRefs({ messages: [{ text: 'Call me after 6.' }] }), [
    'Call me after 6.',
  ]);
  assert.deepEqual(rememberRefs({ messages: [{ content: 'Call me after 6.' }] }), [
    'Call me after 6.',
  ]);
  assert.throws(
    () => rememberRefs({ messages: [{ text: 'Call me after 6.', content: 'Call me after 6.' }] }),
    /text or content, not both/,
  );
  assert.throws(() => rememberRefs({ messages: [{}] }), /needs text or content/);
  assert.throws(() => rememberRefs({ messages: [{ role: 'user' }] }), /needs text or content/);
  assert.throws(() => rememberRefs({ messages: [{ text: 'x', extra: 1 }] }), /unrecognized|extra/i);
});

function learning(curatorAnswer: object) {
  const source = '3f6a5d2e-8c1b-4f7a-9d2e-5b6c7d8e9f01';
  const store = { tree: emptyTree() };
  const seen: Array<Record<string, unknown>> = [];
  const memory = {
    enabled: async () => true,
    load: async () => structuredClone(store.tree),
    edit: async (change: (tree: Tree) => unknown) => {
      const fresh = structuredClone(store.tree);
      const result = change(fresh);
      store.tree = fresh;
      return result;
    },
  };
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM messages m'))
        return {
          rows: [
            {
              id: source,
              text: 'Do not do that again.',
              at: '2026-12-23T15:00:00.000000Z',
              zone: 'Africa/Cairo',
            },
          ],
        };
      if (sql.includes('SELECT 1 FROM messages')) return { rowCount: 1, rows: [] };
      return { rows: [] };
    },
  };
  const curator = {
    configured: true,
    curate: async ({ input }: { input: Record<string, unknown> }) => {
      seen.push(input);
      return curatorAnswer;
    },
  };
  return {
    source,
    seen,
    tree: () => store.tree,
    remember: (raw: unknown) =>
      createMemoryLearning({
        pool: pool as never,
        ownerId: 'local-development',
        memory: memory as never,
        curator: curator as never,
      }).remember(raw, source),
  };
}

test('a bare correction saves the lesson Mute writes from its own line', async () => {
  const run = learning({
    ops: [
      {
        op: 'add',
        area: 'lessons',
        slug: 'no-personal-email',
        text: 'Never send invoices from the personal email',
        m: [1],
        quote: 'Do not do that again.',
        sensitive: false,
      },
    ],
  });
  const saved = await run.remember({ did: 'Sent the invoice from the personal email.' });
  assert.equal(run.seen[0].whatMuteDid, 'Sent the invoice from the personal email.');
  assert.ok(
    saved.saved.some((entry) => entry.path === 'lessons/no-personal-email'),
    JSON.stringify(saved),
  );
});

test('a correction about a fact is saved as the fact, not as a lesson', async () => {
  const run = learning({
    ops: [
      {
        op: 'add',
        area: 'about',
        slug: 'home-city',
        text: 'Home city: Porto',
        m: [1],
        quote: 'Do not do that again.',
        sensitive: false,
      },
    ],
  });
  const saved = await run.remember({});
  assert.equal(run.seen[0].whatMuteDid, undefined);
  assert.deepEqual(
    saved.saved.map((entry) => entry.path),
    ['about/home-city'],
  );
  assert.ok(!run.tree().entries.some((entry) => entry.area === 'lessons'));
});
