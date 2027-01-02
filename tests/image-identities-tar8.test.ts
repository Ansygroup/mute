import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { c } from 'tar';
import { imageIdentities } from '../deployment/self-host/image-identities.mjs';

/*
 * tar 8 replaced `entry.on('data')` with a Response-shaped body. This module read entries with the
 * stream API, so it threw "entry.on is not a function" on every entry of every image - and because
 * the only caller is the self-host bundle, every green taken on it was green on a path users cannot
 * reach. The case builds a real OCI archive and reads it through the real function.
 */

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('the image identities are read from a real archive', async () => {
  const reference = 'mute/server:1.0.0';
  const directory = await mkdtemp(join(tmpdir(), 'image-identities-'));
  const config = Buffer.from(
    JSON.stringify({
      os: 'linux',
      architecture: 'amd64',
      config: { Labels: { 'org.opencontainers.image.revision': 'abc123' } },
    }),
  );
  const configDigest = digest(config);
  const manifest = Buffer.from(JSON.stringify({ config: { digest: `sha256:${configDigest}` } }));
  const manifestDigest = digest(manifest);
  const files: Array<[string, Buffer]> = [
    [
      'manifest.json',
      Buffer.from(
        JSON.stringify([{ RepoTags: [reference], Config: `blobs/sha256/${configDigest}` }]),
      ),
    ],
    [
      'index.json',
      Buffer.from(
        JSON.stringify({
          manifests: [
            {
              digest: `sha256:${manifestDigest}`,
              annotations: { 'io.containerd.image.name': reference },
            },
          ],
        }),
      ),
    ],
    [`blobs/sha256/${configDigest}`, config],
    [`blobs/sha256/${manifestDigest}`, manifest],
  ];
  for (const [path, bytes] of files) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), bytes);
  }
  const archive = join(directory, 'image.tar.gz');
  await c({ gzip: true, file: archive, cwd: directory }, ['manifest.json', 'index.json', 'blobs']);

  const identities = await imageIdentities(archive, [reference], {
    architecture: 'amd64',
    revision: 'abc123',
  });
  assert.deepEqual(identities, [
    { reference, config: `sha256:${configDigest}`, target: `sha256:${manifestDigest}` },
  ]);
});
