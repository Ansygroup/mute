import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WINDOWS_INSTALLER_FILE, WINDOWS_RUNTIME_FILE } from '../../src/shared/windows-release.mjs';
import { stageWindowsUpdate } from '../runtime/windows.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'mute-windows-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function release(installerFile, runtimeFile) {
  const installer = Buffer.from('synthetic Windows installer');
  const runtime = Buffer.from('synthetic Windows runtime pack');
  return {
    installer,
    runtime,
    candidate: {
      version: '0.2.0',
      // stageWindowsUpdate refuses a candidate that carries no signing verdict, and that check was
      // added to the runtime after this fixture was written. The verdict is not what these two
      // cases are about: they are about the asset names the updater stages and the ones it refuses.
      signing: 'unsigned',
      installer: { file: installerFile, bytes: installer.length, sha256: digest(installer) },
      runtime: { file: runtimeFile, bytes: runtime.length, sha256: digest(runtime) },
    },
  };
}

test('the updater stages the asset names the Windows build publishes', async (t) => {
  const root = await directory(t);
  const { installer, runtime, candidate } = release(WINDOWS_INSTALLER_FILE, WINDOWS_RUNTIME_FILE);
  const staged = join(root, candidate.version);
  await mkdir(staged, { recursive: true });
  await writeFile(join(staged, WINDOWS_INSTALLER_FILE), installer);
  await writeFile(join(staged, WINDOWS_RUNTIME_FILE), runtime);
  const target = await stageWindowsUpdate(candidate, {
    directory: root,
    resourcesPath: root,
    fetch: () => assert.fail('A staged file needs no download.'),
    unsigned: async () => [],
  });
  assert.equal(target, staged);
});

test('the updater refuses the upstream asset names a release no longer publishes', async (t) => {
  const root = await directory(t);
  const { candidate } = release('nod-Setup-x64.exe', 'nod-Runtime-win32-x64.tar.gz');
  await assert.rejects(
    stageWindowsUpdate(candidate, {
      directory: root,
      resourcesPath: root,
      fetch: () => assert.fail('An invalid update is never downloaded.'),
      unsigned: async () => [],
    }),
    /The Mute update is invalid/,
  );
});
