// A release can carry the runtime as one file or split into parts. The updater only knew the one
// file, and every split release answered 404 for the address it asked for - measured on
// mute-v0.10.31, where `mute-Runtime-win32-x64.tar.gz` 404s and `.part1` answers 200. These tests
// hold both shapes, because a fix that only worked for the split would break every release that
// carries the file whole.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { stageWindowsUpdate } from '../runtime/windows.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

const installer = Buffer.from('the installer');
const first = Buffer.from('the first half of the runtime');
const second = Buffer.from(' and the second half');
const whole = Buffer.concat([first, second]);

// The release serves each address by name, the way a release does: a part is a file of its own, and
// the whole-file address only answers when the release actually carries one.
const release = (files) => {
  const asked = [];
  const fetch = async (url) => {
    const name = String(url).split('/').pop();
    asked.push(decodeURIComponent(name));
    const body = files[decodeURIComponent(name)];
    if (!body) return new Response('not found', { status: 404 });
    return new Response(body);
  };
  return { fetch, asked };
};

const candidate = (overrides = {}) => ({
  version: '0.10.32',
  signing: 'unsigned',
  installer: {
    file: 'mute-Setup-x64.exe',
    bytes: installer.length,
    sha256: digest(installer),
    url: 'https://example.test/mute-Setup-x64.exe',
  },
  runtime: {
    file: 'mute-Runtime-win32-x64.tar.gz',
    bytes: whole.length,
    sha256: digest(whole),
    url: 'https://example.test/mute-Runtime-win32-x64.tar.gz',
  },
  ...overrides,
});

const resources = async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-update-parts-'));
  const resourcesPath = join(root, 'resources');
  await import('node:fs/promises').then(({ mkdir }) =>
    mkdir(join(resourcesPath, 'windows-runtime'), { recursive: true }),
  );
  // A runtime the machine already has, whose hash differs, so the update carries the runtime too.
  await writeFile(join(resourcesPath, 'windows-runtime/guest.tar.gz'), 'an older runtime');
  await writeFile(
    join(resourcesPath, 'windows-runtime/manifest.json'),
    JSON.stringify({
      guest: { file: 'guest.tar.gz', sha256: digest(Buffer.from('an older runtime')) },
    }),
  );
  return { root, resourcesPath };
};

test('a split runtime is downloaded by parts and joined into the file the manifest names', async () => {
  const { root, resourcesPath } = await resources();
  const { fetch, asked } = release({
    'mute-Setup-x64.exe': installer,
    'mute-Runtime-win32-x64.tar.gz.part1': first,
    'mute-Runtime-win32-x64.tar.gz.part2': second,
  });
  const directory = join(root, 'updates');
  const progress = [];
  const staged = await stageWindowsUpdate(
    candidate({
      runtime: {
        file: 'mute-Runtime-win32-x64.tar.gz',
        bytes: whole.length,
        sha256: digest(whole),
        parts: [
          {
            url: 'https://example.test/mute-Runtime-win32-x64.tar.gz.part1',
            bytes: first.length,
            sha256: digest(first),
          },
          {
            url: 'https://example.test/mute-Runtime-win32-x64.tar.gz.part2',
            bytes: second.length,
            sha256: digest(second),
          },
        ],
      },
    }),
    {
      directory,
      resourcesPath,
      fetch,
      onProgress: (value) => progress.push(value),
    },
  );
  assert.deepEqual(asked, [
    'mute-Runtime-win32-x64.tar.gz.part1',
    'mute-Runtime-win32-x64.tar.gz.part2',
    'mute-Setup-x64.exe',
  ]);
  assert.deepEqual(await readFile(join(staged, 'mute-Runtime-win32-x64.tar.gz')), whole);
  assert.deepEqual(await readdir(staged), ['mute-Runtime-win32-x64.tar.gz', 'mute-Setup-x64.exe']);
  assert.equal(progress.at(-1), 1);
  await rm(root, { recursive: true, force: true });
});

test('a part that does not match its hash stages nothing', async () => {
  const { root, resourcesPath } = await resources();
  const { fetch } = release({
    'mute-Setup-x64.exe': installer,
    'mute-Runtime-win32-x64.tar.gz.part1': first,
    'mute-Runtime-win32-x64.tar.gz.part2': Buffer.from('the wrong second half'),
  });
  const directory = join(root, 'updates');
  await assert.rejects(
    stageWindowsUpdate(
      candidate({
        runtime: {
          file: 'mute-Runtime-win32-x64.tar.gz',
          bytes: whole.length,
          sha256: digest(whole),
          url: 'https://example.test/mute-Runtime-win32-x64.tar.gz',
          parts: [
            {
              url: 'https://example.test/mute-Runtime-win32-x64.tar.gz.part1',
              bytes: first.length,
              sha256: digest(first),
            },
            {
              url: 'https://example.test/mute-Runtime-win32-x64.tar.gz.part2',
              bytes: second.length,
              sha256: digest(second),
            },
          ],
        },
      }),
      { directory, resourcesPath, fetch },
    ),
  );
  const staged = await readdir(join(directory, '0.10.32')).catch(() => []);
  assert.deepEqual(
    staged.filter((name) => name.startsWith('mute-Runtime')),
    [],
    'a runtime whose parts do not verify leaves no file behind',
  );
  await rm(root, { recursive: true, force: true });
});

test('a release that carries the runtime whole still stages it from the one address', async () => {
  const { root, resourcesPath } = await resources();
  const { fetch, asked } = release({
    'mute-Setup-x64.exe': installer,
    'mute-Runtime-win32-x64.tar.gz': whole,
  });
  const directory = join(root, 'updates');
  const staged = await stageWindowsUpdate(candidate(), { directory, resourcesPath, fetch });
  assert.deepEqual(asked, ['mute-Runtime-win32-x64.tar.gz', 'mute-Setup-x64.exe']);
  assert.deepEqual(await readFile(join(staged, 'mute-Runtime-win32-x64.tar.gz')), whole);
  await rm(root, { recursive: true, force: true });
});
