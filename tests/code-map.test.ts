import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildCodeMap, estimateTokens, rankFiles } from '../src/server/code-map.ts';

const file = (path: string, size = 350) => ({ path, size });
const exported = (path: string, name: string) => ({
  path,
  name,
  kind: 'function',
  exported: true,
});
const imports = (fromPath: string, toPath: string) => ({
  kind: 'imports',
  fromPath,
  toPath,
});

describe('code map', () => {
  test('ranks a file by how many files import it', () => {
    const ranked = rankFiles({
      files: [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')],
      symbols: [exported('src/b.ts', 'one')],
      edges: [imports('src/a.ts', 'src/b.ts'), imports('src/c.ts', 'src/b.ts')],
    });
    assert.equal(ranked[0].path, 'src/b.ts');
    assert.equal(ranked[0].importedBy, 2);
  });

  test('a test file ranks below source that exports less', () => {
    // The test file exports twice as much, so only the test penalty can put the source first.
    const ranked = rankFiles({
      files: [file('src/x.ts'), file('tests/x.test.ts')],
      symbols: [
        exported('src/x.ts', 'one'),
        exported('tests/x.test.ts', 'one'),
        exported('tests/x.test.ts', 'two'),
      ],
      edges: [],
    });
    assert.equal(ranked[0].path, 'src/x.ts');
  });

  test('the map stays inside its token budget and counts what it left out', () => {
    const files = Array.from({ length: 400 }, (_, index) => file(`src/f${index}.ts`));
    const map = buildCodeMap({ files, symbols: [], edges: [] }, { budget: 200 });
    assert.ok(map.tokens <= 200, `map is ${map.tokens} tokens`);
    assert.ok(map.files > 0 && map.files < files.length);
    assert.equal(map.omitted, files.length - map.files);
    assert.equal(map.tokens, estimateTokens(map.text));
  });

  test('a focused path is named first even when nothing imports it', () => {
    const map = buildCodeMap(
      {
        files: [file('src/hot.ts'), file('src/cold.ts'), file('src/focus.ts')],
        symbols: [
          exported('src/hot.ts', 'a'),
          exported('src/hot.ts', 'b'),
          exported('src/hot.ts', 'c'),
          exported('src/hot.ts', 'd'),
        ],
        edges: [imports('src/cold.ts', 'src/hot.ts')],
      },
      { budget: 2_000, focus: ['src/focus.ts'] },
    );
    assert.match(map.text.split('\n')[0], /^src\/focus\.ts/);
  });

  test('an empty graph is an empty map, not an error', () => {
    const map = buildCodeMap({ files: [], symbols: [], edges: [] }, { budget: 2_000 });
    assert.equal(map.text, '');
    assert.equal(map.tokens, 0);
    assert.equal(map.files, 0);
    assert.equal(map.totalTokens, 0);
  });

  test('symbols per line are capped', () => {
    const map = buildCodeMap(
      {
        files: [file('src/many.ts')],
        symbols: ['a', 'b', 'c', 'd', 'e'].map((name) => exported('src/many.ts', name)),
        edges: [],
      },
      { budget: 2_000, symbolsPerFile: 2 },
    );
    assert.equal(map.text.split('\n')[0], 'src/many.ts  ←0  a,b');
  });

  test('totalTokens is what reading every file would cost', () => {
    const map = buildCodeMap(
      { files: [file('src/a.ts', 350), file('src/b.ts', 700)], symbols: [], edges: [] },
      { budget: 2_000 },
    );
    assert.equal(map.totalTokens, 100 + 200);
  });
});
