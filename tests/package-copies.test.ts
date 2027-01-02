import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

/*
 * Every file the packager copies is the file in the checkout.
 *
 * The defect behind this file: `windows-build.yml` compared two hand-named files - `main.mjs` and
 * `assets.mjs` - and nothing else. A file added to `desktop/main`, or a path the engine list started
 * carrying, shipped unverified. On 2027-01-02 the preparation child lived in the app tree while the
 * core it imports shipped in the engine tree, and the packaged app died on its first import with exit 1
 * and no message. Two names on a list are a check that stops being true the moment somebody adds a
 * third, so this walks the copy instead.
 */
const run = promisify(execFile);
const script = resolve('scripts/check-package-copies.mjs');

type Fixture = { stale?: string; missing?: string };

function tree(options: Fixture = {}): { root: string; application: string } {
  const root = mkdtempSync(join(tmpdir(), 'package-copies-'));
  const application = join(root, 'dist/windows/mute-win32-x64');
  const write = (path: string, body: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  };
  write(
    'desktop/scripts/engine-source.mjs',
    `export const engineSourcePaths = ['desktop/main/engine.mjs', 'desktop/runtime/index.mjs'];
export const engineSourceBuiltPaths = [];
export function engineSourcePathsFor() {
  return engineSourcePaths;
}
`,
  );
  write('desktop/main/main.mjs', 'export const main = 1;\n');
  write('desktop/main/engine.mjs', 'export const engine = 1;\n');
  write('desktop/main/prepare-image.mjs', 'export const prepare = 1;\n');
  write('desktop/preload/preload.mjs', 'export const preload = 1;\n');
  write('desktop/runtime/index.mjs', 'export const runtime = 1;\n');

  const copies: [string, string][] = [
    ['resources/app/main/main.mjs', 'desktop/main/main.mjs'],
    ['resources/app/main/engine.mjs', 'desktop/main/engine.mjs'],
    ['resources/app/main/prepare-image.mjs', 'desktop/main/prepare-image.mjs'],
    ['resources/app/preload/preload.mjs', 'desktop/preload/preload.mjs'],
    ['resources/engine/desktop/main/engine.mjs', 'desktop/main/engine.mjs'],
    ['resources/engine/desktop/runtime/index.mjs', 'desktop/runtime/index.mjs'],
  ];
  for (const [packaged, source] of copies) {
    if (packaged === options.missing) continue;
    const body =
      packaged === options.stale ? 'export const stale = 1;\n' : read(join(root, source));
    mkdirSync(dirname(join(application, packaged)), { recursive: true });
    writeFileSync(join(application, packaged), body);
  }
  return { root, application };
}

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

async function check(root: string, application: string) {
  return run(process.execPath, [script, '--root', root, '--application', application]);
}

test('a packaged tree that matches the checkout passes', async () => {
  const { root, application } = tree();
  const { stdout } = await check(root, application);
  assert.match(stdout, /all 6 files the packager copies match the checkout/);
});

test('a stale copy refuses and names the file', async () => {
  const { root, application } = tree({ stale: 'resources/app/main/prepare-image.mjs' });
  await assert.rejects(
    () => check(root, application),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(
        error.stderr,
        /resources\/app\/main\/prepare-image\.mjs is not desktop\/main\/prepare-image\.mjs/,
      );
      return true;
    },
  );
});

test('a copy that was never made refuses and names what is missing', async () => {
  const { root, application } = tree({ missing: 'resources/engine/desktop/runtime/index.mjs' });
  await assert.rejects(
    () => check(root, application),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /resources\/engine\/desktop\/runtime\/index\.mjs is missing/);
      return true;
    },
  );
});

/*
 * A directory that cannot be listed used to come back as an empty list, so a renamed `desktop/main`
 * removed every module from the comparison and the check still said every file matched. The count in
 * the pass line is the only place that showed it, and nobody reads a number they expect.
 */
test('a checkout with no desktop/main refuses rather than comparing the rest', async () => {
  const { root, application } = tree();
  rmSync(join(root, 'desktop/main'), { recursive: true, force: true });
  await assert.rejects(
    () => check(root, application),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /the checkout has no desktop\/main to compare/);
      return true;
    },
  );
});

test('a checkout with an empty desktop/preload refuses rather than comparing the rest', async () => {
  const { root, application } = tree();
  rmSync(join(root, 'desktop/preload/preload.mjs'), { force: true });
  await assert.rejects(
    () => check(root, application),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /desktop\/preload carries no files at all/);
      return true;
    },
  );
});

test('a preload directory of .cjs files is compared, not refused', async () => {
  /*
   * The real tree: desktop/preload holds engine.cjs and index.cjs and no .mjs at all, and the check
   * used to refuse it - so every packaged Windows build failed on a directory that was correct. The
   * set to compare is every file the packager copies, and this is the fixture that says so.
   */
  const { root, application } = tree();
  rmSync(join(root, 'desktop/preload/preload.mjs'), { force: true });
  writeFileSync(join(root, 'desktop/preload/engine.cjs'), 'module.exports = {};\n');
  await assert.rejects(
    () => check(root, application),
    (error: { code: number; stderr: string }) => {
      // Compared, not refused: the .cjs file is looked for in the package and named as missing,
      // which is exit 1. A refusal would be exit 2 and would say the directory carries no files.
      assert.equal(error.code, 1);
      assert.match(error.stderr, /resources\/app\/preload\/engine\.cjs is missing/);
      return true;
    },
  );
});

test('no application refuses rather than comparing nothing', async () => {
  await assert.rejects(
    () => run(process.execPath, [script, '--root', resolve('.')]),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /no --application was given/);
      return true;
    },
  );
});
