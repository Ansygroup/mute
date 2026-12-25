import assert from 'node:assert/strict';
import test from 'node:test';

// @ts-expect-error the inventory is plain .mjs with no declarations; the tests below pin its shape.
import {
  classifyPath,
  formatReport,
  inventory,
  validateManifest,
} from '../scripts/licence-exit-inventory.mjs';

/*
 * These tests pin the honesty rule, not a count of this tree. The tree is supposed to change as
 * derived code is replaced and dependencies are removed, so a test that asserted today's numbers
 * would fail on every good commit. What must never change quietly is the direction of the
 * default: no evidence means unknown, unknown means failure, and a missing notice never reads
 * as a licence exit.
 */

const rule = (overrides: Record<string, unknown>) => ({
  source: 'example source',
  licence: 'Apache-2.0',
  evidence: 'example evidence',
  obligation: 'keep the notice while the code remains',
  ...overrides,
});

const manifest = {
  rules: [
    rule({ path: 'LICENSES/Apache-2.0.txt', class: 'derived-base' }),
    rule({ prefix: 'src/derived/', class: 'derived-base' }),
    rule({ prefix: 'src/derived/rewritten/', class: 'own', licence: 'project licence' }),
    rule({ path: 'src/derived/rewritten/kept.ts', class: 'derived-base' }),
    rule({ prefix: 'vendor/', class: 'third-party-dependency', licence: 'MIT' }),
  ],
  dependencyLicences: {
    'known-dep': { licence: 'MIT', evidence: 'synthetic fixture record' },
  },
};

test('a path with no manifest evidence is unknown, whatever its name', () => {
  const entry = classifyPath('src/mute-brand-new-name.ts', manifest);
  assert.equal(entry.class, 'unknown');
  assert.equal(entry.licence, null);
});

test('exact rules beat prefixes and the longest prefix wins', () => {
  assert.equal(classifyPath('src/derived/old.ts', manifest).class, 'derived-base');
  assert.equal(classifyPath('src/derived/rewritten/new.ts', manifest).class, 'own');
  assert.equal(classifyPath('src/derived/rewritten/kept.ts', manifest).class, 'derived-base');
});

test('equal-specificity rules that disagree fail closed as unknown', () => {
  const conflicting = {
    rules: [
      rule({ prefix: 'src/', class: 'own' }),
      rule({ prefix: 'src/', class: 'derived-base' }),
    ],
    dependencyLicences: {},
  };
  const entry = classifyPath('src/anything.ts', conflicting);
  assert.equal(entry.class, 'unknown');
  assert.match(entry.evidence, /disagree/);
});

test('a rule without evidence, source, licence or obligation is a manifest problem', () => {
  const problems = validateManifest({
    rules: [{ path: 'a.ts', class: 'own', source: 'x', licence: 'MIT' }],
    dependencyLicences: { dep: { licence: 'MIT' } },
  });
  assert.ok(problems.some((problem: string) => problem.includes('evidence')));
  assert.ok(problems.some((problem: string) => problem.includes('obligation')));
  assert.ok(problems.some((problem: string) => problem.includes('dependencyLicences[dep]')));
  assert.deepEqual(validateManifest(manifest), []);
});

test('counts files and lines by class and aggregates obligations by source', () => {
  const result = inventory({
    files: [
      { path: 'LICENSES/Apache-2.0.txt', lines: 200 },
      { path: 'src/derived/old.ts', lines: 50 },
      { path: 'src/derived/rewritten/new.ts', lines: 30 },
      { path: 'vendor/lib.js', lines: 10 },
      { path: 'src/unrecorded.ts', lines: 5 },
    ],
    manifest,
    packageManifests: [],
  });
  assert.equal(result.totalFiles, 5);
  assert.equal(result.totalLines, 295);
  assert.deepEqual(result.byClass['derived-base'], { files: 2, lines: 250 });
  assert.deepEqual(result.byClass.own, { files: 1, lines: 30 });
  assert.deepEqual(result.byClass['third-party-dependency'], { files: 1, lines: 10 });
  assert.deepEqual(result.byClass.unknown, { files: 1, lines: 5 });
  const derived = result.obligations.find(
    (obligation: { class: string }) => obligation.class === 'derived-base',
  );
  assert.equal(derived.files, 2);
  assert.equal(derived.lines, 250);
  assert.equal(result.ok, false);
  assert.deepEqual(result.unknownFiles, ['src/unrecorded.ts']);
  assert.equal(result.licenceFree, false);
});

test('a package licence is never lent to its dependencies', () => {
  const result = inventory({
    files: [{ path: 'src/derived/rewritten/new.ts', lines: 1 }],
    manifest,
    packageManifests: [
      {
        path: 'package.json',
        json: {
          name: 'synthetic',
          license: 'Apache-2.0',
          dependencies: { 'known-dep': '1.0.0', 'mystery-dep': '2.0.0' },
        },
      },
    ],
  });
  assert.equal(result.packages[0].declaredLicence, 'Apache-2.0');
  const known = result.dependencies.find(
    (dependency: { name: string }) => dependency.name === 'known-dep',
  );
  const mystery = result.dependencies.find(
    (dependency: { name: string }) => dependency.name === 'mystery-dep',
  );
  assert.equal(known.licence, 'MIT');
  assert.equal(mystery.licence, null);
  assert.deepEqual(result.unknownDependencies, ['mystery-dep (package.json)']);
  assert.equal(result.ok, false);
});

test('only a fully classified own tree may read as licence-free', () => {
  const clean = inventory({
    files: [{ path: 'src/derived/rewritten/new.ts', lines: 3 }],
    manifest,
    packageManifests: [],
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.licenceFree, true);
  assert.match(formatReport(clean), /No derived or third-party material remains/);

  const derived = inventory({
    files: [{ path: 'src/derived/old.ts', lines: 3 }],
    manifest,
    packageManifests: [],
  });
  assert.equal(derived.ok, true);
  assert.equal(derived.licenceFree, false);
  assert.match(formatReport(derived), /not licence-free/);
  assert.match(formatReport(derived), /Notices stay/);
});

test('seeded dependency licences carry evidence and leave docs unknown', async () => {
  const { readFileSync } = await import('node:fs');
  const seeded = JSON.parse(
    readFileSync(new URL('../scripts/licence-exit-manifest.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(validateManifest(seeded), []);
  const records = Object.values(seeded.dependencyLicences) as Array<{
    licence: string;
    evidence: string;
  }>;
  assert.ok(records.length > 0);
  for (const record of records) {
    assert.match(record.evidence, /installed manifest .*package\.json license field/);
  }
  // The docs/ tree was not installed when this was seeded, so its dependencies
  // must stay unseeded and therefore unknown (fail closed), never guessed.
  for (const name of ['astro', 'mermaid', 'sharp']) {
    assert.equal(seeded.dependencyLicences[name], undefined);
  }
});
