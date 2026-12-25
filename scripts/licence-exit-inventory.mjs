#!/usr/bin/env node
// Licence-exit inventory: what still binds this tree, counted from explicit evidence only.
//
// The goal is a tree that is not bound by licences it did not choose. The lawful route there is
// clean-room replacement: derived code is replaced with original code, and a dependency is
// removed or replaced. Deleting a LICENSE or NOTICE file while the code it covers is still here
// changes nothing except honesty, so this tool never treats a missing notice as an exit. Notices
// stay until the derived code or dependency they cover is actually gone, and this inventory is
// how "actually gone" is shown rather than asserted.
//
// The rule, in full:
//
//   1. Classes. Every tracked path is exactly one of:
//        derived-base            code or text derived from the upstream base (n8n-io/nod)
//        own                     original code written for this project
//        third-party-dependency  third-party material in the tree, or a declared dependency
//        unknown                 no explicit manifest evidence either way
//   2. Evidence only. A path leaves `unknown` only through a rule in
//      scripts/licence-exit-manifest.json that names its source, licence, evidence and remaining
//      obligation. No filename, directory, header guess or absence of an old name classifies a
//      path: a renamed derived file is still derived, and an unrenamed original file is still
//      original. Provenance is recorded, never inferred.
//   3. Matching. An exact-path rule beats a prefix rule; among prefix rules the longest prefix
//      wins. Two rules of equal specificity that disagree make the path `unknown`, because a
//      coin flip is not evidence.
//   4. Dependencies. Declared dependencies are read from the package manifests in the tree. A
//      manifest's own `license` field describes that package, never its dependencies, so a
//      dependency's licence is `unknown` unless the inventory manifest records it with evidence.
//      Inventing "probably MIT" is how a licence exit becomes a licence breach.
//   5. Fail closed. Any unknown path, any dependency with an unknown licence, and any malformed
//      manifest rule makes the run fail (exit 2) after printing the report. A green run therefore
//      means every path and dependency is classified with evidence, not that the unknowns were
//      quietly skipped. While derived or licensed code remains, the report says so; it never
//      prints a licence-free claim.
//
// Scope: files git tracks at the repository root, like scripts/nod-sweep.mjs. Binary files
// (a NUL byte in the first 8,000 bytes) count as files with zero lines, because line counts of
// media are noise, but they still need a class: an unclassified binary is still unknown.
//
// Determinism: the same tree and manifest always give the same answer. Every list is sorted
// before it is printed, and totals are sums of the per-class counts they summarise.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const classes = ['derived-base', 'own', 'third-party-dependency', 'unknown'];

/** Package manifests read for declared dependencies, when present in the tree. */
export const packageManifestPaths = [
  'package.json',
  'desktop/package.json',
  'docs/package.json',
  'evals/package.json',
  'stubs/empty-onnx-runtime/package.json',
];

const dependencyFields = ['dependencies', 'devDependencies', 'peerDependencies'];

/** Normalise a repository-relative path for matching: forward slashes, no leading ./ */
export function normalisePath(path) {
  return String(path).replaceAll('\\', '/').replace(/^\.\//, '');
}

/**
 * Validate the inventory manifest. Returns a list of problems; an empty list means every rule
 * carries the evidence the rule above requires. Validation never repairs: a rule missing its
 * evidence is a failure, not a rule to be guessed at.
 */
export function validateManifest(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest is not an object'];
  }
  if (!Array.isArray(manifest.rules)) problems.push('manifest.rules is not an array');
  for (const [index, rule] of (manifest.rules ?? []).entries()) {
    const where = `rules[${index}]`;
    if (!rule || typeof rule !== 'object') {
      problems.push(`${where} is not an object`);
      continue;
    }
    const hasPath = typeof rule.path === 'string' && rule.path.length > 0;
    const hasPrefix = typeof rule.prefix === 'string' && rule.prefix.length > 0;
    if (hasPath === hasPrefix) problems.push(`${where} must set exactly one of path/prefix`);
    if (!classes.includes(rule.class) || rule.class === 'unknown') {
      problems.push(`${where} class must be one of ${classes.slice(0, 3).join(', ')}`);
    }
    for (const field of ['source', 'licence', 'evidence', 'obligation']) {
      if (typeof rule[field] !== 'string' || rule[field].length === 0) {
        problems.push(`${where} is missing ${field}`);
      }
    }
  }
  const licences = manifest.dependencyLicences ?? {};
  if (typeof licences !== 'object' || Array.isArray(licences)) {
    problems.push('manifest.dependencyLicences is not an object');
  } else {
    for (const [name, record] of Object.entries(licences)) {
      if (
        !record ||
        typeof record.licence !== 'string' ||
        record.licence.length === 0 ||
        typeof record.evidence !== 'string' ||
        record.evidence.length === 0
      ) {
        problems.push(`dependencyLicences[${name}] needs a licence and evidence`);
      }
    }
  }
  return problems;
}

/**
 * Classify one path against the manifest rules. Returns the winning rule's record, or an
 * `unknown` record when no rule matches or equal-specificity rules disagree.
 */
export function classifyPath(path, manifest) {
  const target = normalisePath(path);
  let best = null;
  let conflict = false;
  for (const rule of manifest.rules ?? []) {
    let specificity = -1;
    if (typeof rule.path === 'string' && normalisePath(rule.path) === target) {
      specificity = Number.MAX_SAFE_INTEGER;
    } else if (
      typeof rule.prefix === 'string' &&
      target.startsWith(normalisePath(rule.prefix))
    ) {
      specificity = normalisePath(rule.prefix).length;
    }
    if (specificity < 0) continue;
    if (!best || specificity > best.specificity) {
      best = { rule, specificity };
      conflict = false;
    } else if (specificity === best.specificity && rule.class !== best.rule.class) {
      conflict = true;
    }
  }
  if (!best || conflict) {
    return {
      path: target,
      class: 'unknown',
      source: null,
      licence: null,
      evidence: conflict ? 'equal-specificity manifest rules disagree' : null,
      obligation: 'record provenance with evidence, or replace/remove the path',
    };
  }
  const { rule } = best;
  return {
    path: target,
    class: rule.class,
    source: rule.source,
    licence: rule.licence,
    evidence: rule.evidence,
    obligation: rule.obligation,
  };
}

/**
 * Declared dependencies from parsed package manifests: [{ path, json }]. A dependency's licence
 * comes only from the inventory manifest's dependencyLicences record; the package manifest's own
 * `license` field is reported separately and never lent to its dependencies.
 */
export function collectDependencies(packageManifests, manifest) {
  const records = manifest.dependencyLicences ?? {};
  const dependencies = [];
  const packages = [];
  for (const { path, json } of packageManifests) {
    packages.push({
      path,
      name: typeof json?.name === 'string' ? json.name : null,
      declaredLicence: typeof json?.license === 'string' ? json.license : null,
    });
    for (const field of dependencyFields) {
      const declared = json?.[field];
      if (!declared || typeof declared !== 'object') continue;
      for (const [name, range] of Object.entries(declared)) {
        const record = records[name];
        dependencies.push({
          name,
          range: String(range),
          field,
          manifestPath: path,
          class: 'third-party-dependency',
          licence: record?.licence ?? null,
          evidence: record?.evidence ?? null,
          obligation: record
            ? 'keep the licence text and notices the licence requires while depended on'
            : 'record the licence with evidence, or remove/replace the dependency',
        });
      }
    }
  }
  dependencies.sort((a, b) =>
    `${a.manifestPath}\0${a.field}\0${a.name}`.localeCompare(
      `${b.manifestPath}\0${b.field}\0${b.name}`,
    ),
  );
  packages.sort((a, b) => a.path.localeCompare(b.path));
  return { packages, dependencies };
}

/**
 * The inventory itself, pure: files is [{ path, lines }], packageManifests is [{ path, json }].
 * Counts files and lines by class, aggregates remaining obligations by source and licence, and
 * fails closed: `ok` is false while anything is unknown or the manifest is malformed.
 */
export function inventory({ files, manifest, packageManifests = [] }) {
  const problems = validateManifest(manifest);
  const classified = files
    .map((file) => ({ ...classifyPath(file.path, manifest), lines: file.lines ?? 0 }))
    .sort((a, b) => a.path.localeCompare(b.path));

  const byClass = Object.fromEntries(classes.map((name) => [name, { files: 0, lines: 0 }]));
  for (const entry of classified) {
    byClass[entry.class].files += 1;
    byClass[entry.class].lines += entry.lines;
  }

  const { packages, dependencies } = collectDependencies(packageManifests, manifest);
  const unknownDependencies = dependencies.filter((dependency) => dependency.licence === null);

  const obligationMap = new Map();
  const addObligation = (key, record, filesDelta, linesDelta) => {
    const existing = obligationMap.get(key);
    if (existing) {
      existing.files += filesDelta;
      existing.lines += linesDelta;
    } else {
      obligationMap.set(key, { ...record, files: filesDelta, lines: linesDelta });
    }
  };
  for (const entry of classified) {
    if (entry.class === 'own') continue;
    addObligation(
      `${entry.class}\0${entry.source ?? 'unknown'}\0${entry.licence ?? 'unknown'}`,
      {
        class: entry.class,
        source: entry.source,
        licence: entry.licence,
        obligation: entry.obligation,
      },
      1,
      entry.lines,
    );
  }
  for (const dependency of dependencies) {
    addObligation(
      `dependency\0${dependency.name}\0${dependency.licence ?? 'unknown'}`,
      {
        class: 'third-party-dependency',
        source: dependency.name,
        licence: dependency.licence,
        obligation: dependency.obligation,
      },
      0,
      0,
    );
  }
  const obligations = [...obligationMap.values()].sort((a, b) =>
    `${a.class}\0${a.source ?? ''}\0${a.licence ?? ''}`.localeCompare(
      `${b.class}\0${b.source ?? ''}\0${b.licence ?? ''}`,
    ),
  );

  const unknownFiles = classified.filter((entry) => entry.class === 'unknown');
  const ok =
    problems.length === 0 && unknownFiles.length === 0 && unknownDependencies.length === 0;
  return {
    ok,
    problems,
    byClass,
    totalFiles: classified.length,
    totalLines: classified.reduce((sum, entry) => sum + entry.lines, 0),
    classified,
    unknownFiles: unknownFiles.map((entry) => entry.path),
    packages,
    dependencies,
    unknownDependencies: unknownDependencies.map(
      (dependency) => `${dependency.name} (${dependency.manifestPath})`,
    ),
    obligations,
    // The honest headline: derived or licensed material remains until the counts say otherwise.
    licenceFree:
      ok && byClass['derived-base'].files === 0 && byClass['third-party-dependency'].files === 0,
  };
}

/** Human-readable report. The same numbers as the JSON form, never a second set of counts. */
export function formatReport(result) {
  const lines = [];
  lines.push('Licence-exit inventory (explicit manifest evidence only; unknown fails closed)');
  lines.push(`files ${result.totalFiles}, lines ${result.totalLines}`);
  for (const name of classes) {
    const count = result.byClass[name];
    lines.push(`  ${name.padEnd(24)} ${count.files} files, ${count.lines} lines`);
  }
  lines.push(
    `dependencies ${result.dependencies.length} declared, ` +
      `${result.unknownDependencies.length} with unknown licence`,
  );
  lines.push('remaining obligations by source:');
  for (const obligation of result.obligations) {
    lines.push(
      `  [${obligation.class}] ${obligation.source ?? 'unknown'} ` +
        `(${obligation.licence ?? 'licence unknown'}): ${obligation.files} files, ` +
        `${obligation.lines} lines — ${obligation.obligation}`,
    );
  }
  if (result.problems.length > 0) {
    lines.push('manifest problems:');
    for (const problem of result.problems) lines.push(`  ${problem}`);
  }
  if (result.unknownFiles.length > 0) {
    lines.push(`unknown paths (${result.unknownFiles.length}), first 20:`);
    for (const path of result.unknownFiles.slice(0, 20)) lines.push(`  ${path}`);
  }
  lines.push(
    result.licenceFree
      ? 'No derived or third-party material remains in the classified tree.'
      : 'Derived or licensed material remains, or provenance is unknown: not licence-free. ' +
          'Notices stay until the covered code or dependency is actually gone.',
  );
  lines.push(result.ok ? 'OK: everything classified with evidence.' : 'FAIL CLOSED: see above.');
  return lines.join('\n');
}

/** Tracked files with line counts. Binary files count as files with zero lines. */
export function readTree(root) {
  const listed = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  return listed
    .split('\0')
    .filter(Boolean)
    .map((path) => {
      const bytes = readFileSync(join(root, path));
      const binary = bytes.subarray(0, 8000).includes(0);
      const lines = binary ? 0 : bytes.toString('utf8').split('\n').length - 1;
      return { path, lines };
    });
}

function main(argv = process.argv.slice(2)) {
  const value = (flag, fallback) => {
    const index = argv.indexOf(flag);
    return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
  };
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(
      'Usage: node scripts/licence-exit-inventory.mjs [--root DIR] [--manifest FILE] [--json]\n' +
        'Classifies tracked paths by explicit manifest evidence and fails closed (exit 2) ' +
        'while any path or dependency licence is unknown.',
    );
    return 0;
  }
  const root = value('--root', process.cwd());
  const manifestPath = value('--manifest', join(root, 'scripts/licence-exit-manifest.json'));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const packageManifests = packageManifestPaths
    .filter((path) => existsSync(join(root, path)))
    .map((path) => ({ path, json: JSON.parse(readFileSync(join(root, path), 'utf8')) }));
  const result = inventory({ files: readTree(root), manifest, packageManifests });
  if (argv.includes('--json')) {
    const { classified, ...summary } = result;
    console.log(JSON.stringify({ ...summary, classified }, null, 2));
  } else {
    console.log(formatReport(result));
  }
  return result.ok ? 0 : 2;
}

if (process.argv[1]?.endsWith('licence-exit-inventory.mjs')) {
  try {
    process.exit(main());
  } catch (error) {
    // An inventory that fails quietly reads as a clean tree; it must never do that.
    console.error(
      `licence-exit-inventory: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
