import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { windowsInstallCommand } from '../main/windows-update.mjs';
import { WINDOWS_EXECUTABLE, WINDOWS_INSTALLER_FILE } from '../../src/shared/windows-release.mjs';

// The updater hands a detached PowerShell the work of installing and starting the app again, so
// nothing the person sees reports what it did. Both names it uses have to be the ones the build
// actually writes: the updater once installed the executable the build writes and then started the
// one under the old name, which left a successful update with the app closed and no error anywhere.

const script = (options = {}) => {
  const { args } = windowsInstallCommand({
    directory: 'C:\\Users\\ana\\AppData\\Local\\Mute\\updates\\0.11.0',
    appPath: 'C:\\Users\\ana\\AppData\\Local\\Programs\\Mute\\mute.exe',
    pid: 4242,
    systemRoot: 'C:\\Windows',
    ...options,
  });
  const encoded = args[args.indexOf('-EncodedCommand') + 1];
  return Buffer.from(encoded, 'base64').toString('utf16le');
};

test('windows update: the script starts the executable the packager writes', () => {
  const build = readFileSync(new URL('../scripts/build-windows.mjs', import.meta.url), 'utf8');
  const packaged = /executableName:\s*'([^']+)'/.exec(build)?.[1];
  assert.ok(packaged, 'build-windows.mjs no longer names the executable it packages');
  assert.equal(
    WINDOWS_EXECUTABLE,
    `${packaged}.exe`,
    'the updater starts a different executable than the one the build packages',
  );
  assert.match(script(), new RegExp(`MUTE_UPDATE_TARGET '${WINDOWS_EXECUTABLE}'`));
});

test('windows update: the script installs the release asset into the directory the app runs from', () => {
  const text = script();
  assert.match(text, new RegExp(`MUTE_UPDATE_DIRECTORY '${WINDOWS_INSTALLER_FILE}'`));
  assert.match(text, /-ArgumentList \('\/S \/D=' \+ \$env:MUTE_UPDATE_TARGET\)/);
  assert.match(text, /Wait-Process -Id \(\[int\]\$env:MUTE_UPDATE_PID\) -Timeout 300/);
  assert.match(text, /if \(\$installer\.ExitCode -ne 0\) \{ exit \$installer\.ExitCode \}/);
});

test('windows update: a quit installs without starting the app again', () => {
  const { env } = windowsInstallCommand({
    directory: 'C:\\stage',
    appPath: 'C:\\Programs\\Mute\\mute.exe',
    pid: 7,
    relaunch: false,
  });
  assert.equal(env.MUTE_UPDATE_RELAUNCH, '0');
  assert.equal(
    windowsInstallCommand({
      directory: 'C:\\stage',
      appPath: 'C:\\Programs\\Mute\\mute.exe',
      pid: 7,
    }).env.MUTE_UPDATE_RELAUNCH,
    '1',
  );
});
