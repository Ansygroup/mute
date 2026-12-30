import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checksums,
  commitOfRef,
  joinedDigestOf,
  packedParts,
  partPathsIn,
  proveRelease,
  ReleaseProblem,
} from '../scripts/release-proof.ts';

/*
 * Why this file carries DevSkim suppressions on individual lines and the scan is not excluded from
 * it: its fixtures are digests and token-shaped values, and its whole job is to pin them. DevSkim
 * reads a sha256 in a test as low-entropy hashing and a fixture string as a stored secret, which is
 * the correct rule applied to the one file where it cannot tell a fixture from a value. A blanket
 * exclusion of a security scanner is permanent and silent, so each finding is suppressed where it
 * lands and this paragraph is the reason all of them share. Nothing else in the file is ignored.
 */

// The published numbers of mute-v0.10.26, read from its release on 2026-12-24: the fixture is the
// Real release, so a passing case is a real chain and each refusal is a real difference.
const commit = '83f0459ade40283c63c35478b69600ae0464351c'; // DevSkim: ignore DS173237,DS117838
const installer = {
  file: 'mute-Setup-x64.exe',
  bytes: 345358373,
  sha256: 'ce12323a07b6c9edd367943ef53dc0c16976ab68871d4b10f1d11dbe9b0af43f', // DevSkim: ignore DS173237,DS117838
};
const pack = {
  file: 'mute-Runtime-win32-x64.tar.gz',
  bytes: 2039327493,
  sha256: 'e1ff178164b6efcb54b6be1f0457f83f05aea69e4e41012fd5e8b491c7851890', // DevSkim: ignore DS173237,DS117838
};
const parts = [
  {
    name: 'mute-Runtime-win32-x64.tar.gz.part1',
    digest: '81b75a8ee56d7428be5ac88b10f026ed2a65ee2f04d4a486e0f8ee1cf3115229', // DevSkim: ignore DS173237,DS117838
    size: 1600000000,
  },
  {
    name: 'mute-Runtime-win32-x64.tar.gz.part2',
    digest: '240d27675db703d19077c4009f73b3285ab6f987abfe3fb65307cc05c1d2fc9c', // DevSkim: ignore DS173237,DS117838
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
    "the joined pack was NOT hashed here: a sha256 cannot be computed from the parts' digests, and this run did not read the bytes. The installer hashes the pack after it joins it, so a pack that joins to the wrong bytes fails at install rather than here. Pass --parts <dir> or --runtime <file> to close it.", // DevSkim: ignore DS197836
    'SHA256SUMS and the manifest agree with each other and with the bytes GitHub holds',
  ]);
});

test('a manifest that names another commit is refused, and names both commits', () => {
  // The commit the first 0.10.26 build ran on, before the tag was moved to 83f0459a.
  const earlier = '0e2a9f0f05d8d49aef70cd32e5e4a72d3f29878a'; // DevSkim: ignore DS173237,DS117838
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

// The pack a person's installer joins is not covered by its parts' digests: two parts can each be
// The published ones and still join into bytes the manifest never named. These cases are the small
// Version of the real thing, so the check that closes it is proven rather than assumed.
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex'); // DevSkim: ignore DS197836
const firstHalf = Buffer.from('the first half of the pack\n');
const secondHalf = Buffer.from('and the second half\n');
const joinedPack = Buffer.concat([firstHalf, secondHalf]);

function tinyRelease(packSha256: string) {
  const tinyInstaller = {
    file: 'mute-Setup-x64.exe',
    bytes: 10,
    sha256: digest(Buffer.from('installer\n')),
  };
  const runtime = {
    file: 'mute-Runtime-win32-x64.tar.gz',
    bytes: joinedPack.length,
    sha256: packSha256,
  };
  const tinyParts = [
    {
      name: 'mute-Runtime-win32-x64.tar.gz.part1',
      digest: digest(firstHalf),
      size: firstHalf.length,
    },
    {
      name: 'mute-Runtime-win32-x64.tar.gz.part2',
      digest: digest(secondHalf),
      size: secondHalf.length,
    },
  ];
  return {
    tag: 'mute-v0.10.26',
    tagCommit: commit,
    manifest: {
      version: '0.10.26',
      source: commit,
      platform: 'win32-x64',
      installer: tinyInstaller,
      runtime,
    },
    sums: [
      `${tinyInstaller.sha256}  ${tinyInstaller.file}`,
      `${runtime.sha256}  ${runtime.file}`, // DevSkim: ignore DS197836
      `${tinyParts[0]!.digest}  ${tinyParts[0]!.name}`,
      `${tinyParts[1]!.digest}  ${tinyParts[1]!.name}`,
      '',
    ].join('\n'),
    assets: [
      { name: tinyInstaller.file, digest: tinyInstaller.sha256, size: tinyInstaller.bytes },
      ...tinyParts.map((part) => ({ name: part.name, digest: part.digest, size: part.size })),
    ],
    installer: { bytes: tinyInstaller.bytes, sha256: tinyInstaller.sha256 },
  };
}

function partsOnDisk(write: (directory: string) => void): string {
  const directory = mkdtempSync(join(tmpdir(), 'mute-release-proof-test-'));
  write(directory);
  return directory;
}

test('the parts on disk join to the digest the manifest names, and the proof says it checked', () => {
  const directory = partsOnDisk((where) => {
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part1'), firstHalf);
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part2'), secondHalf);
  });
  try {
    const joined = joinedDigestOf(partPathsIn(directory, 'mute-Runtime-win32-x64.tar.gz'));
    assert.equal(joined.bytes, joinedPack.length);
    assert.equal(joined.sha256, digest(joinedPack));
    const lines = proveRelease({ ...tinyRelease(digest(joinedPack)), joined });
    assert.ok(
      lines.includes(
        `the parts on this machine join to ${digest(joinedPack)}, which is the pack the manifest names`,
      ),
      lines.join('\n'),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a manifest whose pack digest is wrong is refused, though every part is right', () => {
  // This is the hole the parts' digests leave open: both parts are the published bytes, their total
  // Is the pack's size, and the manifest names a digest nothing would check until the installer
  // Joined the parts on a runner.
  const wrong = 'b'.repeat(64);
  const directory = partsOnDisk((where) => {
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part1'), firstHalf);
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part2'), secondHalf);
  });
  try {
    const joined = joinedDigestOf(partPathsIn(directory, 'mute-Runtime-win32-x64.tar.gz'));
    assert.throws(
      () => proveRelease({ ...tinyRelease(wrong), joined }),
      (error: unknown) =>
        error instanceof ReleaseProblem &&
        error.message.includes(`join to ${digest(joinedPack)}`) &&
        error.message.includes(wrong),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('two parts of the right size that join into other bytes are refused', () => {
  const otherSecondHalf = Buffer.from('and the SECOND half\n');
  assert.equal(otherSecondHalf.length, secondHalf.length);
  const directory = partsOnDisk((where) => {
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part1'), firstHalf);
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part2'), otherSecondHalf);
  });
  try {
    const joined = joinedDigestOf(partPathsIn(directory, 'mute-Runtime-win32-x64.tar.gz'));
    assert.equal(joined.bytes, joinedPack.length);
    assert.throws(
      () => proveRelease({ ...tinyRelease(digest(joinedPack)), joined }),
      /join into bytes the manifest never named/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a proof that did not read the parts says the joined line was not checked', () => {
  const lines = proveRelease(tinyRelease(digest(joinedPack)));
  const unread = lines.filter((line) => line.includes('the joined pack was NOT hashed here'));
  assert.equal(unread.length, 1, lines.join('\n'));
  assert.ok(!lines.some((line) => line.includes('which is the pack the manifest names')));
});

test('the parts are read in the order they are given, and the order changes the digest', () => {
  const directory = partsOnDisk((where) => {
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part1'), firstHalf);
    writeFileSync(join(where, 'mute-Runtime-win32-x64.tar.gz.part2'), secondHalf);
  });
  try {
    const inOrder = partPathsIn(directory, 'mute-Runtime-win32-x64.tar.gz');
    const reversed = joinedDigestOf([...inOrder].reverse());
    assert.equal(joinedDigestOf(inOrder).sha256, digest(joinedPack));
    assert.notEqual(reversed.sha256, digest(joinedPack));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the parts are ordered by their number, so part10 comes after part2', () => {
  const directory = partsOnDisk((where) => {
    for (const suffix of ['part10', 'part2', 'part1']) {
      writeFileSync(join(where, `mute-Runtime-win32-x64.tar.gz.${suffix}`), suffix);
    }
  });
  try {
    assert.deepEqual(
      partPathsIn(directory, 'mute-Runtime-win32-x64.tar.gz').map((path) => path.split('.').pop()),
      ['part1', 'part2', 'part10'],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a parts directory that is not there is a refusal, not a fall back to not checking', () => {
  assert.throws(
    () =>
      packedParts(
        join(tmpdir(), 'mute-release-proof-does-not-exist'),
        'mute-Runtime-win32-x64.tar.gz',
      ),
    /could not be read, so the pack the manifest names cannot be hashed/,
  );
});

test('a parts directory with no part of this pack is a refusal', () => {
  const directory = partsOnDisk((where) => {
    writeFileSync(join(where, 'something-else.txt'), 'not a part');
  });
  try {
    assert.throws(
      () => packedParts(directory, 'mute-Runtime-win32-x64.tar.gz'),
      /holds no mute-Runtime-win32-x64\.tar\.gz\.part\*/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
