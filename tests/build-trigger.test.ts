import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

/*
 * The build trigger: every file the Windows package carries has to be able to start a packaged build.
 *
 * The defect behind this file: #1866 changed `desktop/main/*`, which the packager copies wholesale into
 * the installer, and `windows-build.yml`'s `pull_request` paths did not list it. The change reached the
 * package and no packaged build ran on it, and the first build of that code would have been a tag.
 *
 * A trigger that cannot refuse is not a trigger, so the refusals are the point: an uncovered directory
 * has to stop, and so does a packager this check can no longer read - a check that silently reads an
 * empty set passes on everything.
 */
const run = promisify(execFile);
const script = resolve('scripts/check-build-trigger.mjs');

type Fixture = { filters?: string[]; packager?: string };

const WORKFLOW = (filters: string[]) => `name: windows-build

on:
  pull_request:
    paths:
${filters.map((path) => `      - '${path}'`).join('\n')}
  workflow_dispatch:
`;

const PACKAGER = `for (const path of ['main', 'preload'])
  await copyBundleSource(join(root, 'desktop', path), join(source, path));
const icon = join(root, 'desktop/assets/mute.ico');
`;

function tree(options: Fixture = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'build-trigger-'));
  const write = (path: string, body: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  };
  write(
    'desktop/scripts/engine-source.mjs',
    `export const engineSourcePaths = ['desktop/main/a.mjs', 'desktop/main/b.mjs'];
export const engineSourceBuiltPaths = [];
export function engineSourcePathsFor() {
  return engineSourcePaths;
}
`,
  );
  write('desktop/main/a.mjs', "import { b } from './b.mjs';\nexport const a = b;\n");
  write('desktop/main/b.mjs', 'export const b = 1;\n');
  write('desktop/scripts/build-windows.mjs', options.packager ?? PACKAGER);
  write('.github/workflows/windows-build.yml', WORKFLOW(options.filters ?? ['desktop/**']));
  return root;
}

async function check(root: string) {
  return run(process.execPath, [script, '--root', root]);
}

test('a filter that covers everything the package carries passes', async () => {
  const root = tree({ filters: ['desktop/**', 'src/**'] });
  const { stdout } = await check(root);
  assert.match(stdout, /cover all \d+ files the Windows package carries/);
});

test('a carried directory the filter does not list refuses, and names the directory', async () => {
  const root = tree({ filters: ['package.json'] });
  await assert.rejects(
    () => check(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /are outside .*windows-build\.yml's pull_request paths/);
      assert.match(error.stderr, /desktop\/main\/ - \d+ file\(s\), e\.g\. desktop\/main\//);
      assert.match(
        error.stderr,
        /desktop\/assets\/ - 1 file\(s\), e\.g\. desktop\/assets\/mute\.ico/,
      );
      assert.match(error.stderr, /desktop\/preload\/ - 0 file\(s\), the directory itself/);
      return true;
    },
  );
});

test('a packager this check can no longer read refuses instead of passing on an empty set', async () => {
  const root = tree({ packager: "await copyBundleSource('somewhere', 'elsewhere');\n" });
  await assert.rejects(
    () => check(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /no longer has a `for \(const path of \[\.\.\.\]\)` loop/);
      return true;
    },
  );
});

test('a workflow with no pull_request paths refuses, because nothing could start a build', async () => {
  const root = tree();
  rmSync(join(root, '.github/workflows/windows-build.yml'));
  writeFileSync(
    join(root, '.github/workflows/windows-build.yml'),
    'name: windows-build\non:\n  push:\n',
  );
  await assert.rejects(
    () => check(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /no pull_request block/);
      return true;
    },
  );
});
