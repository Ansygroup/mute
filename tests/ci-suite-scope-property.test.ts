import assert from 'node:assert/strict';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { importersOf, suiteScope } from '../scripts/ci-suite-scope.ts';

// The property the merge gate is trusted on, asked of every file rather than of a list of paths
// somebody chose.
//
// `check` sanctions a skipped shard only when `scripts/ci-suite-scope.ts` says nothing reaches the
// change, and the only trace of that decision in a whole run is a `::notice::` reading "not
// reached". So a lost import edge is a green that cannot fail for the reason it is named after, the
// same shape as the receipt assertion that could only ever fire on random hex and the artifact
// nobody could read. `ci-suite-scope.test.ts` pins the paths that have already gone wrong; this
// asks the question of every file in the tree, including the ones nobody has touched - which a
// replay over history can never do, because history only contains the files that happened to change.

const root = process.cwd();
const graph = importersOf(root);
const rel = (file: string) => relative(root, file).split(sep).join('/');
const isTest = (path: string) =>
  (path.startsWith('tests/') && path.endsWith('.test.ts')) ||
  /^evals\/tests\/.*\.test\.ts$/.test(path);

/** Every direct edge from a test file to a source file under `src/`. */
function testToSourceEdges(): Array<{ file: string; test: string }> {
  const edges: Array<{ file: string; test: string }> = [];
  for (const [target, importers] of graph) {
    const file = rel(target);
    if (!file.startsWith('src/')) continue;
    for (const importer of importers) {
      const from = rel(importer);
      if (isTest(from)) edges.push({ file, test: from });
    }
  }
  return edges;
}

test('a source file a test imports directly never classifies as reaching no test', () => {
  const edges = testToSourceEdges();
  // A property that passes on an empty set is indistinguishable from one that passes on a full
  // one. If the graph stops seeing test imports at all - a parser regression, a directory that
  // stopped being walked - this is the line that says so rather than a silent green.
  assert.ok(
    edges.length > 50,
    `the graph found only ${edges.length} test-to-source edges, so this test would pass on nothing`,
  );
  const wrong: string[] = [];
  for (const { file, test: testFile } of edges) {
    const verdict = suiteScope([file], root, graph);
    if (verdict.shard === 'skip' || !verdict.selected.includes(testFile))
      wrong.push(
        `${file} is imported by ${testFile}, but the selector said ${verdict.shard} and reached ${verdict.selected.length} test file(s)`,
      );
  }
  assert.deepEqual(
    wrong,
    [],
    `${wrong.length} of ${edges.length} test-to-source edges are not reached by the selector:\n${wrong.join('\n')}`,
  );
});

test('the property bites: the same file skips until the edge exists', () => {
  // The negative. Without it, the case above passes just as well when the selector reaches
  // everything for some other reason, and a property that cannot fail for its own reason is the
  // defect this file exists to catch.
  //
  // One source file that is imported by something but reached by no test: the selector must skip
  // it. Adding a single test importer to a copy of the graph must flip it, and the flipped verdict
  // must name that test. Nothing on disk changes.
  const lonely = [...graph.keys()]
    .map((target) => rel(target))
    .filter((file) => file.startsWith('src/'))
    .find((file) => suiteScope([file], root, graph).shard === 'skip');
  assert.ok(
    lonely,
    'no source file is unreachable from every test, so this negative has nothing to mutate and the property above is untested',
  );
  const before = suiteScope([lonely as string], root, graph);
  assert.equal(before.shard, 'skip', `${lonely} was expected to skip and said ${before.shard}`);

  const witness = 'tests/ci-suite-scope.test.ts';
  const mutated = new Map([...graph].map(([key, value]) => [key, new Set(value)] as const));
  const target = resolve(root, lonely as string);
  mutated.get(target)?.add(resolve(root, witness));
  const after = suiteScope([lonely as string], root, mutated);
  assert.equal(
    after.shard,
    'files',
    `with one test importing ${lonely} the selector still said ${after.shard}`,
  );
  assert.ok(
    after.selected.includes(witness),
    `with one test importing ${lonely} the selector reached ${after.selected.join(' ') || 'nothing'}`,
  );
});
