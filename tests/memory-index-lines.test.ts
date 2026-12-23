import assert from 'node:assert/strict';
import test from 'node:test';

import { indexLines } from '../src/server/memory-tree.ts';
import type { Tree } from '../src/server/memory-tree.ts';

const note = (index: number) => ({
  area: 'about' as const,
  slug: `note-${String(index).padStart(3, '0')}`,
  text: `The owner keeps note number ${index} about a project, a place and a habit they repeat`,
  origin: 'stated' as const,
  updated: '2026-12-09T00:00:00.000Z',
  sources: ['00000000-0000-4000-8000-000000000000'],
});

const tree = (count: number): Tree => ({
  enabled: true,
  sensitive: false,
  reflected: null,
  generation: 1,
  retries: 0,
  entries: Array.from({ length: count }, (_, index) => note(index)),
  archive: [],
  skills: [],
});

/** The line the owner context carried before this change: the note's whole text. */
const oldLength = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const entry = note(index);
    return `${entry.area}/${entry.slug}: ${entry.text}`;
  }).join('\n').length;

test('a 200 note index costs at most 20 lines of 30 characters plus one overflow line', () => {
  const lines = indexLines(tree(200));
  assert.equal(lines.length, 21, `lines ${lines.length}`);
  for (const line of lines.slice(0, 20))
    assert.ok(line.length <= 30, `${line.length} characters: ${line}`);
  assert.match(lines[20], /^\+\d+ more, use search$/);
  assert.equal(lines[20], '+180 more, use search');
});

test('a 15 note index stays whole and adds no overflow line', () => {
  const lines = indexLines(tree(15));
  assert.equal(lines.length, 15);
  assert.ok(lines.every((line) => line.length <= 30));
});

test('a tentative note keeps a marker once the cap drops the word', () => {
  const one = tree(1);
  one.entries[0] = { ...one.entries[0], origin: 'inferred' };
  const lines = indexLines(one, { tentative: true });
  assert.equal(lines.length, 1);
  assert.ok(lines[0].endsWith('?'), lines[0]);
  assert.ok(lines[0].length <= 30, `${lines[0].length} characters`);
});

const noteIn = (area: Tree['entries'][number]['area'], index: number) => ({
  ...note(index),
  area,
  slug: `${area}-${String(index).padStart(3, '0')}`,
});

const treeOf = (entries: Tree['entries']): Tree => ({ ...tree(0), entries });

test('a lesson survives a long list of facts, because the correction is what stops the repeat', () => {
  const facts = Array.from({ length: 24 }, (_, index) => noteIn('about', index));
  const lesson = noteIn('lessons', 0);
  lesson.text = 'Never send an invoice from the personal email';
  const lines = indexLines(treeOf([...facts, lesson]));
  assert.ok(
    lines.some((line) => line.startsWith('lessons/')),
    `the lesson is missing from the index: ${lines.join(' | ')}`,
  );
  assert.equal(lines.length, 21);
});

test('every area with notes keeps a row, whatever the other areas hold', () => {
  const entries = [
    ...Array.from({ length: 40 }, (_, index) => noteIn('about', index)),
    noteIn('preferences', 0),
    noteIn('people', 0),
    noteIn('routines', 0),
    noteIn('lessons', 0),
  ];
  const lines = indexLines(treeOf(entries));
  for (const area of ['about', 'preferences', 'people', 'routines', 'lessons'])
    assert.ok(
      lines.some((line) => line.startsWith(`${area}/`)),
      `${area} has no row: ${lines.join(' | ')}`,
    );
  assert.equal(lines.length, 21);
  assert.equal(lines[20], '+24 more, use search');
});

test('the index is smaller than the note text it replaces', () => {
  for (const count of [30, 200]) {
    const after = indexLines(tree(count)).join('\n').length;
    const before = oldLength(count);
    assert.ok(after < before / 2, `${count} notes: ${after} is not under half of ${before}`);
    console.log(`${count} notes: ${before} before, ${after} after`);
  }
});
