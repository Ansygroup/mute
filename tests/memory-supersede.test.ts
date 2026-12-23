import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOps, subjectKey } from '../src/server/memory-ops.ts';
import { emptyTree, pathOf } from '../src/server/memory-tree.ts';

const now = '2026-12-19T21:00:00.000Z';

function save(
  tree: ReturnType<typeof emptyTree>,
  text: string,
  id: string,
  origin: 'stated' | 'inferred' = 'stated',
) {
  return applyOps(
    tree,
    [{ op: 'add', area: 'about', slug: text, text, m: [1], sensitive: false }],
    [{ id, text }],
    now,
    origin,
  );
}

test('a contradicted note is superseded, not duplicated', () => {
  const tree = emptyTree();
  save(tree, 'Delivery address: 12 Nile Street, Giza', 'm1');
  const first = tree.entries.map(pathOf);
  const second = save(tree, 'Delivery address: 14 Nile Street, Giza', 'm2');

  assert.equal(tree.entries.length, 1, 'the index holds one current note');
  assert.equal(pathOf(tree.entries[0]), first[0], 'the replacement keeps the address it replaces');
  assert.equal(tree.entries[0].text, 'Delivery address: 14 Nile Street, Giza');
  assert.equal(tree.archive.length, 1, 'the old text is kept in the archive');
  assert.equal(tree.archive[0].reason, 'superseded');
  assert.equal(tree.archive[0].by, first[0], 'the archive points at its replacement');
  assert.deepEqual(
    second.applied.map((entry) => entry.operation),
    ['archive', 'save'],
  );
});

test('a note about a different subject is added, not archived', () => {
  const tree = emptyTree();
  save(tree, 'Delivery address: 12 Nile Street, Giza', 'm1');
  save(tree, 'Sign-off: Ansy', 'm2');

  assert.equal(tree.entries.length, 2);
  assert.equal(tree.archive.length, 0);
});

test('what the owner stated is not superseded by something inferred', () => {
  const tree = emptyTree();
  save(tree, 'Delivery address: 12 Nile Street, Giza', 'm1', 'stated');
  save(tree, 'Delivery address: 14 Nile Street, Giza', 'm2', 'inferred');

  assert.equal(tree.entries.length, 1, 'the inferred note is refused, not archived over');
  assert.equal(tree.entries[0].text, 'Delivery address: 12 Nile Street, Giza');
  assert.equal(tree.archive.length, 0);
});

test('the same text still merges its evidence instead of archiving a version', () => {
  const tree = emptyTree();
  save(tree, 'Delivery address: 12 Nile Street, Giza', 'm1');
  save(tree, 'Delivery address: 12 Nile Street, Giza', 'm2');

  assert.equal(tree.entries.length, 1);
  assert.deepEqual(tree.entries[0].sources, ['m1', 'm2']);
  assert.equal(tree.archive.length, 0);
});

test('a subject key needs two words, so a single topic never supersedes', () => {
  assert.equal(subjectKey('Cairo'), 'cairo');
  const tree = emptyTree();
  save(tree, 'Cairo', 'm1');
  save(tree, 'Cairo traffic is heavy', 'm2');
  assert.equal(tree.entries.length, 2);
});
