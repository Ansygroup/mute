// The postgres container name and the volume it mounts are one identity written in two places. If
// they drift apart, docker creates an empty volume under the new name, Mute opens on a fresh
// database, and nothing errors or crashes - the owner finds out when their history is gone. So the
// test pins them to each other rather than to a string: it reads the arguments this code actually
// passes to docker and requires the volume source to be the container name plus the mount suffix,
// both to carry the prefix the existing volume was created under, and the prefix to be built in
// exactly one place, so a rename cannot move one site alone.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { computerNames, postgresContainerArgs, postgresVolumeSource } from '../runtime/index.mjs';

const MOUNT = ':/var/lib/postgresql/data';
const DATA_ROOT = '/tmp/mute-postgres-volume-name';

function mountedVolume(names) {
  const args = postgresContainerArgs({
    names,
    identity: 'abc123abc123',
    port: 55432,
    lowMemory: false,
  });
  const at = args.indexOf('--volume');
  assert.notEqual(
    at,
    -1,
    'the postgres container is started with no --volume, so it would run on a temporary directory',
  );
  return args[at + 1];
}

test('the volume the postgres container mounts is its own container name plus the mount suffix', () => {
  const names = computerNames(DATA_ROOT);
  assert.equal(mountedVolume(names), `${names.postgres}${MOUNT}`);
  assert.equal(postgresVolumeSource(names), `${names.postgres}${MOUNT}`);
});

test('the container name and the volume source carry the prefix the existing volume was created under', () => {
  const names = computerNames(DATA_ROOT);
  assert.match(names.postgres, /^nod-postgres-[0-9a-f]{12}$/);
  assert.match(mountedVolume(names), /^nod-postgres-[0-9a-f]{12}:/);
});

test('two data roots give two names, and each one mounts the volume that follows its own container', () => {
  const first = computerNames('/tmp/mute-postgres-volume-name-a');
  const second = computerNames('/tmp/mute-postgres-volume-name-b');
  assert.notEqual(first.postgres, second.postgres);
  assert.equal(mountedVolume(first), `${first.postgres}${MOUNT}`);
  assert.equal(mountedVolume(second), `${second.postgres}${MOUNT}`);
});

test('the runtime builds the postgres prefix in one place, so a rename cannot move one site alone', async () => {
  const source = await readFile(new URL('../runtime/index.mjs', import.meta.url), 'utf8');
  const built = source.match(/postgres-\$\{/g) ?? [];
  assert.equal(
    built.length,
    1,
    `desktop/runtime/index.mjs builds a "…postgres-\${…}" name ${built.length} times; the container name and the volume it mounts must come from one construction, or they can drift and a drifted volume mounts empty`,
  );
});
