import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { resolve } from 'node:path';

/*
 * The list of behaviours mute is judged by is docs/capabilities/behavior.md, and catalog.json
 * carries one row per item. This test is the thing that makes the list mean something: an item is
 * either proven by a test that exists in this repository, or it is planned and says out loud why
 * it is not proven yet. A row with neither fails here, which is the point.
 */
const root = resolve(import.meta.dirname, '..');
const spec = await readFile(resolve(root, 'docs/capabilities/behavior.md'), 'utf8');
const catalog = JSON.parse(
  await readFile(resolve(root, 'docs/capabilities/catalog.json'), 'utf8'),
) as {
  capabilities: {
    item?: number;
    name: string;
    status: string;
    test?: string;
    measurement?: string;
    spec?: string;
    reason?: string;
  }[];
};
const rows = catalog.capabilities.filter((row) => row.spec === 'behavior.md');
const sections = [...spec.matchAll(/^### (\d+)\. (.+)$/gm)].map((match) => ({
  item: Number(match[1]),
  title: match[2].trim(),
}));
const testFiles = await readdir(resolve(root, 'tests'));

test('every behaviour is one section in the spec and one row in the catalog', () => {
  assert.equal(rows.length, 12, 'the catalog does not carry twelve behaviour rows');
  assert.equal(sections.length, 12, 'the spec does not carry twelve behaviour sections');
  const items = new Set<number>();
  for (const row of rows) {
    assert.ok(Number.isInteger(row.item), `${row.name} has no item number`);
    assert.equal(items.has(row.item as number), false, `duplicate item ${row.item}`);
    items.add(row.item as number);
    const section = sections.find((candidate) => candidate.item === row.item);
    assert.ok(section, `${row.name} has no section in behavior.md`);
    const expected = `Behaviour: ${section!.title.charAt(0).toLowerCase()}${section!.title.slice(1)}`;
    assert.equal(
      row.name,
      expected,
      `row ${row.item} and section ${section!.item} (${section!.title}) are not the same behaviour`,
    );
  }
});

test('a behaviour is either proven by a test in this repository or planned with a reason', () => {
  for (const row of rows) {
    assert.ok(['working', 'partial', 'planned'].includes(row.status), `${row.name}: bad status`);
    if (row.status === 'working') {
      const tokens = String(row.test ?? '')
        .split(',')
        .map((token) => token.trim())
        .filter(Boolean);
      assert.ok(tokens.length > 0, `${row.name} is working with no test`);
      for (const token of tokens)
        assert.ok(
          testFiles.some((file) => file.startsWith(token) && file.endsWith('.test.ts')),
          `${row.name} names a test that does not exist: ${token}`,
        );
      assert.ok(
        !(row.measurement ?? '').toLowerCase().startsWith('unverified'),
        `${row.name} is working and still says it is unverified`,
      );
      continue;
    }
    assert.ok(
      (row.reason ?? '').trim().length > 20,
      `${row.name} is ${row.status} with no written reason`,
    );
  }
});

test('the measurement line counts what the list actually holds', () => {
  const measurement = spec.split('## Measurement')[1] ?? '';
  const total = /(\d+) behaviour items/.exec(measurement)?.[1];
  const proven = /(\d+) (?:are|is) proven/.exec(measurement)?.[1];
  assert.equal(Number(total), rows.length, 'the measurement line counts the wrong number of items');
  assert.equal(
    Number(proven),
    rows.filter((row) => row.status === 'working').length,
    'the measurement line claims a different number of proven items than the catalog holds',
  );
});
