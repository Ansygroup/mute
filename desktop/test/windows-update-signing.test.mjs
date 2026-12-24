import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { WINDOWS_INSTALLER_FILE } from '../../src/shared/windows-release.mjs';

// Staging is where an update stops if the bytes do not match the release, and it is where every
// Windows update used to stop: the check demanded a publisher signature the build never had, so the
// verified installer was deleted and thrown away, and the app offered an update it could never
// install. These pin what a staged release has to satisfy, for a signed build and an unsigned one.

const stage = async ({ signing, reject = false, includeRuntime = false } = {}) => {
  const { createHash } = await import('node:crypto');
  const { mkdtemp, readdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { stageWindowsUpdate } = await import('../runtime/windows.mjs');
  const installer = Buffer.from('synthetic Windows installer');
  const runtime = Buffer.from('synthetic Windows runtime pack');
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const directory = await mkdtemp(join(tmpdir(), 'mute-stage-'));
  const candidate = {
    version: '0.11.0',
    source: 'a'.repeat(40),
    ...(signing === undefined ? {} : { signing }),
    installer: {
      file: WINDOWS_INSTALLER_FILE,
      bytes: installer.length,
      sha256: digest(installer),
      url: 'https://updates.example.invalid/installer',
    },
    runtime: {
      file: 'mute-Runtime-win32-x64.tar.gz',
      bytes: runtime.length,
      sha256: digest(runtime),
      url: 'https://updates.example.invalid/runtime',
    },
  };
  const calls = [];
  const staged = await stageWindowsUpdate(candidate, {
    directory,
    resourcesPath: directory,
    fetch: async (url) => new Response(String(url).endsWith('installer') ? installer : runtime),
    includeRuntime,
    unsigned: async (files) => {
      calls.push(files);
      return reject ? files : [];
    },
  }).then(
    (target) => ({ target }),
    (error) => ({ error }),
  );
  return {
    staged,
    calls,
    directory,
    staged: staged,
    files: () => readdir(join(directory, '0.11.0')),
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
};

test('windows update: an unsigned release is staged without a publisher to check', async () => {
  const run = await stage({ signing: 'unsigned' });
  try {
    assert.equal(run.staged.error, undefined, String(run.staged.error));
    assert.deepEqual(run.calls, [], 'an unsigned build has no publisher signature to require');
    assert.ok(
      (await run.files()).includes(WINDOWS_INSTALLER_FILE),
      'the verified installer is kept',
    );
  } finally {
    await run.cleanup();
  }
});

test('windows update: a signed release still has to carry the publisher signature', async () => {
  const run = await stage({ signing: 'artifact-signing', reject: true });
  try {
    assert.match(String(run.staged.error), /not signed by/);
    assert.equal(run.calls.length, 1, 'a signed build is checked');
    assert.ok(
      !(await run.files()).includes(WINDOWS_INSTALLER_FILE),
      'an installer that fails the check is deleted',
    );
  } finally {
    await run.cleanup();
  }
});

test('windows update: a release that does not say how it is signed is refused', async () => {
  const run = await stage({});
  try {
    assert.match(String(run.staged.error), /does not say how it is signed|is invalid/);
    assert.deepEqual(run.calls, []);
  } finally {
    await run.cleanup();
  }
});
