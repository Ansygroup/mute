import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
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

test('a fenced example is not evidence, so the template nobody filled in is refused', () => {
  const template = readFileSync(
    new URL('../.github/pull_request_template.md', import.meta.url),
    'utf8',
  );
  const missing = missingEvidence(template);
  assert.equal(missing.length, 2);
  assert.match(missing[0], /^Verification: /);
  assert.match(missing[1], /^Adversarial: /);
});

test('a real pair beside a fenced example still passes', () => {
  const body = [
    'The format looks like this:',
    '```',
    'Verification: `pnpm test` printed `pass 1`.',
    '```',
    'Verification: `pnpm exec tsx --test tests/pr-evidence.test.ts` printed `# pass 9`.',
    'Adversarial: an untouched template and a fenced-only body were both refused.',
  ].join('\n');
  assert.deepEqual(missingEvidence(body), []);
});

test('a fence that is never closed swallows the rest, so it cannot pass', () => {
  const body = [
    'Notes',
    '```',
    'Verification: `pnpm test` printed `pass 1`.',
    'Adversarial: this line is inside the fence, so it shows nothing.',
  ].join('\n');
  assert.equal(missingEvidence(body).length, 2);
});

test('a bulleted line is refused, because the template says it is', () => {
  const body =
    '- Verification: `pnpm test` printed `pass 1`.\n' +
    '- Adversarial: the bullet was accepted until this case existed.';
  assert.equal(missingEvidence(body).length, 2);
});
