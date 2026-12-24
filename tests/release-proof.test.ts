import assert from 'node:assert/strict';
import test from 'node:test';
import { checksums, commitOfRef, proveRelease } from '../scripts/release-proof.ts';

// The published numbers of mute-v0.10.26, read from its release on 2026-12-24: the fixture is the
// Real release, so a passing case is a real chain and each refusal is a real difference.
const commit = '83f0459ade40283c63c35478b69600ae0464351c';
const installer = {
  file: 'mute-Setup-x64.exe',
  bytes: 345358373,
  sha256: 'ce12323a07b6c9edd367943ef53dc0c16976ab68871d4b10f1d11dbe9b0af43f',
};
const pack = {
  file: 'mute-Runtime-win32-x64.tar.gz',
  bytes: 2039327493,
  sha256: 'e1ff178164b6efcb54b6be1f0457f83f05aea69e4e41012fd5e8b491c7851890',
};
const parts = [
  {
    name: 'mute-Runtime-win32-x64.tar.gz.part1',
    digest: '81b75a8ee56d7428be5ac88b10f026ed2a65ee2f04d4a486e0f8ee1cf3115229',
    size: 1600000000,
  },
  {
    name: 'mute-Runtime-win32-x64.tar.gz.part2',
    digest: '240d27675db703d19077c4009f73b3285ab6f987abfe3fb65307cc05c1d2fc9c',
    size: 439327493,
  },
];
const sums = [
  `${installer.sha256}  ${installer.file}`,
  `${pack.sha256}  ${pack.file}`,
  `${parts[0]!.digest}  ${parts[0]!.name}`,
  `${parts[1]!.digest}  ${parts[1]!.name}`,
  '',
].join('\n');

function release(overrides: Record<string, unknown> = {}) {
  return {
    tag: 'mute-v0.10.26',
    tagCommit: commit,
    manifest: {
      version: '0.10.26',
      source: commit,
      platform: 'win32-x64',
      installer,
      runtime: pack,
    },
    sums,
    assets: [
      { name: installer.file, digest: installer.sha256, size: installer.bytes },
      ...parts.map((part) => ({ name: part.name, digest: part.digest, size: part.size })),
    ],
    installer: { bytes: installer.bytes, sha256: installer.sha256 },
    ...overrides,
  };
}

test('a release that is the tag build passes, and states what it rests on', () => {
  const lines = proveRelease(release());
  assert.deepEqual(lines, [
    'tag mute-v0.10.26',
    `commit ${commit}`,
    'version 0.10.26',
    `installer ${installer.sha256} (${installer.bytes} bytes)`,
    `runtime pack ${pack.sha256} (${pack.bytes} bytes in 2 part(s))`,
    'SHA256SUMS and the manifest agree with each other and with the bytes GitHub holds',
  ]);
});

test('a manifest that names another commit is refused, and names both commits', () => {
  // The commit the first 0.10.26 build ran on, before the tag was moved to 83f0459a.
  const earlier = '0e2a9f0f05d8d49aef70cd32e5e4a72d3f29878a';
  assert.throws(
    () =>
      proveRelease(
        release({
          manifest: {
            version: '0.10.26',
            source: earlier,
            platform: 'win32-x64',
            installer,
            runtime: pack,
          },
        }),
      ),
    new RegExp(`built from ${earlier}, and the tag mute-v0\\.10\\.26 points at ${commit}`),
  );
});

test('an installer that is not the manifest bytes is refused', () => {
  assert.throws(
    () => proveRelease(release({ installer: { bytes: installer.bytes, sha256: 'a'.repeat(64) } })),
    /the installer on this machine is aaaaaaaaaaaa and the manifest says ce12323a07b6/,
  );
});

test('a checksums asset that disagrees with the manifest is refused', () => {
  const tampered = sums.replace(installer.sha256, 'b'.repeat(64));
  assert.throws(
    () => proveRelease(release({ sums: tampered })),
    /SHA256SUMS says bbbbbbbbbbbb for mute-Setup-x64\.exe and the manifest says ce12323a07b6/,
  );
});

test('a GitHub digest that disagrees with the manifest is refused', () => {
  const assets = [
    { name: installer.file, digest: 'c'.repeat(64), size: installer.bytes },
    ...parts.map((part) => ({ name: part.name, digest: part.digest, size: part.size })),
  ];
  assert.throws(
    () => proveRelease(release({ assets })),
    /GitHub holds mute-Setup-x64\.exe as cccccccccccc/,
  );
});

test('parts whose bytes do not add up to the pack are refused', () => {
  const assets = [
    { name: installer.file, digest: installer.sha256, size: installer.bytes },
    { name: parts[0]!.name, digest: parts[0]!.digest, size: parts[0]!.size },
  ];
  assert.throws(
    () => proveRelease(release({ assets })),
    /the 1 published parts are 1600000000 bytes and the manifest's pack is 2039327493/,
  );
});

test('a manifest whose version is not the tag version is refused', () => {
  assert.throws(
    () =>
      proveRelease(
        release({
          manifest: {
            version: '0.10.25',
            source: commit,
            platform: 'win32-x64',
            installer,
            runtime: pack,
          },
        }),
      ),
    /the release says version 0\.10\.25 and the tag says 0\.10\.26/,
  );
});

test('an annotated tag resolves to its commit, and a ref that is neither is refused', () => {
  const annotated = {
    ref: 'refs/tags/mute-v0.10.26',
    object: { type: 'tag', sha: 'd'.repeat(40) },
  };
  const tagObject = { object: { type: 'commit', sha: commit } };
  assert.equal(commitOfRef(annotated, tagObject), commit);
  assert.equal(commitOfRef({ object: { type: 'commit', sha: commit } }), commit);
  assert.throws(() => commitOfRef({ object: { type: 'blob', sha: commit } }), /not a commit/);
  assert.throws(() => commitOfRef(annotated), /does not resolve to a commit/);
});

test('the checksums asset is read by file name, with or without the star git writes', () => {
  const plain = checksums(`${installer.sha256}  ${installer.file}\n`);
  assert.equal(plain.get(installer.file), installer.sha256);
  const binary = checksums(`${installer.sha256} *${installer.file}\n`);
  assert.equal(binary.get(installer.file), installer.sha256);
});
