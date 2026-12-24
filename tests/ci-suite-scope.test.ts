import assert from 'node:assert/strict';
import test from 'node:test';
import { importersOf, suiteScope } from '../scripts/ci-suite-scope.ts';

// The graph is built once for the file: it walks every source file, and building it per test made
// this file take 41 seconds on a slow disk.
const graph = importersOf(process.cwd());

// These run against this repository's own tree, because the question they answer is what this suite
// would have done with a real diff. A fixture would answer a question about the fixture.

test('a workflow-only change runs no suite at all', () => {
  const verdict = suiteScope(['.github/workflows/gates.yml'], process.cwd(), graph);
  assert.equal(verdict.shard, 'skip');
  assert.equal(verdict.live, 'skip');
  assert.equal(verdict.voice, 'skip');
});

test('a change to a script one test imports runs that test and nothing else', () => {
  const verdict = suiteScope(['scripts/pr-evidence.ts'], process.cwd(), graph);
  assert.equal(verdict.shard, 'files');
  assert.deepEqual(verdict.selected, ['tests/pr-evidence.test.ts']);
});

test('a change under src/shared reaches enough tests to be a full split', () => {
  const verdict = suiteScope(['src/shared/contracts.ts'], process.cwd(), graph);
  assert.equal(verdict.shard, 'run');
  assert.ok(verdict.selected.length > 8, `only ${verdict.selected.length} test files reached`);
});

test('a source file the graph has never seen runs everything', () => {
  const verdict = suiteScope(['src/shared/a-file-that-does-not-exist.ts'], process.cwd(), graph);
  for (const job of ['shard', 'live', 'voice', 'extras'] as const) assert.equal(verdict[job], 'run');
  assert.match(verdict.reason, /not in the import graph/);
});

test('a change to the frame runs the live suite even when no test imports it', () => {
  const verdict = suiteScope(['src/frame/shell.tsx'], process.cwd(), graph);
  assert.equal(verdict.live, 'run');
});

test('a changed test file runs itself', () => {
  const verdict = suiteScope(['tests/pr-evidence.test.ts'], process.cwd(), graph);
  assert.equal(verdict.shard, 'files');
  assert.ok(verdict.selected.includes('tests/pr-evidence.test.ts'));
});

// The arms that are not TS imports. Each one is a file a suite reads and the graph cannot see, and
// each would otherwise be a silent skip of the only suite that could catch it.

test('a fixture the tests read by path runs the database suite', () => {
  const verdict = suiteScope(['tests/fixtures/known.docx'], process.cwd(), graph);
  assert.equal(verdict.shard, 'run');
});

test('a migration nothing imports runs every suite', () => {
  const verdict = suiteScope(['db/migrations/0001-add-column.sql'], process.cwd(), graph);
  for (const job of ['shard', 'live', 'voice', 'extras'] as const) assert.equal(verdict[job], 'run');
  assert.match(verdict.reason, /not a source file and no rule names it/);
});

test('a shell test runs the suite that runs shell tests', () => {
  const verdict = suiteScope(['tests/cli.test.sh'], process.cwd(), graph);
  assert.equal(verdict.extras, 'run');
});

test('the lockfile runs every suite', () => {
  const verdict = suiteScope(['pnpm-lock.yaml'], process.cwd(), graph);
  for (const job of ['shard', 'live', 'voice', 'extras'] as const) assert.equal(verdict[job], 'run');
});

test('a stylesheet the browser loads runs the live suite', () => {
  const verdict = suiteScope(['public/app.css'], process.cwd(), graph);
  assert.equal(verdict.live, 'run');
});
