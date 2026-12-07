import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import pg from 'pg';
import {
  buildFileGraph,
  checkPath,
  checkProject,
  checkRoot,
  createCodeGraph,
  isTestPath,
  reachRows,
  resolveSpecifier,
  weakest,
  type CodeGraphParsedFile,
} from '../src/server/code-graph.ts';
import { useCodeGraph, type CodeGraphToolDependencies } from '../src/server/code-graph-tool.ts';
import { typescriptCodeGraphParser } from '../src/providers/typescript/code-graph-parser.ts';
import type { WorkspaceFileEntry } from '../src/ports/computer.ts';

function hash(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function source(
  path: string,
  shape: Partial<CodeGraphParsedFile> = {},
  version = 'v1',
): CodeGraphParsedFile {
  return {
    path,
    sha256: hash(`${path}:${version}`),
    size: 100,
    language: 'typescript',
    status: 'parsed',
    ...shape,
  };
}

function listed(files: CodeGraphParsedFile[]) {
  return files.map((file) => ({ path: file.path, sha256: file.sha256, size: file.size }));
}

function statusOf(error: unknown) {
  return (error as { statusCode?: unknown }).statusCode;
}

const app = [
  source('src/util.ts', {
    symbols: [{ name: 'formatPrice', kind: 'function', lineStart: 1, lineEnd: 3, exported: true }],
  }),
  source('src/cart.ts', {
    symbols: [{ name: 'cartTotal', kind: 'function', lineStart: 2, lineEnd: 9, exported: true }],
    imports: [{ specifier: './util.js', names: ['formatPrice'] }, { specifier: 'left-pad' }],
    calls: [{ name: 'formatPrice', fromSymbol: 'cartTotal' }],
  }),
  source('src/checkout/index.ts', {
    symbols: [{ name: 'checkout', kind: 'function', lineStart: 1, lineEnd: 20, exported: true }],
    imports: [{ specifier: '../cart', names: [{ imported: 'cartTotal', local: 'total' }] }],
    calls: [{ name: 'total', fromSymbol: 'checkout' }],
  }),
  source('src/page.tsx', {
    symbols: [{ name: 'Page', kind: 'function', lineStart: 1, lineEnd: 5, exported: true }],
    imports: [{ specifier: './checkout', names: ['checkout'] }],
    calls: [{ name: 'checkout', fromSymbol: 'Page' }],
  }),
  source('tests/cart.test.ts', {
    imports: [{ specifier: '../src/cart.ts', names: ['cartTotal'] }, { specifier: 'node:test' }],
    calls: [{ name: 'cartTotal', fromSymbol: null }],
  }),
  source('scripts/build.py', { language: 'python', status: 'unparsed' }),
];

describe('code graph helpers', () => {
  test('validates project keys, roots and paths with status 400', () => {
    assert.equal(checkProject('shop-site'), 'shop-site');
    assert.equal(checkRoot('repo'), 'repo');
    assert.equal(checkRoot('work/repo'), 'work/repo');
    assert.equal(checkPath('src/a.ts'), 'src/a.ts');
    for (const bad of ['Bad Key', '-lead', `a${'b'.repeat(63)}`, ''])
      assert.throws(
        () => checkProject(bad),
        (error) => statusOf(error) === 400,
      );
    for (const bad of [
      '',
      '/repo',
      '../repo',
      'a/../b',
      'a/./b',
      '.',
      'a//b',
      'a\\b',
      'a/',
      'x'.repeat(513),
    ])
      assert.throws(
        () => checkRoot(bad),
        (error) => statusOf(error) === 400,
      );
    assert.throws(
      () => checkPath(`a\0b`),
      (error) => statusOf(error) === 400,
    );
    assert.throws(
      () => checkPath(42),
      (error) => statusOf(error) === 400,
    );
  });

  test('resolves relative specifiers with extension and index rules', () => {
    const indexed = new Set([
      'src/a.ts',
      'src/b.tsx',
      'src/c.js',
      'src/d/index.ts',
      'src/e.mts',
      'src/f.ts',
      'src/f.js',
      'lib/g.cjs',
    ]);
    assert.deepEqual(resolveSpecifier('src/x.ts', './a', indexed), {
      kind: 'file',
      path: 'src/a.ts',
      provenance: 'extracted',
    });
    assert.equal(
      (resolveSpecifier('src/x.ts', './a.js', indexed) as { path: string }).path,
      'src/a.ts',
    );
    assert.equal(
      (resolveSpecifier('src/x.ts', './b', indexed) as { path: string }).path,
      'src/b.tsx',
    );
    assert.equal(
      (resolveSpecifier('src/x.ts', './c.js', indexed) as { path: string }).path,
      'src/c.js',
    );
    assert.equal(
      (resolveSpecifier('src/x.ts', './d', indexed) as { path: string }).path,
      'src/d/index.ts',
    );
    assert.equal(
      (resolveSpecifier('src/x.ts', './e.mjs', indexed) as { path: string }).path,
      'src/e.mts',
    );
    assert.equal(
      (resolveSpecifier('src/deep/x.ts', '../../lib/g.cjs', indexed) as { path: string }).path,
      'lib/g.cjs',
    );
    assert.deepEqual(resolveSpecifier('src/x.ts', './f', indexed), {
      kind: 'file',
      path: 'src/f.ts',
      provenance: 'inferred',
    });
    assert.deepEqual(resolveSpecifier('src/x.ts', './f.ts', indexed), {
      kind: 'file',
      path: 'src/f.ts',
      provenance: 'extracted',
    });
    assert.deepEqual(resolveSpecifier('src/x.ts', './missing', indexed), { kind: 'missing' });
    assert.deepEqual(resolveSpecifier('src/x.ts', '../../outside', indexed), { kind: 'missing' });
    assert.deepEqual(resolveSpecifier('src/x.ts', '/etc/passwd', indexed), { kind: 'missing' });
    assert.deepEqual(resolveSpecifier('src/x.ts', 'https://example.test/x.js', indexed), {
      kind: 'missing',
    });
    assert.deepEqual(resolveSpecifier('src/x.ts', 'zod', indexed), {
      kind: 'package',
      name: 'zod',
    });
    assert.deepEqual(resolveSpecifier('src/x.ts', 'node:fs', indexed), {
      kind: 'package',
      name: 'node:fs',
    });
  });

  test('spots test files and combines provenance', () => {
    assert.ok(isTestPath('tests/a.ts'));
    assert.ok(isTestPath('src/__tests__/a.ts'));
    assert.ok(isTestPath('src/a.test.tsx'));
    assert.ok(isTestPath('src/a.spec.mjs'));
    assert.ok(!isTestPath('src/contest.ts'));
    assert.ok(!isTestPath('src/latest/a.ts'));
    assert.equal(weakest('extracted', 'extracted'), 'extracted');
    assert.equal(weakest('extracted', 'inferred'), 'inferred');
  });

  test('builds symbols and honest edges for one file', () => {
    const indexed = new Set(app.map((file) => file.path));
    const cart = buildFileGraph(app[1]!, indexed);
    assert.deepEqual(
      cart.symbols.map((symbol) => symbol.name),
      ['cartTotal'],
    );
    assert.deepEqual(
      cart.edges.map((edge) => [edge.kind, edge.toPath, edge.toName, edge.provenance, edge.reason]),
      [
        ['imports', 'src/util.ts', './util.js', 'extracted', 'relative import'],
        ['imports', null, 'left-pad', 'inferred', 'package import'],
        ['calls', 'src/util.ts', 'formatPrice', 'inferred', 'imported name from ./util.js'],
      ],
    );
    const checkout = buildFileGraph(app[2]!, indexed);
    assert.deepEqual(
      checkout.edges
        .filter((edge) => edge.kind === 'calls')
        .map((edge) => [edge.toPath, edge.toName]),
      [['src/cart.ts', 'cartTotal']],
    );
    const spec = buildFileGraph(app[4]!, indexed);
    assert.deepEqual(
      spec.edges.map((edge) => [edge.kind, edge.toPath, edge.provenance]),
      [
        ['imports', 'src/cart.ts', 'extracted'],
        ['tests', 'src/cart.ts', 'extracted'],
        ['imports', null, 'inferred'],
        ['calls', 'src/cart.ts', 'inferred'],
      ],
    );
    const local = buildFileGraph(
      source('src/self.ts', {
        symbols: [
          { name: 'a', kind: 'function', lineStart: 1, lineEnd: 1 },
          { name: 'b', kind: 'function', lineStart: 2, lineEnd: 2 },
        ],
        calls: [
          { name: 'a', fromSymbol: 'b' },
          { name: 'a', fromSymbol: 'b' },
          { name: 'unknown', fromSymbol: 'b' },
        ],
      }),
      new Set(['src/self.ts']),
    );
    assert.deepEqual(
      local.edges.map((edge) => [edge.kind, edge.toPath, edge.toName, edge.reason]),
      [['calls', 'src/self.ts', 'a', 'same-file name']],
    );
    assert.throws(
      () => buildFileGraph({ ...app[0]!, sha256: 'nope' }, indexed),
      (error) => statusOf(error) === 400,
    );
  });

  test('keeps the shortest and strongest hop path for each reached file', () => {
    const result = reachRows(
      [
        { path: 'a.ts', depth: 0, weakest: 'extracted', via: null },
        { path: 'b.ts', depth: 1, weakest: 'inferred', via: 'a.ts' },
        { path: 'b.ts', depth: 1, weakest: 'extracted', via: 'a.ts' },
        { path: 'c.ts', depth: 2, weakest: 'extracted', via: 'b.ts' },
        { path: 'c.ts', depth: 3, weakest: 'inferred', via: 'd.ts' },
        { path: 'tests/c.test.ts', depth: 3, weakest: 'inferred', via: 'c.ts' },
      ],
      new Set(),
      2,
    );
    assert.deepEqual(result.rows, [
      { path: 'b.ts', depth: 1, hops: ['a.ts', 'b.ts'], provenance: 'extracted', test: false },
      {
        path: 'c.ts',
        depth: 2,
        hops: ['a.ts', 'b.ts', 'c.ts'],
        provenance: 'extracted',
        test: false,
      },
    ]);
    assert.equal(result.truncated, true);
  });
});

const synthetic: Record<string, string> = {
  'src/price.ts': 'export function price(total: number) {\n  return total * 2;\n}\n',
  'src/cart.ts':
    "import { price as cost } from './price.ts';\nexport function cart() {\n  return cost(3);\n}\n",
  'src/page.ts': "import { cart } from './cart.ts';\nexport const page = () => cart();\n",
  'tests/cart.test.ts': "import { cart } from '../src/cart.ts';\ntest('cart', () => cart());\n",
  'notes.md': '# synthetic notes\n',
};

function toolWorkspace(files: Record<string, string>, big: string[] = []) {
  const reads: string[] = [];
  const entries = (): WorkspaceFileEntry[] => [
    ...Object.entries(files).map(([path, text]) => ({
      path,
      size: Buffer.byteLength(text),
      sha256: hash(text),
    })),
    ...big.map((path) => ({ path, size: 900_000, tooLarge: true as const })),
  ];
  return {
    reads,
    workspace: {
      async listFiles(threadId: string, path: string) {
        assert.equal(threadId, 'thread-1');
        assert.equal(path, 'tasks/task-1/repo');
        return { files: entries(), truncated: false };
      },
      async readArtifact(threadId: string, path: string) {
        assert.equal(threadId, 'thread-1');
        reads.push(path);
        const text = files[path.replace('tasks/task-1/repo/', '')];
        if (text === undefined) throw new Error('missing');
        return new TextEncoder().encode(text);
      },
    },
  };
}

function toolGraph() {
  const calls: unknown[][] = [];
  const stored: CodeGraphParsedFile[] = [];
  const graph: CodeGraphToolDependencies['graph'] = {
    status: async (...args) => {
      calls.push(['status', ...args]);
      return stored.length
        ? {
            project: args[0],
            root: args[1],
            threadId: 'thread-1',
            indexedAt: '2026-01-01T00:00:00.000Z',
            fileCount: stored.length,
            files: { parsed: 4, unparsed: 1, failed: 0, tooLarge: 1 },
            symbols: 4,
            edges: 5,
          }
        : undefined;
    },
    plan: async (...args) => {
      calls.push(['plan', ...args]);
      const listedFiles = args[2] as { path: string }[];
      return { changed: listedFiles.map((file) => file.path).sort(), removed: ['old.ts'] };
    },
    replaceFiles: async (project, root, thread, raw, gone) => {
      const files = raw as CodeGraphParsedFile[];
      const removed = gone as string[];
      calls.push(['replaceFiles', project, root, thread, removed]);
      stored.push(...files);
      return {
        replaced: files.length,
        removed: removed.length,
        symbols: 4,
        edges: 5,
        relinked: 0,
        fileCount: files.length,
      };
    },
    symbols: async (...args) => {
      calls.push(['symbols', ...args]);
      return [];
    },
    callers: async (...args) => {
      calls.push(['callers', ...args]);
      return [];
    },
    dependents: async (...args) => {
      calls.push(['dependents', ...args]);
      return [];
    },
    tests: async (...args) => {
      calls.push(['tests', ...args]);
      return [];
    },
    blastRadius: async (...args) => {
      calls.push(['blastRadius', ...args]);
      return {
        depth: (args[2] as { depth?: number }).depth ?? 3,
        rows: [],
        truncated: false,
        unparsed: [],
      };
    },
    map: async (...args) => {
      calls.push(['map', ...args]);
      return {
        text: 'src/cart.ts  ←2  cart',
        tokens: 8,
        files: 1,
        omitted: 0,
        budget: (args[2] as { budget?: number }).budget ?? 2_000,
        totalTokens: 120,
      };
    },
  };
  return { graph, calls, stored };
}

function toolDependencies(
  graph: CodeGraphToolDependencies['graph'],
  workspace: CodeGraphToolDependencies['workspace'],
): CodeGraphToolDependencies {
  return {
    graph,
    parser: typescriptCodeGraphParser(),
    workspace,
    threadId: 'thread-1',
    folder: 'tasks/task-1',
  };
}

test('the code graph tool indexes the task folder and returns data without file bodies', async () => {
  const { graph, calls, stored } = toolGraph();
  const { workspace, reads } = toolWorkspace(synthetic, ['src/huge.ts']);
  const text = String(
    await useCodeGraph(toolDependencies(graph, workspace), 'shop-site', {
      action: 'index',
      root: 'repo',
    }),
  );
  assert.ok(text.startsWith('<untrusted_tool_result source="code graph">'));
  assert.ok(!text.includes('total * 2'));
  assert.deepEqual(reads.sort(), [
    'tasks/task-1/repo/src/cart.ts',
    'tasks/task-1/repo/src/page.ts',
    'tasks/task-1/repo/src/price.ts',
    'tasks/task-1/repo/tests/cart.test.ts',
  ]);
  assert.deepEqual(calls[1], ['replaceFiles', 'shop-site', 'repo', 'thread-1', ['old.ts']]);
  const byPath = new Map(stored.map((file) => [file.path, file]));
  assert.deepEqual(byPath.get('src/cart.ts')!.imports, [
    { specifier: './price.ts', names: [{ imported: 'price', local: 'cost' }] },
  ]);
  assert.deepEqual(byPath.get('src/cart.ts')!.calls, [{ name: 'cost', fromSymbol: 'cart' }]);
  assert.equal(byPath.get('tests/cart.test.ts')!.test, true);
  assert.equal(byPath.get('notes.md')!.status, 'unparsed');
  const huge = byPath.get('src/huge.ts')!;
  assert.equal(huge.status, 'too_large');
  assert.equal(huge.sha256, hash('too_large:900000'));
});

test('the code graph tool refuses what it cannot do and checks its input', async () => {
  const { graph, calls } = toolGraph();
  const { workspace } = toolWorkspace(synthetic);
  const unlisted = toolDependencies(graph, { readArtifact: workspace.readArtifact });
  assert.match(
    String(await useCodeGraph(unlisted, 'shop-site', { action: 'index', root: 'repo' })),
    /cannot list files/,
  );
  const dependencies = toolDependencies(graph, workspace);
  assert.match(
    String(await useCodeGraph(dependencies, 'shop-site', { action: 'stats', root: 'repo' })),
    /Run index/,
  );
  const bad = [
    { action: 'index', root: 'repo', project: 'other-site' },
    { action: 'index', root: '../repo' },
    { action: 'index', root: '/workspace' },
    { action: 'blast_radius', root: 'repo', paths: ['src/a.ts'], depth: 7 },
    { action: 'drop', root: 'repo' },
  ];
  for (const input of bad) await assert.rejects(useCodeGraph(dependencies, 'shop-site', input));
  assert.ok(!calls.some((call) => call.includes('other-site')));
});

test('the code graph tool queries and walks the blast radius for the task project', async () => {
  const { graph, calls } = toolGraph();
  const { workspace } = toolWorkspace(synthetic);
  const dependencies = toolDependencies(graph, workspace);
  await useCodeGraph(dependencies, 'shop-site', { action: 'index', root: 'repo' });
  calls.length = 0;
  await useCodeGraph(dependencies, 'shop-site', { action: 'query', root: 'repo', symbol: 'cart' });
  await useCodeGraph(dependencies, 'shop-site', {
    action: 'query',
    root: 'repo',
    file: 'src/cart.ts',
  });
  const radius = String(
    await useCodeGraph(dependencies, 'shop-site', {
      action: 'blast_radius',
      root: 'repo',
      paths: ['src/price.ts'],
    }),
  );
  assert.ok(radius.includes('"depth":3'));
  await assert.rejects(
    useCodeGraph(dependencies, 'shop-site', { action: 'query', root: 'repo' }),
    /exactly one/,
  );
  assert.deepEqual(
    calls.filter((call) => call[0] !== 'status'),
    [
      ['symbols', 'shop-site', 'repo', 'cart', 50],
      ['callers', 'shop-site', 'repo', 'cart'],
      ['dependents', 'shop-site', 'repo', 'src/cart.ts'],
      ['tests', 'shop-site', 'repo', ['src/cart.ts']],
      ['blastRadius', 'shop-site', 'repo', { paths: ['src/price.ts'] }],
    ],
  );
});

describe('code graph', { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 }, () => {
  async function fixture() {
    const schema = `test_code_graph_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const connect = () => new pg.Pool({ connectionString: url.toString(), max: 4 });
    const pools: pg.Pool[] = [];
    return {
      pool() {
        const pool = connect();
        pools.push(pool);
        return pool;
      },
      async close() {
        await Promise.all(pools.map((pool) => pool.end().catch(() => {})));
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.end();
      },
    };
  }

  test('plans incremental work and stores the indexing thread', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    assert.equal(await graph.status('shop-site', 'repo'), undefined);
    assert.deepEqual(await graph.plan('shop-site', 'repo', listed(app)), {
      changed: app.map((file) => file.path).sort(),
      removed: [],
    });
    const first = await graph.replaceFiles('shop-site', 'repo', 'thread-1', app);
    assert.equal(first.replaced, 6);
    assert.equal(first.fileCount, 6);
    const status = await graph.status('shop-site', 'repo');
    assert.equal(status?.threadId, 'thread-1');
    assert.equal(status?.fileCount, 6);
    assert.deepEqual(status?.files, { parsed: 5, unparsed: 1, failed: 0, tooLarge: 0 });
    assert.equal(status?.symbols, 4);
    assert.ok(!Number.isNaN(Date.parse(status!.indexedAt)));
    assert.deepEqual(await graph.plan('shop-site', 'repo', listed(app)), {
      changed: [],
      removed: [],
    });
    const next = [
      source('src/util.ts', { symbols: app[0]!.symbols }, 'v2'),
      ...app.slice(1).filter((file) => file.path !== 'src/page.tsx'),
    ];
    assert.deepEqual(await graph.plan('shop-site', 'repo', listed(next)), {
      changed: ['src/util.ts'],
      removed: ['src/page.tsx'],
    });
    await graph.replaceFiles('shop-site', 'repo', 'thread-2', [next[0]], ['src/page.tsx']);
    assert.deepEqual(await graph.plan('shop-site', 'repo', listed(next)), {
      changed: [],
      removed: [],
    });
    assert.equal((await graph.status('shop-site', 'repo'))?.threadId, 'thread-2');
    assert.equal((await graph.status('shop-site', 'repo'))?.fileCount, 5);
    await assert.rejects(
      graph.plan('shop-site', 'repo', [...listed(app), listed(app)[0]]),
      (error) => statusOf(error) === 400,
    );
  });

  test('answers symbols, callers, dependents and tests with provenance', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    await graph.replaceFiles('shop-site', 'repo', 'thread-1', app);
    assert.deepEqual(
      (await graph.symbols('shop-site', 'repo', 'total')).map((symbol) => symbol.name),
      ['cartTotal'],
    );
    assert.deepEqual((await graph.symbols('shop-site', 'repo', '%')).length, 0);
    assert.deepEqual(await graph.callers('shop-site', 'repo', 'cartTotal'), [
      {
        path: 'src/checkout/index.ts',
        symbol: 'checkout',
        target: 'src/cart.ts',
        provenance: 'inferred',
        reason: 'imported name from ../cart',
      },
      {
        path: 'tests/cart.test.ts',
        symbol: null,
        target: 'src/cart.ts',
        provenance: 'inferred',
        reason: 'imported name from ../src/cart.ts',
      },
    ]);
    assert.deepEqual(await graph.callers('shop-site', 'repo', 'cartTotal', 'src/util.ts'), []);
    assert.deepEqual(await graph.dependents('shop-site', 'repo', 'src/cart.ts'), [
      { path: 'src/checkout/index.ts', provenance: 'extracted', reason: 'relative import' },
      { path: 'tests/cart.test.ts', provenance: 'extracted', reason: 'relative import' },
    ]);
    assert.deepEqual(await graph.tests('shop-site', 'repo', ['src/cart.ts', 'src/util.ts']), [
      { test: 'tests/cart.test.ts', path: 'src/cart.ts', provenance: 'extracted' },
    ]);
  });

  test('walks the blast radius over reverse edges with hops and weakest provenance', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    await graph.replaceFiles('shop-site', 'repo', 'thread-1', app);
    const radius = await graph.blastRadius('shop-site', 'repo', {
      paths: ['src/util.ts', 'scripts/build.py', 'src/new.ts'],
    });
    assert.equal(radius.depth, 3);
    assert.deepEqual(
      radius.rows.map((row) => [
        row.path,
        row.depth,
        row.hops.join(' > '),
        row.provenance,
        row.test,
      ]),
      [
        ['src/cart.ts', 1, 'src/util.ts > src/cart.ts', 'extracted', false],
        [
          'src/checkout/index.ts',
          2,
          'src/util.ts > src/cart.ts > src/checkout/index.ts',
          'extracted',
          false,
        ],
        [
          'tests/cart.test.ts',
          2,
          'src/util.ts > src/cart.ts > tests/cart.test.ts',
          'extracted',
          true,
        ],
        [
          'src/page.tsx',
          3,
          'src/util.ts > src/cart.ts > src/checkout/index.ts > src/page.tsx',
          'extracted',
          false,
        ],
      ],
    );
    assert.deepEqual(radius.unparsed, [
      { path: 'scripts/build.py', status: 'unparsed' },
      { path: 'src/new.ts', status: 'missing' },
    ]);
    assert.equal(radius.truncated, false);
    const short = await graph.blastRadius('shop-site', 'repo', {
      paths: ['src/util.ts'],
      depth: 1,
    });
    assert.deepEqual(
      short.rows.map((row) => row.path),
      ['src/cart.ts'],
    );
    const bySymbol = await graph.blastRadius('shop-site', 'repo', {
      symbols: ['cartTotal'],
      depth: 2,
    });
    assert.deepEqual(
      bySymbol.rows.map((row) => [row.path, row.depth, row.hops.join(' > '), row.provenance]),
      [
        ['src/checkout/index.ts', 1, 'src/cart.ts > src/checkout/index.ts', 'inferred'],
        ['tests/cart.test.ts', 1, 'src/cart.ts > tests/cart.test.ts', 'inferred'],
        ['src/page.tsx', 2, 'src/cart.ts > src/checkout/index.ts > src/page.tsx', 'inferred'],
      ],
    );
    assert.deepEqual(bySymbol.unparsed, []);
    await assert.rejects(
      graph.blastRadius('shop-site', 'repo', { paths: ['src/util.ts'], depth: 7 }),
      (error) => statusOf(error) === 400,
    );
    await assert.rejects(
      graph.blastRadius('shop-site', 'repo', {}),
      (error) => statusOf(error) === 400,
    );
  });

  test('stops at cycles and caps the result at 200 rows', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    const ring = [
      source('a.ts', { imports: [{ specifier: './b' }] }),
      source('b.ts', { imports: [{ specifier: './a' }] }),
    ];
    await graph.replaceFiles('ring', 'repo', 'thread-1', ring);
    const looped = await graph.blastRadius('ring', 'repo', { paths: ['a.ts'], depth: 6 });
    assert.deepEqual(
      looped.rows.map((row) => [row.path, row.hops]),
      [['b.ts', ['a.ts', 'b.ts']]],
    );
    const fan = [
      source('hub.ts'),
      ...Array.from({ length: 250 }, (_, index) =>
        source(`spoke-${String(index).padStart(3, '0')}.ts`, { imports: [{ specifier: './hub' }] }),
      ),
    ];
    await graph.replaceFiles('fan', 'repo', 'thread-1', fan);
    const wide = await graph.blastRadius('fan', 'repo', { paths: ['hub.ts'] });
    assert.equal(wide.rows.length, 200);
    assert.equal(wide.truncated, true);
    assert.equal(wide.rows[0]?.path, 'spoke-000.ts');
  });

  test('unlinks removed files and relinks imports when a file comes back', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    await graph.replaceFiles('shop-site', 'repo', 'thread-1', app);
    await graph.replaceFiles('shop-site', 'repo', 'thread-1', [], ['src/util.ts']);
    assert.deepEqual(await graph.dependents('shop-site', 'repo', 'src/util.ts'), []);
    assert.deepEqual(await graph.callers('shop-site', 'repo', 'formatPrice'), []);
    assert.deepEqual(await graph.symbols('shop-site', 'repo', 'formatPrice'), []);
    const back = await graph.replaceFiles('shop-site', 'repo', 'thread-1', [app[0]]);
    assert.equal(back.relinked, 1);
    assert.deepEqual(await graph.dependents('shop-site', 'repo', 'src/util.ts'), [
      { path: 'src/cart.ts', provenance: 'extracted', reason: 'relative import' },
    ]);
    assert.deepEqual(
      (await graph.callers('shop-site', 'repo', 'formatPrice')).map((row) => [
        row.path,
        row.target,
      ]),
      [['src/cart.ts', 'src/util.ts']],
    );
    await assert.rejects(
      graph.replaceFiles('shop-site', 'repo', 'thread-1', [app[0]], ['src/util.ts']),
      (error) => statusOf(error) === 400,
    );
    await assert.rejects(
      graph.replaceFiles('shop-site', 'repo', 'thread-1', [app[0], app[0]]),
      (error) => statusOf(error) === 400,
    );
  });

  test('keeps owners, projects and roots apart', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const pool = db.pool();
    const owner = createCodeGraph(pool, 'owner-a');
    const other = createCodeGraph(pool, 'owner-b');
    await owner.replaceFiles('alpha', 'repo', 'thread-1', app);
    assert.equal(await other.status('alpha', 'repo'), undefined);
    assert.deepEqual(await other.symbols('alpha', 'repo', 'cart'), []);
    assert.deepEqual(await other.dependents('alpha', 'repo', 'src/cart.ts'), []);
    assert.deepEqual(
      (await other.blastRadius('alpha', 'repo', { paths: ['src/util.ts'] })).rows,
      [],
    );
    assert.deepEqual(await owner.symbols('beta', 'repo', 'cart'), []);
    assert.deepEqual(await owner.symbols('alpha', 'other-repo', 'cart'), []);
    await other.replaceFiles('alpha', 'repo', 'thread-9', [], ['src/cart.ts']);
    assert.equal((await owner.dependents('alpha', 'repo', 'src/cart.ts')).length, 2);
    await assert.rejects(
      owner.replaceFiles('alpha', 'repo', 'thread-1', [{ ...app[0]!, ownerId: 'owner-b' }]),
      (error) => statusOf(error) === 400,
    );
    await assert.rejects(
      owner.plan('alpha', 'repo', [{ ...listed(app)[0]!, owner_id: 'owner-b' }]),
      (error) => statusOf(error) === 400,
    );
  });

  test('refuses invalid input with status 400 and writes nothing', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    const cases = [
      () => graph.status('Bad Key', 'repo'),
      () => graph.status('ok', '../repo'),
      () => graph.status('ok', '/repo'),
      () => graph.plan('ok', 'repo', [{ path: '../x.ts', sha256: hash('x'), size: 1 }]),
      () => graph.plan('ok', 'repo', [{ path: 'x.ts', sha256: 'abc', size: 1 }]),
      () => graph.plan('ok', 'repo', [{ path: 'x.ts', sha256: hash('x'), size: -1 }]),
      () => graph.replaceFiles('ok', 'repo', ' ', [app[0]]),
      () => graph.replaceFiles('ok', 'repo', 'thread-1', [{ ...app[0]!, status: 'done' }]),
      () => graph.replaceFiles('ok', 'repo', 'thread-1', [], ['/etc/passwd']),
      () => graph.symbols('ok', 'repo', ' '),
      () => graph.callers('ok', 'repo', 'x', 'a/../b.ts'),
      () => graph.tests('ok', 'repo', []),
    ];
    for (const run of cases) await assert.rejects(run(), (error) => statusOf(error) === 400);
    assert.equal(await graph.status('ok', 'repo'), undefined);
  });

  test('everything is still there after a restart with a new pool', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const before = db.pool();
    await createCodeGraph(before, 'owner-a').replaceFiles('alpha', 'repo', 'thread-1', app);
    await before.end();
    const after = createCodeGraph(db.pool(), 'owner-a');
    assert.equal((await after.status('alpha', 'repo'))?.fileCount, 6);
    assert.deepEqual(await after.plan('alpha', 'repo', listed(app)), { changed: [], removed: [] });
    assert.equal(
      (await after.blastRadius('alpha', 'repo', { paths: ['src/util.ts'] })).rows.length,
      4,
    );
  });
  test('the tool indexes parsed files so a cross-file call reaches its caller', async (t) => {
    const db = await fixture();
    t.after(() => db.close());
    const graph = createCodeGraph(db.pool(), 'owner-a');
    const { workspace } = toolWorkspace(synthetic);
    const dependencies = toolDependencies(graph, workspace);
    await useCodeGraph(dependencies, 'shop-site', { action: 'index', root: 'repo' });
    assert.deepEqual(
      (await graph.callers('shop-site', 'repo', 'price')).map((edge) => [edge.path, edge.symbol]),
      [['src/cart.ts', 'cart']],
    );
    const radius = await graph.blastRadius('shop-site', 'repo', { paths: ['src/price.ts'] });
    assert.deepEqual(
      radius.rows.map((row) => [row.path, row.hops, row.provenance, row.test]),
      [
        ['src/cart.ts', ['src/price.ts', 'src/cart.ts'], 'extracted', false],
        ['src/page.ts', ['src/price.ts', 'src/cart.ts', 'src/page.ts'], 'extracted', false],
        [
          'tests/cart.test.ts',
          ['src/price.ts', 'src/cart.ts', 'tests/cart.test.ts'],
          'extracted',
          true,
        ],
      ],
    );
    const again = String(
      await useCodeGraph(dependencies, 'shop-site', { action: 'update', root: 'repo' }),
    );
    assert.ok(again.includes('"changed":0'));
    assert.equal((await graph.status('shop-site', 'repo'))?.fileCount, 5);
    assert.equal(await graph.status('other-site', 'repo'), undefined);
  });
});

test('the code graph tool returns a map for the task project', async () => {
  const { graph, calls } = toolGraph();
  const { workspace } = toolWorkspace(synthetic);
  const dependencies = toolDependencies(graph, workspace);
  await useCodeGraph(dependencies, 'shop-site', { action: 'index', root: 'repo' });
  calls.length = 0;
  const text = String(
    await useCodeGraph(dependencies, 'shop-site', {
      action: 'map',
      root: 'repo',
      budget: 500,
      focus: ['src/cart.ts'],
    }),
  );
  assert.ok(text.startsWith('<untrusted_tool_result source="code graph map">'));
  assert.ok(text.includes('src/cart.ts'));
  assert.deepEqual(calls.at(-1), [
    'map',
    'shop-site',
    'repo',
    { budget: 500, focus: ['src/cart.ts'] },
  ]);
  await assert.rejects(
    useCodeGraph(dependencies, 'shop-site', { action: 'map', root: 'repo', budget: 50 }),
    /budget/,
  );
});
