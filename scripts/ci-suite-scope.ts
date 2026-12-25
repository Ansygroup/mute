#!/usr/bin/env node
// Which of the heavy jobs a change can actually fail.
//
// `ci-code-scope.mjs` answers "is this code at all". This answers the next question, per job: the
// database suite, the live browser suite, the voice suite and the tests beside the code. It walks
// the import graph upwards from the changed files and asks which test files can reach them.
//
// Measured on the seventeen pull requests open on 2026-12-24: five of the thirteen code changes
// reach no test file at all, three reach one to three, and eight reach no live, browser, download,
// integration or voice test. Each of those was paying 8.3 minutes for the database suite and 2.5
// for the live one, 86 minutes across the queue, for changes that cannot fail them.
//
// It fails open, and that is the whole safety argument: a source file the graph has never seen (a
// new module, or one reached only by a dynamic import) runs everything, and so does any changed
// file inside the suite that no test reaches. Only a change that is provably unreachable skips.
//
// Plain JavaScript with no dependencies, because the job that runs it does so before any install.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs'];
const IMPORT =
  /(?:from\s*['"]([^'"]+)['"])|(?:import\s*\(\s*['"]([^'"]+)['"]\s*\))|(?:require\(\s*['"]([^'"]+)['"]\s*\))/g;
/**
 * A path written as a string rather than imported.
 *
 * tests/browser.test.ts reaches every component it drives from inside a template string that it runs
 * in a child process, as a path under src/web handed to a dynamic import. That is a real dependency
 * and the import syntax above cannot see it, so #1346 changed chat.tsx, live-line.tsx and
 * step-list.tsx and the selector reported eight test files that import the change, none of them the
 * file that renders those components. The check went green because the file never ran.
 *
 * Paths in prose are deliberately not quoted in this comment: a quoted path would be an edge from
 * this file to whatever it names, and the selector is not a consumer of the app.
 *
 * A string only counts when it resolves to a source file that exists, so the cost of a wrong match
 * is one extra edge, and an extra edge runs a suite rather than skipping one.
 */
const PATH_STRING = /['"`](\.{1,2}\/[^'"`\n]{1,200})['"`]/g;

/** The suites that are not shard work, as `scripts/test-shard.ts` names them. */
const LIVE = [
  'tests/browser-live.test.ts',
  'tests/browser-local-live.test.ts',
  'tests/browser-sign-in.test.ts',
  'tests/download-delivery.test.ts',
  'tests/downloads.test.ts',
  'tests/integrations.test.ts',
  'tests/url-guards.test.ts',
  'tests/workspace-local-live.test.ts',
  'tests/initiative-queue-live.test.ts',
];
const VOICE = ['tests/local-voice.test.ts'];
const EXTRAS = /^(deployment\/release\/|desktop\/test\/|evals\/tests\/).*\.test\.(mjs|ts)$/;
/** An evals test. The extras job runs these; the shard job collects `tests/`. */
const EVALS_TEST = /^evals\/tests\/.*\.test\.ts$/;

/**
 * A file a suite runs as a test, wherever it lives.
 *
 * The shard job collects `tests/*.test.ts` and the extras job runs the evals tests, so a change that
 * reaches either has a suite that can fail it. `scripts/ci-suite-scope.test.ts` used to live under
 * `scripts/`, which meant a change to the selector skipped every job: the one file that decides what
 * runs was the one file whose change ran nothing. It lives in `tests/` now and the graph reaches it.
 */
function isTestFile(rel: string): boolean {
  return (rel.startsWith('tests/') && rel.endsWith('.test.ts')) || EVALS_TEST.test(rel);
}

/**
 * Every input a suite reads that is not a TypeScript module, and which suite reads it.
 *
 * This list is the answer to one question: what could a change touch that the import graph cannot
 * see? The graph follows TS and JS imports, so a migration, a fixture, a shell test, a lockfile or
 * an image definition is invisible to it - and a suite that skips on "nothing reaches it" would
 * skip the one suite that reads that file. Each entry was read off the workflow and the tree on
 * 2026-12-24, not guessed:
 *
 * - tests/fixtures/ holds what the tests read by path: account-sessions.json, known.docx,
 *   composio-defaults.mts and the rest.
 * - tests/*.test.sh are 54 shell tests that `scripts/test-parallel.sh` runs in the extras suite.
 * - package.json, pnpm-lock.yaml and tsconfig*.json are installed or compiled by every job.
 * - scripts/*.sh and scripts/*.mjs are run directly by the extras suite (test-parallel.sh,
 *   perf-report.mjs); a .mjs that a test imports is also caught by the graph.
 * - evals/ and deployment/ are what the extras suite typechecks and tests.
 * - desktop/ is tested by desktop/test, which the extras job runs; nothing in tests/ imports it.
 * - compose.yaml, both Dockerfiles, index.html, vite.config.ts and public/ are what the browser
 *   boots, so the live suite reads them even though no test imports them.
 * - src/frame and src/web are the surfaces the browser drives.
 * - .github/fixtures and .github/scripts are read by the measurement workflows.
 *
 * Anything not in this list and not a TS or JS source file runs every suite. That is the default
 * that matters: an unclassifiable input costs 8.3 minutes, and being wrong about one costs main.
 */
const READS: {
  match: RegExp;
  jobs: ('shard' | 'live' | 'voice' | 'extras')[];
  why: string;
}[] = [
  {
    match: /^tests\/fixtures\//,
    jobs: ['shard', 'live'],
    why: 'fixtures the tests read by path',
  },
  {
    match: /^tests\/.*\.test\.sh$/,
    jobs: ['extras'],
    why: 'shell tests run by scripts/test-parallel.sh',
  },
  {
    match: /^(package\.json|pnpm-lock\.yaml|tsconfig(\.[\w-]+)?\.json|\.npmrc)$/,
    jobs: ['shard', 'live', 'voice', 'extras'],
    why: 'installed or compiled by every job',
  },
  {
    match: /^scripts\/(fixtures\/|.*\.sh$)/,
    jobs: ['extras'],
    why: 'shell suite inputs',
  },
  {
    match: /^scripts\/.*\.mjs$/,
    jobs: ['extras'],
    why: 'scripts the extras suite runs',
  },
  {
    match: /^evals\//,
    jobs: ['extras'],
    why: 'the extras suite typechecks and tests evals',
  },
  { match: /^deployment\//, jobs: ['extras'], why: 'deployment/release tests' },
  {
    match: /^desktop\//,
    jobs: ['extras'],
    why: 'desktop/test, which the extras job runs',
  },
  {
    match: /^\.github\/(fixtures|scripts|measure)\//,
    jobs: ['extras'],
    why: 'measurement workflow inputs',
  },
  {
    match:
      /^(compose\.yaml|Dockerfile\.browser|Dockerfile\.workspace|index\.html|vite\.config\.ts)$/,
    jobs: ['live'],
    why: 'what the browser boots',
  },
  { match: /^public\//, jobs: ['live'], why: 'served to the browser' },
  {
    match: /^src\/(frame|web)\//,
    jobs: ['live'],
    why: 'the surfaces the browser drives',
  },
];

/** Paths no suite reads at all. A change confined to these skips every heavy job. */
const INERT = [
  /^docs\//,
  /^LICENSE$/,
  /^NOTICE$/,
  /^\.gitignore$/,
  /^\.gitattributes$/,
  /^\.agents\//,
  /^\.claude\//,
  /^\.github\/(?!fixtures\/|scripts\/|measure\/)/,
];

/** Markdown is inert, except the product's own, which the runtime loads into a request. */
function inert(path: string): boolean {
  if (/\.md$/.test(path)) return !/^(src|skills)\//.test(path);
  return INERT.some((pattern) => pattern.test(path));
}

export function sourceFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (EXTENSIONS.some((extension) => entry.name.endsWith(extension))) found.push(path);
    }
  };
  walk(root);
  return found;
}

export function resolveSpecifier(
  from: string,
  specifier: string,
  fileset?: Set<string>,
): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = normalize(join(dirname(from), specifier));
  const candidates = [base, ...EXTENSIONS.map((extension) => base + extension)];
  if (/\.(js|mjs|cjs)$/.test(base)) {
    const stem = base.replace(/\.(js|mjs|cjs)$/, '');
    candidates.push(...EXTENSIONS.map((extension) => stem + extension));
  }
  candidates.push(...EXTENSIONS.map((extension) => join(base, 'index' + extension)));
  // A set built once, not a stat per candidate: on this tree the stat version took minutes.
  if (fileset) return candidates.find((candidate) => fileset.has(candidate)) ?? null;
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not this one.
    }
  }
  return null;
}

export function importersOf(root: string): Map<string, Set<string>> {
  const importers = new Map<string, Set<string>>();
  const files = sourceFiles(root);
  const fileset = new Set(files);
  // A path in a string is resolved from the file first and then from the root, because a child
  // process is started from the root while the file that names it lives in tests/.
  const rootFile = join(root, 'ci-suite-scope-root.ts');
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const link = (specifier: string): void => {
      const target =
        resolveSpecifier(file, specifier, fileset) ??
        resolveSpecifier(rootFile, specifier, fileset);
      if (!target) return;
      const set = importers.get(target) ?? new Set<string>();
      set.add(file);
      importers.set(target, set);
    };
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier) link(specifier);
    }
    for (const match of text.matchAll(PATH_STRING)) if (match[1]) link(match[1]);
  }
  return importers;
}

/**
 * Per job: `run`, `skip`, or `files` with the test files the change reaches.
 *
 * `files` is the narrow case - a change that reaches one to eight test files runs those on one
 * shard instead of a split of the whole suite.
 */
export type Verdict = 'run' | 'skip' | 'files';

export interface SuiteVerdict {
  shard: Verdict;
  live: Verdict;
  voice: Verdict;
  extras: Verdict;
  selected: string[];
  reason: string;
}

export function suiteScope(
  changed: string[],
  root: string,
  importers?: Map<string, Set<string>>,
): SuiteVerdict {
  const graph = importers ?? importersOf(root);
  const known = new Set(graph.keys());
  const forced = new Set<'shard' | 'live' | 'voice' | 'extras'>();
  const reachedNow = new Set<string>();
  const why: string[] = [];
  const sources: string[] = [];
  const everything = (reason: string): SuiteVerdict => ({
    shard: 'run',
    live: 'run',
    voice: 'run',
    extras: 'run',
    selected: [],
    reason,
  });

  for (const path of changed) {
    // Any change to the machinery that decides what runs forces every suite, the same way the
    // lockfile does: the directory, not just the file that runs this selector, because gates.yml and
    // format.yml are workflows too and a change to one of them alone would otherwise run nothing.
    // No suite tests a workflow, so this does not catch a bad workflow edit; what it buys is that
    // editing the machinery is expensive and visible rather than free.
    if (/^\.github\/workflows\//.test(path))
      return everything(`${path} is the machinery that decides what runs`);
    const rule = READS.find((candidate) => candidate.match.test(path));
    if (rule) {
      for (const job of rule.jobs) forced.add(job);
      why.push(`${path} (${rule.why})`);
    }
    if (inert(path)) continue;
    // A changed test file runs itself: nothing imports a test.
    if (isTestFile(path)) {
      reachedNow.add(path);
      continue;
    }
    const isSource = EXTENSIONS.some((extension) => path.endsWith(extension));
    if (isSource) {
      // A source file nothing imports is a new file, and a new file may be imported dynamically by
      // anything. This is the arm that keeps a classifier bug from becoming a silent un-gate.
      if (!rule && !known.has(resolve(root, path)))
        return everything(`${path} is not in the import graph`);
      sources.push(path);
      continue;
    }
    // Not a source file and not named by a rule: this cannot say which suite reads it, so every
    // suite runs. Rare, and 8.3 minutes is the right price for being wrong here.
    if (!rule) return everything(`${path} is not a source file and no rule names it`);
  }

  const reached = new Set<string>(reachedNow);
  const queue = sources.map((path) => resolve(root, path));
  const seen = new Set<string>();
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const rel = relative(root, file).split(sep).join('/');
    if (isTestFile(rel)) reached.add(rel);
    for (const importer of graph.get(file) ?? []) queue.push(importer);
  }

  const tests = [...reached].sort();
  const shard: Verdict =
    forced.has('shard') || tests.length > 8 ? 'run' : tests.length > 0 ? 'files' : 'skip';
  const live: Verdict =
    forced.has('live') || tests.some((file) => LIVE.includes(file)) ? 'run' : 'skip';
  const voice: Verdict =
    forced.has('voice') || tests.some((file) => VOICE.includes(file)) ? 'run' : 'skip';
  // Extras runs when something forces it or when the graph reaches one of its own tests, the way
  // live and voice do for theirs. Before this it was forced-only, so a change to src/runtime/index.ts
  // skipped the eval harness tests that import it and run on every pull request today.
  const extras: Verdict =
    forced.has('extras') || tests.some((file) => EXTRAS.test(file) || EVALS_TEST.test(file))
      ? 'run'
      : 'skip';
  const graphNote =
    tests.length === 0
      ? 'no test file imports this change'
      : `${tests.length} test files import this change`;
  return {
    shard,
    live,
    voice,
    extras,
    selected: tests,
    reason: why.length > 0 ? `${why.join('; ')}; ${graphNote}` : graphNote,
  };
}

/** The files this change touches, or null when there is no base commit to diff against. */
export function changedFiles(base: string | undefined): string[] | null {
  if (!base) return null;
  try {
    execFileSync('git', ['cat-file', '-e', `${base}^{commit}`], {
      stdio: 'ignore',
    });
  } catch {
    return null;
  }
  return execFileSync('git', ['diff', '--name-only', base, 'HEAD'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
}

if (process.argv[1]?.endsWith('ci-suite-scope.ts')) {
  const base = process.argv[2];
  const changed = changedFiles(base);
  // No base is not "nothing changed": it is a checkout this cannot reason about, so everything runs.
  const verdict: SuiteVerdict = changed
    ? suiteScope(changed, process.cwd())
    : {
        shard: 'run',
        live: 'run',
        voice: 'run',
        extras: 'run',
        selected: [],
        reason: 'no base commit to diff against',
      };
  for (const key of ['shard', 'live', 'voice', 'extras'] as const)
    process.stdout.write(`${key}=${verdict[key]}\n`);
  process.stdout.write(`selected=${verdict.selected.join(' ')}\n`);
  process.stdout.write(`reason=${verdict.reason}\n`);
  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    for (const key of ['shard', 'live', 'voice', 'extras'] as const)
      appendFileSync(out, `${key}=${verdict[key]}\n`);
    appendFileSync(out, `selected=${verdict.selected.join(' ')}\n`);
    appendFileSync(out, `reason=${verdict.reason}\n`);
  }
}
