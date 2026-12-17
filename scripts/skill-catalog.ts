/* Prints the skill catalog this build actually loads: the count and every name.
   The proof page quotes this number, so it has to come from a command that can be
   re-run, not from a count kept by hand.

   It also holds the vendored skills to their provenance. `src/runtime/skills/VENDOR.json` names,
   for every skill copied from another repository, where it came from, the upstream commit and a
   content hash over the skill folder, using the published format from the open skills ecosystem
   (`skills-lock.json` version 2, "Lock File Content Hash"). If a file in a vendored skill changes,
   or its README and the index disagree about the upstream commit, this exits non-zero: a ported
   guide that drifts from its source is a wrong answer with a citation.

   The record lives in one index rather than inside each skill folder because the hash covers every
   file in the folder: a record file inside it would change the hash it stores, and excluding it
   would make the recipe ours rather than the published one.

   `--write` regenerates the hashes and the provenance from disk and from each README; commit
   the result when a vendored skill is deliberately updated. `--verify` prints only the drift
   report, for CI. */
import { existsSync, readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSkillLibrary } from '../src/providers/pi/skills.ts';
import { coreSkills } from '../src/runtime/prompt.ts';
import { skillContentHash, skippedNames, type SkillFile } from '../src/shared/skill-hash.ts';

const root = fileURLToPath(new URL('../src/runtime/skills/', import.meta.url));
const indexPath = join(root, 'VENDOR.json');
const write = process.argv.includes('--write');
const quiet = process.argv.includes('--verify');

const library = createSkillLibrary(root, coreSkills);
const names = library.catalog.map((skill) => skill.name).sort();
if (!quiet) {
  console.log(`skills: ${names.length}`);
  console.log(`core (not counted): ${coreSkills.length} (${[...coreSkills].sort().join(', ')})`);
  for (const name of names) console.log(`  ${name}`);
}

/** Every file under one skill folder, as the hash format wants them. */
function folderFiles(dir: string): SkillFile[] {
  const out: SkillFile[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current).sort()) {
      if (skippedNames.has(entry)) continue;
      const path = join(current, entry);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walk(path);
        continue;
      }
      if (!stat.isFile()) continue;
      out.push({ path: relative(dir, path).split(sep).join('/'), bytes: readFileSync(path) });
    }
  };
  walk(dir);
  return out;
}

type Entry = {
  source?: string;
  commit?: string;
  upstreamPath?: string;
  license?: string;
  hash?: string;
  vendored?: string;
  note?: string;
};

const index = existsSync(indexPath)
  ? (JSON.parse(readFileSync(indexPath, 'utf8')) as { skills?: Record<string, Entry> })
  : {};
const entries: Record<string, Entry> = index.skills ?? {};

type Provenance = {
  source?: string;
  commit?: string;
  upstreamPath?: string;
  license?: string;
};

/** What a vendored skill's README says about where it came from. */
function provenance(readme: string): Provenance {
  const out: Provenance = {};
  const source = /Source:\s*\[[^\]]*\]\((https?:\/\/[^)\s]+)\)([^\n]*)/.exec(readme);
  if (source) {
    out.source = source[1];
    const commit = /commit\s*`?([0-9a-f]{7,40})`?/i.exec(source[2] ?? '');
    if (commit) out.commit = commit[1]!.toLowerCase();
    const path = /path\s*`([^`]+)`/.exec(source[2] ?? '');
    if (path) out.upstreamPath = path[1];
  }
  const license = /License:\s*([A-Za-z0-9.+-]+)/.exec(readme);
  if (license) out.license = license[1]!.replace(/\.$/, '');
  return out;
}

const skills = readdirSync(root)
  .filter((entry) => existsSync(join(root, entry, 'SKILL.md')))
  .sort();

const drifted: string[] = [];
const recorded: string[] = [];
const unrecorded: string[] = [];

for (const name of skills) {
  const dir = join(root, name);
  const readmePath = join(dir, 'README.md');
  const existing = entries[name];
  const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : '';
  const found = provenance(readme);
  // A skill with no recorded origin and no README claim is ours, not vendored: nothing to pin.
  if (!existing && !found.source) {
    unrecorded.push(name);
    continue;
  }
  const hash = skillContentHash(folderFiles(dir));
  if (write) {
    entries[name] = {
      source: found.source ?? existing?.source,
      commit: found.commit ?? existing?.commit,
      ...((found.upstreamPath ?? existing?.upstreamPath)
        ? { upstreamPath: found.upstreamPath ?? existing?.upstreamPath }
        : {}),
      license: found.license ?? existing?.license,
      hash,
      ...(existing?.vendored ? { vendored: existing.vendored } : {}),
      ...(existing?.note ? { note: existing.note } : {}),
    };
    recorded.push(name);
    continue;
  }
  if (!existing) {
    drifted.push(`${name}: a README says this is vendored, but the index has no entry for it`);
    continue;
  }
  if (existing.hash !== hash)
    drifted.push(
      `${name}: the folder no longer matches its recorded hash (${String(existing.hash ?? 'none')} recorded, ${hash} now). If the change is intended, run with --write and commit the result.`,
    );
  else if (found.source && existing.source !== found.source)
    drifted.push(
      `${name}: the README names ${found.source} and the index names ${String(existing.source)}`,
    );
  else if (found.commit && existing.commit !== found.commit)
    drifted.push(
      `${name}: the README pins commit ${found.commit} and the index pins ${String(existing.commit)}. If the upstream move is intended, run with --write and commit the result.`,
    );
  else recorded.push(name);
}

if (write) {
  const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(
    indexPath,
    `${JSON.stringify({ algorithm: 'skills-lock-v2', skills: sorted }, null, 2)}\n`,
  );
  console.log(`vendored skills: ${recorded.length} pinned, ${unrecorded.length} not vendored`);
  process.exit(0);
}

console.log(
  `vendored skills: ${recorded.length} verified, ${drifted.length} drifted, ${unrecorded.length} not vendored`,
);
if (drifted.length) {
  for (const line of drifted) console.error(`skill drift: ${line}`);
  process.exit(1);
}
