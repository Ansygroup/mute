import assert from 'node:assert/strict';
import test from 'node:test';
import { importersOf, suiteScope } from '../scripts/ci-suite-scope.ts';

// The graph is built once for the file: it walks every source file, and building it per test made
// this file take 41 seconds on a slow disk.
const graph = importersOf(process.cwd());

// These run against this repository's own tree, because the question they answer is what this suite
// would have done with a real diff. A fixture would answer a question about the fixture.

test('a workflow-only change runs every suite', () => {
  // The machinery that decides what runs is not covered by any test, so a change to it is made
  // expensive and visible rather than free: every suite runs, whatever the file.
  for (const path of ['.github/workflows/gates.yml', '.github/workflows/format.yml']) {
    const verdict = suiteScope([path], process.cwd(), graph);
    for (const job of ['shard', 'live', 'voice', 'extras'] as const)
      assert.equal(verdict[job], 'run', `${path} should run ${job}`);
    assert.match(verdict.reason, /machinery that decides what runs/);
  }
});

test('a change under .github/actions runs no suite', () => {
  // Nothing references it, so it stays inert rather than joining the workflows above.
  const verdict = suiteScope(['.github/actions/thing/action.yml'], process.cwd(), graph);
  for (const job of ['shard', 'live', 'voice', 'extras'] as const)
    assert.equal(verdict[job], 'skip');
});

test("a change to the selector runs the selector's own test", () => {
  // It lived under scripts/, where nothing collects tests, so this change used to skip every job.
  const verdict = suiteScope(['scripts/ci-suite-scope.ts'], process.cwd(), graph);
  assert.equal(verdict.shard, 'files');
  assert.deepEqual(verdict.selected, ['tests/ci-suite-scope.test.ts']);
});

test('a change the eval harness imports runs the extras suite', () => {
  const verdict = suiteScope(['src/runtime/index.ts'], process.cwd(), graph);
  assert.equal(verdict.extras, 'run');
  assert.ok(verdict.selected.some((file) => file.startsWith('evals/tests/')));
});

test('a change to a script runs every test that imports it', () => {
  // pr-evidence.ts is read by two: the gate's own cases, and the writer's, which import it to ask
  // what a body carries. That import is the point - the two have to agree about the block.
  const verdict = suiteScope(['scripts/pr-evidence.ts'], process.cwd(), graph);
  assert.equal(verdict.shard, 'files');
  assert.deepEqual(verdict.selected, [
    'tests/gate-adversarial.test.ts',
    'tests/pr-evidence-body.test.ts',
    'tests/pr-evidence.test.ts',
  ]);
});

test('a change to a component a test drives from a template string reaches that test', () => {
  // tests/browser.test.ts renders chat.tsx, live-line.tsx and step-list.tsx inside String.raw
  // scripts it runs in child processes, so the import statements in those scripts are invisible to
  // the graph. #1346 changed those components, the selector named eight test files and not this one,
  // and the check went green because the file never ran.
  const verdict = suiteScope(['src/web/components/live-line.tsx'], process.cwd(), graph);
  assert.ok(
    verdict.selected.includes('tests/browser.test.ts'),
    `reached ${verdict.selected.length}: ${verdict.selected.join(' ')}`,
  );
});

test('a change under src/shared reaches enough tests to be a full split', () => {
  const verdict = suiteScope(['src/shared/contracts.ts'], process.cwd(), graph);
  assert.equal(verdict.shard, 'run');
  assert.ok(verdict.selected.length > 8, `only ${verdict.selected.length} test files reached`);
});

test('a source file the graph has never seen runs everything', () => {
  const verdict = suiteScope(['src/shared/a-file-that-does-not-exist.ts'], process.cwd(), graph);
  for (const job of ['shard', 'live', 'voice', 'extras'] as const)
    assert.equal(verdict[job], 'run');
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
  for (const job of ['shard', 'live', 'voice', 'extras'] as const)
    assert.equal(verdict[job], 'run');
  assert.match(verdict.reason, /not a source file and no rule names it/);
});

test('a shell test runs the suite that runs shell tests', () => {
  const verdict = suiteScope(['tests/cli.test.sh'], process.cwd(), graph);
  assert.equal(verdict.extras, 'run');
});

test('the lockfile runs every suite', () => {
  const verdict = suiteScope(['pnpm-lock.yaml'], process.cwd(), graph);
  for (const job of ['shard', 'live', 'voice', 'extras'] as const)
    assert.equal(verdict[job], 'run');
});

test('a stylesheet the browser loads runs the live suite', () => {
  const verdict = suiteScope(['public/app.css'], process.cwd(), graph);
  assert.equal(verdict.live, 'run');
});
