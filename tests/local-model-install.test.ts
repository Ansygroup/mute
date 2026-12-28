// The decisions a keyless install makes before it downloads anything: the switch, a computer with
// No build, one without the memory, one without the disk, and the uninstall that gives the space
// Back. Each answer is a sentence the owner can act on, so each is checked as text.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalModel, localModelEnabled } from '../src/providers/local-model/install.ts';

async function directory() {
  return mkdtemp(join(tmpdir(), 'local-model-install-'));
}

test('the road is on unless the environment turns it off', () => {
  assert.equal(localModelEnabled({}), true);
  assert.equal(localModelEnabled({ MUTE_LOCAL_MODEL: '0' }), false);
  assert.equal(localModelEnabled({ MUTE_LOCAL_MODEL: 'off' }), false);
  assert.equal(localModelEnabled({ MUTE_LOCAL_MODEL: 'false' }), false);
  assert.equal(localModelEnabled({ MUTE_LOCAL_MODEL: '1' }), true);
});

test('with the switch off nothing is downloaded and the status says so', async () => {
  const model = createLocalModel({ directory: await directory(), enabled: false });
  const status = await model.prepare();
  assert.equal(status.state, 'off');
  assert.equal(status.ready, false);
  assert.match(status.message ?? '', /not using its own model/);
  assert.equal(model.enabled, false);
});

test('a computer with no build is told it cannot run the model, and offered the way out', async () => {
  const model = createLocalModel({
    directory: await directory(),
    enabled: true,
    platform: 'darwin',
    arch: 'x64',
  });
  const status = await model.prepare();
  assert.equal(status.state, 'unsupported');
  assert.match(status.message ?? '', /cannot run its own model on this computer/);
  assert.match(status.message ?? '', /Add a key in Models/);
});

test('a computer without the memory is told the number it has', async () => {
  const model = createLocalModel({
    directory: await directory(),
    enabled: true,
    platform: 'linux',
    arch: 'x64',
    totalMemoryBytes: 2 * 1024 ** 3,
    freeSpace: async () => 100 * 1024 ** 3,
  });
  const status = await model.prepare();
  assert.equal(status.state, 'cannot-run');
  assert.match(status.message ?? '', /2 GB of memory/);
  assert.match(status.message ?? '', /needs about \d GB to load/);
});

test('a computer without the disk is told the space to free', async () => {
  const model = createLocalModel({
    directory: await directory(),
    enabled: true,
    platform: 'linux',
    arch: 'x64',
    totalMemoryBytes: 32 * 1024 ** 3,
    freeSpace: async () => 1024 ** 3,
  });
  const status = await model.prepare();
  assert.equal(status.state, 'cannot-run');
  assert.match(status.message ?? '', /free space/);
  assert.match(status.message ?? '', /Free \d/);
});

test('uninstall deletes the model and the server and says what it freed', async () => {
  const home = await directory();
  await mkdir(join(home, 'models'), { recursive: true });
  await mkdir(join(home, 'server'), { recursive: true });
  await writeFile(join(home, 'models', 'model.gguf'), Buffer.alloc(4096));
  await writeFile(join(home, 'server', 'llama-server'), Buffer.alloc(2048));
  await writeFile(join(home, 'manifest.json'), '{"version":1,"files":{}}');
  const model = createLocalModel({
    directory: home,
    enabled: true,
    platform: 'linux',
    arch: 'x64',
  });
  const { freedBytes } = await model.uninstall();
  assert.equal(freedBytes, 6144);
  assert.match(model.status().message ?? '', /freed/);
  assert.equal(model.status().state, 'not-installed');
  await assert.rejects(() => readFile(join(home, 'models', 'model.gguf')), /ENOENT/);
  await assert.rejects(() => readFile(join(home, 'manifest.json')), /ENOENT/);
});

test('a phase is announced once when it changes, and a read never announces', async () => {
  // The app refreshes on this, so a read that announced would be a page that revalidates itself.
  const seen: string[] = [];
  const model = createLocalModel({
    directory: await directory(),
    enabled: true,
    platform: 'linux',
    arch: 'x64',
    totalMemoryBytes: 2 * 1024 ** 3,
    freeSpace: async () => 100 * 1024 ** 3,
    onChange: (status) => seen.push(status.state),
  });
  const status = await model.prepare();
  assert.equal(status.state, 'cannot-run');
  assert.deepEqual(seen, ['cannot-run']);
  model.status();
  model.status();
  assert.deepEqual(seen, ['cannot-run'], 'a read announces nothing');
});
