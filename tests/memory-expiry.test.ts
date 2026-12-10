import assert from 'node:assert/strict';
import test from 'node:test';

import { repair } from '../src/server/memory-lint.ts';
import { emptyTree, type Entry, type Tree } from '../src/server/memory-tree.ts';
import { learnableText, reflectInstructions } from '../src/server/memory-learning.ts';

const old = '2026-01-01T00:00:00.000Z';
const now = new Date('2026-06-01T00:00:00.000Z');
const source = { id: '00000000-0000-0000-0000-000000000001', at: old };

const note = (overrides: Partial<Entry>): Entry =>
  ({
    id: '00000000-0000-0000-0000-000000000002',
    area: 'about',
    slug: 'note',
    text: 'Ran a half marathon in Cairo.',
    origin: 'inferred',
    updated: old,
    sources: [source],
    ...overrides,
  }) as Entry;

const treeOf = (...entries: Entry[]): Tree => ({ ...emptyTree(), entries });

test('an old one-source event goes stale, the same entry stated by the owner does not', () => {
  const stale = note({ slug: 'race', fact: { kind: 'event', entities: [] } });
  const stated = note({
    slug: 'race-stated',
    fact: { kind: 'event', entities: [] },
    origin: 'stated',
  });
  const tree = treeOf(stale, stated);
  assert.equal(repair(tree, now), 1);
  assert.equal(tree.entries.length, 1);
  assert.equal(tree.entries[0]?.slug, 'race-stated');
});

test('an entry with an expiry in the past is archived as expired', () => {
  const tree = treeOf(note({ slug: 'trip', expires: '2026-03-01' }));
  assert.equal(repair(tree, now), 1);
  assert.equal(tree.archive.at(-1)?.reason, 'expired');
});

test('a message that carries an attachment is still learned from', () => {
  assert.ok(!learnableText.includes("attachments='[]'"), 'the attachment filter is gone');
});

test('reflect can set an expiry and skips one-off task details', () => {
  const text = reflectInstructions(false);
  assert.ok(text.includes('"expires":"optional YYYY-MM-DD"'), 'expires is offered');
  assert.ok(text.includes('one-off tasks and their details'), 'one-off tasks are excluded');
  assert.ok(
    text.includes('even when the message does not say it is a correction'),
    'a changed value replaces the old one without the word correction',
  );
});
