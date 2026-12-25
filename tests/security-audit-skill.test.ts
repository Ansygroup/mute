import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { coreSkills } from '../src/runtime/prompt.ts';
import { createSkillLibrary } from '../src/providers/pi/skills.ts';

const skillRoot = fileURLToPath(new URL('../src/runtime/skills/', import.meta.url));
const skillDir = join(skillRoot, 'security-audit');
const checksums = fileURLToPath(
  new URL('../third_party/security-audit/CHECKSUMS.sha256', import.meta.url),
);

function walk(directory: string, prefix = ''): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(directory, entry.name), join(prefix, entry.name))
      : [join(prefix, entry.name)],
  );
}

test('the catalog offers the vendored audit skill and names where it came from', () => {
  const library = createSkillLibrary(skillRoot, coreSkills);
  const entry = library.catalog.find(({ name }) => name === 'security-audit');
  assert.ok(entry, 'security-audit is missing from the skill catalog');
  // The trigger is the description: a request like "security audit this codebase" has to match it.
  for (const phrase of [
    'security audit',
    'codebase',
    'Cloudflare',
    'MIT',
    'locally modified',
  ])
    assert.ok(
      entry.description.toLowerCase().includes(phrase.toLowerCase()),
      `the catalog description does not mention "${phrase}"`,
    );
  const guide = library.read('security-audit');
  assert.ok(guide.content.startsWith('---'), 'the guide does not open with its frontmatter');
  assert.ok(guide.content.includes('# Security Audit'), 'the guide body is not the upstream one');
});

test('every vendored file still matches the pinned checksums', () => {
  const listed = readFileSync(checksums, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, ...rest] = line.trim().split(/\s+/);
      return { hash, file: rest.join(' ') };
    });
  const present = walk(skillDir)
    .filter((file) => file !== 'VENDOR.json')
    .sort();
  assert.deepEqual(
    present,
    listed.map(({ file }) => file).sort(),
    'the files in the skill directory differ from CHECKSUMS.sha256',
  );
  for (const { hash, file } of listed) {
    const path = join(skillDir, file);
    assert.ok(statSync(path).isFile(), `${file} is not a regular file`);
    assert.equal(
      createHash('sha256').update(readFileSync(path)).digest('hex'),
      hash,
      `${file} differs from CHECKSUMS.sha256; update the pin with the change`,
    );
  }
});

test('both validators run on a small fixture and refuse a broken one', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mute-security-audit-'));
  const valid = join(directory, 'valid.json');
  const broken = join(directory, 'broken.json');
  writeFileSync(valid, '[]');
  writeFileSync(broken, JSON.stringify([{ id: 'x' }]));
  for (const validator of ['validate-findings.cjs', 'validate-coverage-ledger.cjs']) {
    const path = join(skillDir, validator);
    const passed = spawnSync(process.execPath, [path, valid], { encoding: 'utf8' });
    assert.equal(
      passed.status,
      0,
      `${validator} refused a valid file: ${passed.stdout}${passed.stderr}`,
    );
    assert.match(passed.stdout, /^PASS:/, `${validator} did not report a pass`);
    const refused = spawnSync(process.execPath, [path, broken], { encoding: 'utf8' });
    const said = `${refused.stdout}${refused.stderr}`;
    assert.equal(refused.status, 1, `${validator} accepted a broken file: ${said}`);
    assert.match(said, /FAIL/, `${validator} did not report a failure`);
  }
});
