import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// @ts-expect-error the gate is plain .mjs with no declarations; the tests below pin its shape.
import { compare, escaped, scan } from '../scripts/old-name-escaped.mjs';

/*
 * This gate exists for one shape the ceiling cannot see: an escape that renders as whitespace in
 * front of the word, so the source gives it no boundary to count. These tests pin the shape and the
 * decision, not this repository's count, which is supposed to change.
 */

const measured = (paths: string[]) => ({
  occurrences: paths.map((path) => ({ path, line: 1 })),
  count: paths.length,
});

test('counts the word when an escape puts the whitespace in front of it', () => {
  for (const sample of ['\\nNod', '\\tnod', '\\rNOD', 'text\\nNod starts'])
    assert.equal(escaped(sample), 1, sample);
});

// The two samples that must not match are assembled, so this file does not hold the name it tests.
const word = ['N', 'o', 'd'].join('');

test('leaves the shapes the ceiling counts, and a path that only looks like an escape', () => {
  for (const sample of [` ${word}`, word, 'Node.js', `x${word}`, 'C:\\Node\\bin'])
    assert.equal(escaped(sample), 0, sample);
});

test('refuses growth and an unlisted file, and tolerates a file that fell', () => {
  const allowed = new Map([['a.ts', { path: 'a.ts', count: 2, reason: 'test' }]]);
  assert.equal(compare(measured(['a.ts', 'a.ts']), allowed).raised.length, 0);
  assert.equal(compare(measured(['a.ts', 'a.ts', 'a.ts']), allowed).raised.length, 1);
  assert.equal(compare(measured(['b.ts']), allowed).raised.length, 1);
  assert.equal(compare(measured([]), allowed).stale.length, 1);
  // The allowlist's own text never counts: an entry whose reason spells the paths it allows must not
  // raise the ceiling it is arguing for.
  assert.equal(compare(measured(['scripts/old-name-allowlist.json']), allowed).raised.length, 0);
});

test('a scan finds the shape in a throwaway repository and skips the rule files', () => {
  const root = mkdtempSync(join(tmpdir(), 'escaped-scan-'));
  writeFileSync(join(root, 'message.mjs'), "console.log('\\nNod is starting');\n");
  writeFileSync(join(root, 'plain.mjs'), "console.log('Node.js is starting');\n");
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  const found = scan({ root });
  assert.deepEqual(
    found.occurrences.map((item: { path: string; line: number }) => [item.path, item.line]),
    [['message.mjs', 1]],
  );
});
