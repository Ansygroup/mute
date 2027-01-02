import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

/*
 * A module that loads can still die on the file it expects beside it.
 *
 * The module walker follows imports and fork paths, so it never opens the question this check answers:
 * the app builds paths at runtime and a missing one of those is not a module-not-found at load, it is a
 * throw on the first line of `main.mjs` or a dialog with no icon. The dialog case is real: the artifact
 * dialog resizes `join(desktopRoot, 'assets/mute-macos.png')` with `nativeImage.createFromPath(...)
 * .resize(...)`, which throws on an empty image, and only `main` and `preload` were ever copied.
 */
const run = promisify(execFile);
const script = resolve('scripts/check-packaged-paths.mjs');

const MODULE = `import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engineRoot = app.isPackaged
  ? join(process.resourcesPath, 'engine')
  : resolve(desktopRoot, '..');
const icon = join(desktopRoot, 'assets', 'mute-macos.png');
const page = app.isPackaged ? join(desktopRoot, 'ui', 'index.html') : join(engineRoot, 'dist', 'desktop-ui', 'index.html');
const agentDesktop = app.isPackaged
  ? join(process.resourcesPath, 'agent-desktop')
  : join(desktopRoot, 'node_modules', 'agent-desktop', 'bin');
`;

type Fixture = { missing?: string };

function tree(options: Fixture = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'package-paths-'));
  const application = join(root, 'mute-win32-x64');
  const write = (path: string, body = 'x') => {
    mkdirSync(dirname(join(application, path)), { recursive: true });
    writeFileSync(join(application, path), body);
  };
  write('resources/app/main/main.mjs', MODULE);
  write('resources/app/assets/mute-macos.png');
  if (options.missing !== 'resources/app/ui/index.html') write('resources/app/ui/index.html');
  return application;
}

async function check(application: string) {
  return run(process.execPath, [script, '--application', application]);
}

test('a packaged tree that carries every path it asks for passes', async () => {
  const { stdout } = await check(tree());
  assert.match(stdout, /all 2 runtime paths the packaged code builds exist/);
  assert.match(stdout, /2 known dev-only/);
});

test('a missing runtime path refuses and names it', async () => {
  const application = tree({ missing: 'resources/app/ui/index.html' });
  await assert.rejects(
    () => check(application),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /main\.mjs:\d+ needs resources\/app\/ui\/index\.html/);
      return true;
    },
  );
});

test('a development-only path on the known list does not fail the build', async () => {
  const { stdout } = await check(tree());
  assert.doesNotMatch(stdout, /node_modules/);
});

test('no application refuses rather than checking nothing', async () => {
  await assert.rejects(
    () => run(process.execPath, [script]),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /no --application was given/);
      return true;
    },
  );
});
