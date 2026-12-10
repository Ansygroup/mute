import assert from 'node:assert/strict';
import test from 'node:test';
import { compactSkillCatalog } from '../src/runtime/skill-sections.ts';

// Measured 2026-12-09: `skills list` returned 59,597 characters on a request whose budget is
// 16,000, so the guard cut it and the model asked again every 45 seconds for eight rounds.
const longDescription = (index: number) =>
  `Guide ${index} explains a procedure in detail. ${'It also covers an edge case at length. '.repeat(20)}`;

const catalog = Array.from({ length: 100 }, (_, index) => ({
  name: `skill_${index}`,
  description: longDescription(index),
}));

test('the skill list is an index, not the guides themselves', () => {
  const compact = compactSkillCatalog(catalog);
  const size = JSON.stringify(compact).length;
  assert.equal(compact.length, catalog.length);
  assert.ok(size < 20_000, `${size} characters`);
  assert.ok(size < JSON.stringify(catalog).length / 3);
});

test('every listed skill keeps its name and one line of description', () => {
  const compact = compactSkillCatalog(catalog);
  assert.deepEqual(
    compact.map((entry) => entry.name),
    catalog.map((entry) => entry.name),
  );
  for (const entry of compact) assert.ok(entry.description.length <= 121, entry.description);
  assert.equal(compact[0]!.description, 'Guide 0 explains a procedure in detail.');
});

test('a short description is left as it is', () => {
  const short = [{ name: 'short', description: 'Says what it does.' }];
  assert.deepEqual(compactSkillCatalog(short), short);
});
