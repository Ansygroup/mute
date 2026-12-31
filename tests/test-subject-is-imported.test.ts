// A test's subject has to have a caller.
//
// A module can be defined, exported, tested seven ways, and imported by nothing but its own test.
// The suite is green, the behaviour is "covered", and no code path in the product reaches it. That
// is not a hypothetical: `renewsAfter` was written, exported and pinned by seven cases while the
// transition it described lived in a SQL predicate nobody called it from, and the only thing that
// found it was a grep for the import.
//
// The rule needs no judgement: every module a file under `tests/` imports from `src/` must be
// imported by at least one file outside `tests/`. A module with no such importer is either dead
// code or a contract the product does not hold, and both are worth a red.
//
// The baseline is the tree as it was when this landed: 52 modules that only their own tests import,
// almost all of them in `src/shared/`. They are not exceptions - they are the finding - so the list
// may only shrink.
// A new module with no caller fails here, and an entry that gains a caller fails the second case
// until it is removed from the baseline.
//
// An entry is `{ path }`, and an entry may also carry a `reason`. Four modules were seeded on
// 31 Dec: they are real code with real cases and no caller yet, so deleting them would delete the
// cases that prove them once they are wired. A seed says when and why on its own line, in the file
// the gate reads, rather than in a comment somebody has to find - so the baseline cannot quietly
// become the place orphans go to be forgotten.
//
// What this cannot see: whether the importer that exists actually reaches the code at runtime (a
// module imported by a file nothing calls still passes), and whether a test's mock is wired to the
// parameter the production code reads. It is a floor, not the class.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const TESTS = join(ROOT, 'tests');
const BASELINE = join(TESTS, 'test-subject-imported-baseline.json');

/* A module with no caller outside tests/, and for a seeded one, when and why it was seeded. */
type BaselineEntry = { path: string; reason?: string };

async function readBaseline(): Promise<BaselineEntry[]> {
  return JSON.parse(await readFile(BASELINE, 'utf8')) as BaselineEntry[];
}

/* Directories that are "outside tests": a module imported from here has a caller in the product. */
const PRODUCT = ['src', 'scripts', 'desktop'].map((name) => join(ROOT, name));

const SOURCE = /\.(ts|tsx|mjs|js)$/;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next']);

async function filesUnder(directory: string): Promise<string[]> {
  const found: string[] = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else if (SOURCE.test(entry.name)) found.push(path);
  }
  return found;
}

/** Every relative specifier a file imports, requires or re-exports. */
function specifiersOf(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /(?:^|[^.\w])from\s*['"]([^'"]+)['"]/g,
    /(?:^|[^.\w])import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /(?:^|[^.\w])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /(?:^|[^.\w])import\s*['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns)
    for (const match of text.matchAll(pattern)) if (match[1]?.startsWith('.')) found.push(match[1]);
  return found;
}

/** The file a relative specifier names, or null when nothing on disk matches it. */
function resolveSpecifier(from: string, specifier: string, existing: ReadonlySet<string>) {
  const base = resolve(dirname(from), specifier);
  return (
    [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mjs`,
      `${base}.js`,
      join(base, 'index.ts'),
      join(base, 'index.tsx'),
    ].find((candidate) => existing.has(candidate)) ?? null
  );
}

type Imports = Map<string, { product: string[]; tests: string[] }>;

/** Every `src/` module one file imports, recorded under whether the importer is a test. */
async function readImports(
  files: string[],
  existing: ReadonlySet<string>,
  into: Imports = new Map(),
): Promise<Imports> {
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    const side = file.startsWith(TESTS + sep) ? 'tests' : 'product';
    for (const specifier of specifiersOf(text)) {
      const target = resolveSpecifier(file, specifier, existing);
      if (!target || !target.startsWith(join(ROOT, 'src') + sep)) continue;
      const entry = into.get(target) ?? { product: [], tests: [] };
      entry[side].push(relative(ROOT, file));
      into.set(target, entry);
    }
  }
  return into;
}

/* One walk for both cases: the tree is the same, and reading it twice costs a minute. */
let scanned: Promise<{ imports: Imports; existing: Set<string> }> | undefined;
function scan() {
  scanned ??= (async () => {
    const productFiles = (await Promise.all(PRODUCT.map(filesUnder))).flat();
    const testFiles = (await filesUnder(TESTS)).filter((file) => file.endsWith('.test.ts'));
    const existing = new Set([...productFiles, ...(await filesUnder(TESTS))]);
    const imports = await readImports([...productFiles, ...testFiles], existing);
    return { imports, existing };
  })();
  return scanned;
}

test('every module a test imports from src/ is imported by something outside tests/', async () => {
  const { imports } = await scan();
  const baseline = new Set((await readBaseline()).map((entry) => entry.path));
  const orphans = [...imports.entries()]
    .filter(([, who]) => who.tests.length > 0 && who.product.length === 0)
    .map(([target, who]) => ({ path: relative(ROOT, target), tests: who.tests }))
    .filter((one) => !baseline.has(one.path))
    .map(
      (one) =>
        `${one.path} is imported only by ${one.tests.join(', ')}; nothing outside tests/ imports it`,
    )
    .sort();
  assert.deepEqual(
    orphans,
    [],
    'A test whose subject nothing else imports proves behaviour no product path reaches.\n' +
      'Give the module a caller, delete it with its test, or say in the PR why it is not dead:\n  ' +
      orphans.join('\n  '),
  );
});

test('the baseline holds no entry that has since gained a caller or been deleted', async () => {
  const { imports, existing } = await scan();
  const stale = (await readBaseline())
    .map((entry) => entry.path)
    .filter((path) => {
      const full = join(ROOT, path);
      const who = imports.get(full);
      return !existing.has(full) || (who?.product.length ?? 0) > 0;
    });
  assert.deepEqual(
    stale,
    [],
    'These baseline entries are stale and should be removed, so the list can only shrink: ' +
      stale.join(', '),
  );
});
