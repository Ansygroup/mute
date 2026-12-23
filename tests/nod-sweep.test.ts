import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// @ts-expect-error the counter is plain .mjs with no declarations; the tests below pin its shape.
import { actionNameSource, count, measure } from '../scripts/nod-sweep.mjs';

/*
 * The count is a ceiling now, so these tests pin the rule and not the number. A ceiling whose
 * pattern drifted because someone tidied it is worse than no ceiling at all: the build would keep
 * passing while the thing it was supposed to watch walked past it.
 *
 * Nothing here reads this repository's own tree. The tree is the thing that is supposed to change,
 * so a test that asserted its count would fail on every good commit.
 */

test('counts occurrences, not lines and not files', () => {
  assert.equal(count('Nod and nod\nNOD\n'), 3);
});

test('recognises the four shapes and the bare word', () => {
  for (const sample of ['n8n-io/nod', 'nod.n8n.io', 'io.n8n.nod', 'NOD_schedule_create', 'Nod']) {
    assert.equal(count(sample), 1, sample);
  }
});

test('leaves Node.js and camelCase uses alone', () => {
  assert.equal(count('node nodes NodeFilter NODE_ENV nodePath nodHome isNod'), 0);
});

test('a lowercase identifier is counted, but not as an action name', () => {
  assert.equal(count('nod_thing'), 1);
  assert.equal(count('nod_thing', actionNameSource, 'g'), 0);
  assert.equal(count('NOD_thing', actionNameSource, 'g'), 1);
});

test('measures a tree by the same rule, and by the same answer twice', () => {
  const root = mkdtempSync(join(tmpdir(), 'nod-sweep-'));
  writeFileSync(join(root, 'README.md'), 'Nod is upstream. See nod.n8n.io.\n');
  writeFileSync(join(root, 'app.ts'), 'const a = NOD_schedule_create;\nconst b = Nod;\n');
  writeFileSync(join(root, 'copy.md'), 'Nod, nod, nod.\n');
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts/nod-sweep.mjs'), '// Nod, nod. The rule names the old name.\n');
  writeFileSync(
    join(root, 'clip.mp4'),
    Buffer.concat([Buffer.from('Nod Nod'), Buffer.from([0]), Buffer.from('Nod')]),
  );
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });

  const measured = measure({ root });
  assert.equal(measured.count, 7);
  assert.equal(measured.occurrences.length, measured.count);
  assert.equal(measured.files, 3);
  assert.equal(measured.required, 2);
  assert.equal(measured.actionNames, 1);
  assert.equal(measured.movable, 4);
  assert.equal(measured.required + measured.actionNames + measured.movable, measured.count);
  assert.deepEqual(
    measured.occurrences.map(({ path, line }: { path: string; line: number }) => ({ path, line })),
    [
      { path: 'README.md', line: 1 },
      { path: 'README.md', line: 1 },
      { path: 'app.ts', line: 1 },
      { path: 'app.ts', line: 2 },
      { path: 'copy.md', line: 1 },
      { path: 'copy.md', line: 1 },
      { path: 'copy.md', line: 1 },
    ],
  );
  assert.deepEqual(measured.byDirectory, [{ path: '.', occurrences: 7, files: 3 }]);
  assert.deepEqual(measure({ root }), measured);
});

test('a tree with no tracked files fails instead of reporting zero', () => {
  const root = mkdtempSync(join(tmpdir(), 'nod-sweep-empty-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  assert.throws(() => measure({ root }), /no tracked files/);
});
