import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

/*
 * The live-turn sanitize step ran its own copy of the evidence check, and both halves of that copy
 * were wrong in ways nobody could see from a green run.
 *
 * Measured 2027-01-02 by running this step's own body over fixtures: a token holding `/` made the
 * `sed -E "s/$key/REDACTED/g"` expression invalid, `|| true` swallowed the error, the evidence log
 * was written empty, and the `grep -rlF` after it read that empty file as clean - so a run would
 * upload a 0-byte log as its evidence and the record step would then report "no report" about a
 * measurement that had in fact happened. And `test -n "$key" || exit 1` failed the step when the
 * token was empty, which is the behaviour `scripts/check-evidence-access.sh` was written to remove
 * from first-run.yml on 2 January, after three runs went red on the step that runs *after* their
 * real failure.
 *
 * The check here is the step, not a grep of the step's text: the run block is cut out of the
 * workflow and executed with fixtures, so a future rewrite that keeps the words but changes what
 * they do is caught.
 */
const workflow = readFileSync(
  new URL('../.github/workflows/live-turn.yml', import.meta.url),
  'utf8',
);
const marker = '- name: Prove the evidence carries no access value';
const start = workflow.indexOf(marker);
assert.notEqual(start, -1, 'the live-turn workflow has no evidence sanitize step');
const afterMarker = workflow.slice(start + marker.length);
const next = afterMarker.search(/\n {6}- /);
const step = next === -1 ? afterMarker : afterMarker.slice(0, next);
const runBlock = step.slice(step.indexOf('run: |') + 'run: |'.length);
const body = runBlock
  .split('\n')
  .map((line) => line.replace(/^ {10}/, ''))
  .join('\n');

type Run = { status: number | null; stdout: string; stderr: string };

function runStep(
  files: Record<string, string>,
  env: Record<string, string> = {},
): Run & { dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'live-turn-evidence-'));
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  copyFileSync(
    new URL('../scripts/check-evidence-access.sh', import.meta.url),
    join(dir, 'scripts', 'check-evidence-access.sh'),
  );
  mkdirSync(join(dir, 'live-turn-evidence'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const result = spawnSync('bash', ['-e', '-c', body], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, MUTE_AUTH_TOKEN: '', ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, dir };
}

test('the step is the shared check, not a copy of it', () => {
  assert.match(body, /bash scripts\/check-evidence-access\.sh mute\.log live-turn-evidence/);
  assert.doesNotMatch(body, /s\/\$key\//, 'the token is not interpolated into a sed expression');
  assert.doesNotMatch(body, /test -n "\$key"/, 'an absent token is not a failed run');
});

test('no token and no access line in the log is not a failure', () => {
  const run = runStep({ 'mute.log': 'starting mute\n' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no access value in the boot log, and none in the evidence/);
});

test('a token holding a slash still leaves the evidence log intact and redacted', () => {
  const run = runStep(
    { 'mute.log': 'ready at http://host/#access=a+b/c=d\n' },
    { MUTE_AUTH_TOKEN: 'a+b/c=d' },
  );
  assert.equal(run.status, 0, run.stderr);
  const evidence = readFileSync(join(run.dir, 'live-turn-evidence', 'mute.log'), 'utf8');
  assert.notEqual(evidence.length, 0, 'the evidence log was written empty and read as clean');
  assert.match(evidence, /#access=REDACTED/);
});

test('the access value in another evidence file refuses the upload', () => {
  const run = runStep(
    {
      'mute.log': 'ready at http://host/#access=tok123\n',
      'live-turn-evidence/report.json': '{"authorization":"Bearer tok123"}',
    },
    { MUTE_AUTH_TOKEN: 'tok123' },
  );
  assert.equal(run.status, 1);
  assert.match(run.stdout, /the access value is in the evidence/);
});

test('the encoded access value refuses the upload too', () => {
  const run = runStep(
    {
      'mute.log': 'ready at http://host/#access=a+b/c=d\n',
      'live-turn-evidence/report.json': '{"url":"http://host/?access=a%2Bb%2Fc%3Dd"}',
    },
    { MUTE_AUTH_TOKEN: 'a+b/c=d' },
  );
  assert.equal(run.status, 1);
  assert.match(run.stdout, /encoded access value/);
});
