import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claimsTestsRan, verifyClaims } from '../src/server/task-verify.ts';

async function workspace() {
  return await mkdtemp(join(tmpdir(), 'mute-verify-'));
}

const now = Date.now();

test('a file the note names has to be there and to have been touched', async (t) => {
  const dir = await workspace();
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src/fresh.ts'), 'export {};\n');
  await writeFile(join(dir, 'src/old.ts'), 'export {};\n');
  const old = new Date(now - 3 * 60 * 60_000);
  await utimes(join(dir, 'src/old.ts'), old, old);
  const defects = await verifyClaims({
    result: 'Updated src/fresh.ts, src/old.ts and src/gone.ts.',
    workspace: dir,
    since: now - 60_000,
    git: async () => true,
  });
  assert.deepEqual(
    defects.map((defect) => defect.code),
    ['file-untouched', 'file-missing'],
  );
  assert.match(defects[0]!.detail, /src\/old\.ts/);
});

test('a path a tool call touched counts without looking at the clock', async (t) => {
  const dir = await workspace();
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'old.ts'), 'export {};\n');
  const old = new Date(now - 3 * 60 * 60_000);
  await utimes(join(dir, 'old.ts'), old, old);
  const defects = await verifyClaims({
    result: 'Updated old.ts.',
    workspace: dir,
    since: now - 60_000,
    touched: ['old.ts'],
    git: async () => true,
  });
  assert.deepEqual(defects, []);
});

test('a commit the note names has to be in the repo', async () => {
  const inRepo = (args: string[]) => args[0] === 'rev-parse';
  const defects = await verifyClaims({
    result: 'Committed as 1a2b3c4d and pushed.',
    workspace: tmpdir(),
    since: now,
    git: async (args) => inRepo(args),
  });
  assert.deepEqual(
    defects.map((defect) => defect.code),
    ['commit-missing'],
  );
  const ok = await verifyClaims({
    result: 'Committed as 1a2b3c4d.',
    workspace: tmpdir(),
    since: now,
    git: async () => true,
  });
  assert.deepEqual(ok, []);
});

test('an id in the note is not a commit claim where there is no repo to check it in', async () => {
  const defects = await verifyClaims({
    result: 'Paused Synthetic delta, ref 3f2a1b9c4d5e.',
    workspace: tmpdir(),
    since: now,
    git: async () => false,
  });
  assert.deepEqual(defects, [], 'a workspace with no repo cannot call an id a missing commit');
});

test('tests are only run when the note claims them and the workspace defines one', async () => {
  assert.equal(claimsTestsRan('Ran the tests and they pass.'), true);
  assert.equal(claimsTestsRan('48 tests pass.'), true);
  assert.equal(claimsTestsRan('Wrote the module.'), false);
  const base = { workspace: tmpdir(), since: now, git: async () => true };
  const failing = await verifyClaims({
    ...base,
    result: 'Ran the tests, 48 pass.',
    testCommand: 'npm test',
    tests: async () => ({ ok: false, output: 'not ok 1 - boom' }),
  });
  assert.deepEqual(
    failing.map((defect) => defect.code),
    ['tests-failed'],
  );
  assert.match(failing[0]!.detail, /not ok 1 - boom/);
  const quiet = await verifyClaims({
    ...base,
    result: 'Ran the tests, 48 pass.',
    tests: async () => {
      throw new Error('no command, no run');
    },
  });
  assert.deepEqual(quiet, [], 'a workspace without a test command runs nothing');
  const unclaimed = await verifyClaims({
    ...base,
    result: 'Wrote the module.',
    testCommand: 'npm test',
    tests: async () => ({ ok: false }),
  });
  assert.deepEqual(unclaimed, [], 'a note that claims no tests runs nothing');
});
