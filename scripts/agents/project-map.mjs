#!/usr/bin/env node
// The project map: a token-budgeted list of the files worth reading first,
// Ranked by how much of the repo imports them, whether they changed recently,
// And whether the request names them. No dependency, no model request.
//
// Usage: node scripts/agents/project-map.mjs --budget 2000 [--request "the task"] [--cover <sha>]
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOTS = ['src', 'scripts'];
const EXTS = ['.ts', '.tsx', '.mjs', '.js'];
const SKIP = new Set(['node_modules', 'dist', '.git', 'coverage']);
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const tokens = (bytes) => Math.ceil(bytes / 4);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (EXTS.includes(path.extname(name))) out.push(full);
  }
  return out;
}

const files = ROOTS.flatMap((root) => {
  try {
    return walk(root);
  } catch {
    return [];
  }
});
const known = new Set(files);
const texts = new Map(files.map((file) => [file, readFileSync(file, 'utf8')]));

function resolve(spec, from) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const candidate of [
    base,
    ...EXTS.map((e) => base + e),
    ...EXTS.map((e) => path.join(base, 'index' + e)),
  ]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return null;
}
const graph = new Map(
  files.map((file) => [
    file,
    [
      ...new Set(
        [...texts.get(file).matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)]
          .map((m) => resolve(m[1], file))
          .filter((target) => target && known.has(target)),
      ),
    ],
  ]),
);

const inDegree = new Map(files.map((file) => [file, 0]));
for (const targets of graph.values())
  for (const target of targets) inDegree.set(target, inDegree.get(target) + 1);

// A file nothing imports yet, a file just written, or a file the request names
// Is exactly what a task needs first, and import rank alone never names it.
const recent = new Set();
try {
  for (const line of execFileSync('git', ['log', '-n', '20', '--name-only', '--pretty=format:'], {
    encoding: 'utf8',
  }).split('\n'))
    if (line.trim()) recent.add(path.normalize(line.trim()));
} catch {}
const request = arg('request', '').toLowerCase();
const words = request.split(/[^a-z0-9._/-]+/).filter((word) => word.length >= 3);
const mentioned = (file) => {
  if (!words.length) return false;
  const lower = file.toLowerCase();
  const base = path.basename(lower).replace(/\.[^.]+$/, '');
  return words.includes(base) || words.some((word) => word.length >= 5 && lower.includes(word));
};
const score = (file) =>
  (inDegree.get(file) ?? 0) * 3 +
  (recent.has(path.normalize(file)) ? 12 : 0) +
  (mentioned(file) ? 40 : 0);

const ranked = files.slice().sort((a, b) => score(b) - score(a) || a.localeCompare(b));
// Forced entries are few by nature: the files the request names and the files
// Just changed. The cap keeps a wide recent set from eating the whole budget.
const forced = ranked.filter((file) => mentioned(file) || recent.has(path.normalize(file))).slice(0, 40);
const order = [...forced, ...ranked.filter((file) => !forced.includes(file))];

const budget = Number(arg('budget', '2000'));
let used = 0;
const named = [];
for (const file of order) {
  const line = `${file}\t~${tokens(Buffer.byteLength(texts.get(file)))}t\t${score(file)}`;
  const cost = tokens(Buffer.byteLength(line)) + 1;
  const isForced = forced.includes(file);
  if (!isForced && used + cost > budget) continue;
  used += cost;
  named.push({ file, line });
}

const repoBytes = [...texts.values()].reduce((total, text) => total + Buffer.byteLength(text), 0);
const namedSet = new Set(named.map((entry) => path.normalize(entry.file)));
const topImported = [...inDegree.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20)
  .map(([file]) => file);
const claims = {
  files_in_repo: files.length,
  repo_tokens_chars_over_4: tokens(repoBytes),
  map_tokens_chars_over_4: used,
  share_of_repo: Number(((used / tokens(repoBytes)) * 100).toFixed(2)),
  named_files: named.length,
  forced_files: forced.length,
  top20_imported_named: topImported.filter((file) => namedSet.has(path.normalize(file))).length,
  token_count_note: 'tokens are chars over four, an approximation, not a tokenizer count',
};
const cover = arg('cover', null);
if (cover) {
  const changed = execFileSync('git', ['show', '--pretty=format:', '--name-only', cover], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(
      (line) =>
        line &&
        EXTS.includes(path.extname(line)) &&
        ROOTS.some((root) => line.startsWith(root + '/')),
    );
  claims.cover = {
    commit: cover,
    changed_source_files: changed.length,
    named_by_map: changed.filter((file) => namedSet.has(path.normalize(file))).length,
    missed: changed.filter((file) => !namedSet.has(path.normalize(file))),
  };
}
const out = {
  verdict: files.length > 0 && named.length > 0 ? 'pass' : 'blocked',
  budget_tokens: budget,
  claims,
  map: named.map((entry) => entry.line),
};
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
else console.log(out.map.join('\n'));
