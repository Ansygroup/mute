// What the package can actually resolve. desktop/main ships as resources/app/main and desktop/preload
// beside it; anything they import has to live under desktop/ or be a package, because the repository's
// src/ tree is not there. The installer contains resources/engine/src/shared, so a shared module is
// reachable from the engine and not from the app.
//
// This is the check that would have caught the startup crash: windows-update.mjs gained an import of
// ../../src/shared/windows-release.mjs, which resolves in the repository and nowhere in the installed
// app, and the app died on launch with a module-not-found dialog before it wrote a profile, opened a
// port or answered a quit.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The one exception, and it is not shipped: feedback.mjs is the development entry that registers the
// TypeScript loader and imports src/server directly, which is what a development checkout is for.
const developmentOnly = new Set(['feedback.mjs']);

test('no shipped desktop module imports from outside desktop/', async () => {
  const offenders = [];
  for (const directory of ['main', 'preload']) {
    for (const name of await readdir(join(desktop, directory))) {
      if (!name.endsWith('.mjs') || developmentOnly.has(name)) continue;
      const source = await readFile(join(desktop, directory, name), 'utf8');
      for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
        const specifier = match[1];
        if (!specifier.startsWith('.')) continue;
        const resolved = resolve(join(desktop, directory), specifier);
        if (!resolved.startsWith(desktop))
          offenders.push(`${directory}/${name} imports ${specifier}`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `a packaged module cannot resolve these:\n${offenders.join('\n')}`,
  );
});

test('the updater names the same assets the shared module names', async () => {
  const shared = await import('../../src/shared/windows-release.mjs');
  const updater = await import('../main/windows-update.mjs');
  // The updater keeps its own copy so the package can resolve it; these two must not drift.
  assert.equal(updater.WINDOWS_EXECUTABLE ?? 'mute.exe', shared.WINDOWS_EXECUTABLE);
  assert.match(
    await readFile(join(desktop, 'main', 'windows-update.mjs'), 'utf8'),
    /mute-Setup-x64\.exe/,
  );
  assert.equal(shared.WINDOWS_INSTALLER_FILE, 'mute-Setup-x64.exe');
});
