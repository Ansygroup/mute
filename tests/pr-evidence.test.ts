import { execFileSync } from 'node:child_process';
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

test('a heading is the same evidence as a bare line, because a heading is how a section is written', () => {
  const command = '`npm test` printed 9 pass';
  for (const head of [
    'Verification: ',
    '## Verification: ',
    '### Verification: ',
    '**Verification:** ',
  ]) {
    const body = `${head}${command}\nAdversarial: tried the empty case and it held.`;
    assert.deepEqual(missingEvidence(body), [], `${head.trim()} should be read as the requirement`);
  }
});

test('the refusal names the forms it accepts, so a heading is not read as missing evidence', () => {
  let stderr = '';
  assert.throws(
    () =>
      execFileSync(process.execPath, ['--experimental-transform-types', 'scripts/pr-evidence.ts'], {
        env: { ...process.env, PR_BODY: 'A body with no evidence at all.' },
        encoding: 'utf8',
        stdio: 'pipe',
      }),
    (error: { status?: number; stderr?: string }) => {
      stderr = error.stderr ?? '';
      return error.status === 1;
    },
    'a body with no evidence is refused',
  );
  assert.match(stderr, /## Verification: /, 'the refusal shows the heading form it accepts');
  assert.match(stderr, /fenced code blocks only/, 'and where it looked');
});

test("a bare Verification line is refused for the line, not for a backtick in someone else's", () => {
  /*
   * The matcher used to capture the indented command under a bare `Verification:` as the value,
   * because `\s` matches a newline and the pattern runs with `m` - so the refusal said the claim had
   * no backticks, when the claim it judged was the command line and not the line the author wrote.
   *
   * Accepting the bare-line-then-command form needs the value read from the block below, which is a
   * different change. This pins the smaller thing that was wrong: the refusal now names the line.
   */
  const body = [
    'Verification:',
    '',
    '    $ node --test tests/thing.test.ts',
    '    # pass 4  # fail 0',
    '',
    'Adversarial: tried the empty case and it held.',
  ].join('\n');
  const missing = missingEvidence(body);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /a line starting with `Verification:`/);
});

test('a bare Verification line with nothing after it is still refused', () => {
  const body = 'Verification:\nAdversarial:';
  assert.equal(missingEvidence(body).length, 2, 'neither requirement carries anything');
});
