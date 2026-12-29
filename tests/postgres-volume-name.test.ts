import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The Postgres volume name is the one old-name string that is kept on purpose.
//
// It is the source of the mount in `docker run`, so a rename on one side and not the other does not
// fail: docker creates a volume that does not exist, empty, and Mute opens on a fresh database with
// no error and no crash. The owner's history is the cost, and the decision on 24 December was that
// the volume name stays literally `nod-postgres-<identity>` so an existing install finds the
// database it already has. This test holds that decision in the tree instead of in a todo.
//
// Two files build the string three times, and the Windows check builds it by hand rather than
// importing computerNames - that is the site most likely to drift, because nothing makes it agree
// with the other two.

const literal = 'nod-postgres-${identity}';
const pattern = /nod-postgres-\$\{identity\}/g;

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const sites = [
  {
    path: 'desktop/runtime/index.mjs',
    expected: 2,
    what: 'the container name and the mount source',
  },
  {
    path: 'desktop/scripts/check-windows.mjs',
    expected: 1,
    what: 'the hand-built mount source in the Windows check, built here and not imported',
  },
];

test('the Postgres volume keeps the name an existing install already has', () => {
  const seen: { where: string; value: string }[] = [];
  for (const site of sites) {
    const text = read(site.path);
    const found: { where: string; value: string }[] = [];
    text.split('\n').forEach((line, index) => {
      for (const match of line.matchAll(pattern))
        found.push({ where: `${site.path}:${index + 1} (${site.what})`, value: match[0] });
    });
    assert.equal(
      found.length,
      site.expected,
      `${site.path} holds ${found.length} of the volume literal where it must hold ${site.expected}: ${JSON.stringify(found.map((entry) => entry.where))}`,
    );
    seen.push(...found);
  }
  const distinct = [...new Set(seen.map((entry) => entry.value))];
  assert.deepEqual(
    distinct,
    [literal],
    'the volume name differs between sites, which mounts an empty database instead of the one an install already has:\n' +
      seen.map((entry) => `  ${entry.value}  at ${entry.where}`).join('\n'),
  );
});
