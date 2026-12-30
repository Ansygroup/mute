import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { missingEvidence } from '../scripts/pr-evidence.ts';

test('a body with no evidence is refused, and says which lines are missing', () => {
  const missing = missingEvidence('A skill body is scanned before install.');
  assert.equal(missing.length, 2);
  assert.match(missing[0], /^Verification: /);
  assert.match(missing[1], /^Adversarial: /);
});

test('a verification claim with no command or output line is refused', () => {
  const body = 'Verification: I ran the tests and they pass.\nAdversarial: none found this time.';
  assert.deepEqual(missingEvidence(body), [
    'Verification: a claim without a command or an output line in backticks',
  ]);
});

test('a body that shows a command and names the case passes', () => {
  const body =
    'Verification: `pnpm test tests/skill-body-scan.test.ts` printed `pass 6 / fail 0`.\n' +
    'Adversarial: a skill that calls `notion_put_page` without declaring it was refused.';
  assert.deepEqual(missingEvidence(body), []);
});

test('a bare heading is not evidence', () => {
  assert.equal(missingEvidence('Verification:\nAdversarial:').length, 2);
});

test('the refusal says the line has to start with the requirement name', () => {
  const headings =
    '## Verification\n\n`pnpm test` printed `pass 6 / fail 0`.\n\n## Adversarial\n\nnone found.';
  const missing = missingEvidence(headings);
  assert.equal(missing.length, 2);
  assert.match(missing[0], /a line starting with `Verification:`/);
  assert.match(missing[1], /a line starting with `Adversarial:`/);
});

test('the body can arrive as a file, which is how the gate reads the one the pull request carries', () => {
  const root = mkdtempSync(join(tmpdir(), 'pr-evidence-'));
  const file = join(root, 'pr-body.md');
  writeFileSync(
    file,
    'Verification: `pnpm test tests/pr-evidence.test.ts` printed `pass 9 / fail 0`.\n' +
      'Adversarial: a body with the lines removed was refused.\n',
  );
  const refused = spawnSync(
    process.execPath,
    ['--experimental-transform-types', 'scripts/pr-evidence.ts'],
    {
      encoding: 'utf8',
      env: { ...process.env, PR_BODY: undefined, PR_BODY_FILE: join(root, 'missing.md') },
    },
  );
  assert.equal(refused.status, 2, 'a body file that is not there is an empty body');
  const accepted = spawnSync(
    process.execPath,
    ['--experimental-transform-types', 'scripts/pr-evidence.ts'],
    {
      encoding: 'utf8',
      env: { ...process.env, PR_BODY: undefined, PR_BODY_FILE: file },
    },
  );
  assert.equal(accepted.status, 0, accepted.stderr);
});
