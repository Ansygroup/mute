#!/usr/bin/env node
/**
 * Two checks over the Markdown that instructs.
 *
 * `.agents/skills/` and `AGENTS.md` are not documentation: an agent reads them as orders, and a
 * skill that points at a file which does not exist sends it somewhere that cannot answer. #1309
 * is the case that started this: a skill cited `docs/contribute/pull-requests.md`, the file is
 * `docs/src/content/docs/contribute/pull-requests.md`, and every check on the pull request was
 * green, because nothing reads what the Markdown says.
 *
 * Exactly two checks, and it stays that way:
 *   1. every repository path a skill or AGENTS.md cites exists;
 *   2. every skill's frontmatter carries `name` and `description`.
 *
 * It is not a prose linter. It does not judge headings, length, tone or spelling, and it must not
 * grow to: a check that argues about writing gets routed around, and the two that matter go with
 * it.
 *
 *   node scripts/check-skill-citations.mjs [root]
 *
 * No dependencies, no install, a second on this repository. That is why it can run in the `scope`
 * job, which is the one job a Markdown-only pull request still runs.
 */
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, resolve, relative, basename } from 'node:path';

const root = resolve(process.argv[2] ?? process.cwd());
const problems = [];

/* Where the Markdown that instructs lives. Product skills under `src/runtime/skills/` are a
 * different tree with a different loader; they are not in scope until this check is green here. */
const SKILLS_DIR = join(root, '.agents', 'skills');
const AGENTS_FILES = ['AGENTS.md'];

/* A path is only treated as a citation when its first segment exists at the repository root.
 * That single rule is what keeps this honest: `path/to/file.ts` and `your/repo/here` are
 * placeholders, not citations, and a check that reds on them is a check people disable. */
const SKIP_PREFIXES = ['node_modules/', 'dist/', 'out/', 'coverage/', '.git/', 'pnpm-lock.yaml'];

/* A cited path ends in one of these. Anything else is a word with a slash in it. */
const EXTENSIONS = new Set([
  'md',
  'mdx',
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'json',
  'jsonc',
  'yml',
  'yaml',
  'toml',
  'nsi',
  'nsh',
  'ps1',
  'sh',
  'bat',
  'cmd',
  'css',
  'scss',
  'html',
  'txt',
  'patch',
  'diff',
  'sql',
  'prisma',
  'png',
  'svg',
  'ico',
  'icns',
  'wasm',
  'node',
]);

function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(path));
    else if (entry.isFile() && entry.name === 'SKILL.md') found.push(path);
  }
  return found;
}

function rel(path) {
  return relative(root, path) || basename(path);
}

/** Split a line into candidate tokens, dropping the punctuation that wraps a citation. */
function tokens(line) {
  return line
    .split(/[\s(),;:。、"'`[\]{}<>|*]+/)
    .map((token) => token.replace(/^[.]+/, '').replace(/[.!?,;:]+$/, ''))
    .filter(Boolean);
}

/** Whether a token is a repository path this check can hold to an existing file. */
function citationTarget(token) {
  // A line reference is still a citation of the file: `main.mjs:140` names main.mjs.
  const withoutLines = token.replace(/:[\d,\-]+$/, '');
  if (withoutLines.includes('://') || withoutLines.includes('..')) return null;
  if (/^(?:[a-z]+:|\/|~|#|\$)/i.test(withoutLines)) return null;
  if (!withoutLines.includes('/')) return null;
  if (SKIP_PREFIXES.some((prefix) => withoutLines.startsWith(prefix))) return null;
  const trimmed = withoutLines.replace(/\/+$/, '');
  const segments = trimmed.split('/');
  if (segments.some((segment) => segment === '' || segment === '.')) return null;
  const first = segments[0];
  if (!existsSync(join(root, first))) return null;
  const last = segments[segments.length - 1];
  const extension = last.includes('.') ? last.split('.').pop().toLowerCase() : '';
  if (!EXTENSIONS.has(extension)) return null;
  return trimmed;
}

/** Check 1: every cited repository path exists. Fenced blocks are skipped: an example is not a
 * citation, and a command inside a fence is the place where paths are legitimately hypothetical. */
function checkCitations(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  let fenced = false;
  lines.forEach((line, index) => {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    for (const token of tokens(line)) {
      const cited = citationTarget(token);
      if (!cited) continue;
      if (existsSync(join(root, cited))) continue;
      problems.push({
        file: rel(file),
        line: index + 1,
        message: `cites \`${cited}\`, which does not exist`,
      });
    }
  });
}

/** Check 2: a skill declares itself. A skill with no name or no description is a file an agent
 * has to guess at, and a loader that keys on either one will skip it silently. */
function checkFrontmatter(file) {
  const text = readFileSync(file, 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!match) {
    problems.push({ file: rel(file), line: 1, message: 'has no frontmatter block' });
    return;
  }
  const fields = new Map();
  for (const line of match[1].split('\n')) {
    const field = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (field) fields.set(field[1], field[2].trim().replace(/^["']|["']$/g, ''));
  }
  for (const required of ['name', 'description']) {
    const value = fields.get(required);
    if (!value) {
      problems.push({
        file: rel(file),
        line: 1,
        message: `frontmatter carries no \`${required}\``,
      });
    }
  }
}

const skills = existsSync(SKILLS_DIR) ? walk(SKILLS_DIR) : [];
const agents = AGENTS_FILES.map((name) => join(root, name)).filter(existsSync);

for (const file of [...skills, ...agents]) checkCitations(file);
for (const file of skills) checkFrontmatter(file);

const scanned = skills.length + agents.length;
if (problems.length === 0) {
  console.log(
    `${scanned} file${scanned === 1 ? '' : 's'} checked: every cited path exists, every skill declares itself.`,
  );
  process.exit(0);
}

for (const problem of problems) {
  console.error(`${problem.file}:${problem.line}: ${problem.message}`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    console.log(`::error file=${problem.file},line=${problem.line}::${problem.message}`);
  }
}
console.error(
  `\n${problems.length} problem${problems.length === 1 ? '' : 's'} in ${scanned} files.`,
);
process.exit(1);
