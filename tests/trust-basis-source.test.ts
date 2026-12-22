import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

/*
 * The decision eval loads this file's source, transpiles it to CommonJS and runs it in a bare
 * context that has no module loader. An import in it becomes a require the context cannot answer,
 * and the run reports a rejected revision instead of a reason. This keeps the file loadable.
 */
const source = readFileSync(new URL('../src/server/trust-basis.ts', import.meta.url), 'utf8');

test('the basis source has no runtime import', () => {
  const imports = source
    .split('\n')
    // `import type` is erased by the transpiler, so it never becomes a require.
    .filter((line) => /^\s*(import|export\s+\*\s+from|export\s+\{[^}]*\}\s+from)\b/.test(line))
    .filter((line) => !/^\s*import\s+type\b/.test(line));
  assert.deepEqual(imports, []);
  assert.doesNotMatch(source, /\brequire\s*\(/);
});

test('the basis source still exports what the eval and the server use', () => {
  for (const name of ['evaluateTrustBasis', 'validTrustSources', 'trustResponseSchema'])
    assert.match(source, new RegExp(`export (function|const) ${name}\\b`));
});

test('the eval gives the basis source a require and keeps the cause in its error', () => {
  // Pinned by source because the eval loader needs the whole server to run. Without these two
  // lines a load failure reads "Unsupported Trust basis validator revision" and nothing else.
  const evalSource = readFileSync(new URL('../evals/src/decisions.ts', import.meta.url), 'utf8');
  assert.match(evalSource, /runInNewContext\(compiled, \{ exports, require: noImports \}/);
  assert.match(evalSource, /Unsupported Trust basis validator revision\$\{why\}/);
});
