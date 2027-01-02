import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

/*
 * The release page: one page, both platforms, and the entry the generator wrote for this tag.
 *
 * The defect behind this file: `windows-build.yml` and `linux-build.yml` each wrote a `release-body.md`
 * and each published it for the same tag, so the page said whatever the last job to finish said. On
 * 0.10.33 that would have been one platform's files and no word about the other's - and the Linux pack
 * is the one that needs `/dev/kvm` and a key store before it starts at all.
 *
 * The second defect: the Windows step printed two fixed paragraphs before the entry, one of which
 * described 0.10.33's own changes, so the next release would have claimed them again.
 *
 * So the refusals are the point, as with the promotion gate: a missing platform, parts that are not the
 * pack, and an entry generated for another build all have to stop the page rather than shorten it.
 */
const run = promisify(execFile);
const script = resolve('scripts/compose-release-body.mjs');
const commit = 'fe6fb2b041d8d1fa05bce4a3c71be3c066cff0f7';
const tag = 'mute-v0.10.33';

const windows = {
  version: '0.10.33',
  source: commit,
  platform: 'win32-x64',
  signing: { mode: 'unsigned' },
  installer: { file: 'mute-Setup-x64.exe', bytes: 278118300, sha256: 'a'.repeat(64) },
  runtime: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 2039311597, sha256: 'b'.repeat(64) },
};
const runtime = {
  version: 1,
  platform: 'win32-x64',
  form: 'single-archive',
  archive: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 2039311597, sha256: 'b'.repeat(64) },
  installer: windows.installer,
  parts: [
    { path: 'mute-Runtime-win32-x64.tar.gz.part1', bytes: 1600000000 },
    { path: 'mute-Runtime-win32-x64.tar.gz.part2', bytes: 439311597 },
  ],
};
const linux = {
  version: 1,
  platform: 'linux-x64',
  release: '0.10.33',
  source: commit,
  archive: { file: 'mute-linux-x64.tar.gz', bytes: 2803721800, sha256: 'c'.repeat(64) },
};
const assets = [
  ['mute-Setup-x64.exe', 278118300],
  ['mute-Runtime-win32-x64.tar.gz.part1', 1600000000],
  ['mute-Runtime-win32-x64.tar.gz.part2', 439311597],
  ['mute-linux-x64.tar.gz.part1', 1600000000],
  ['mute-linux-x64.tar.gz.part2', 1203721800],
  ['SHA256SUMS-win32-x64', 385],
  ['SHA256SUMS-linux-x64', 88],
].map(([name, size]) => ({ name, size, digest: 'sha256:0', browser_download_url: 'unused' }));

const notes = `## 0.10.33 - 2027-01-01

### Fixes

- **desktop:** A computer with no identity yet is not a changed computer. [commit](https://example.invalid) (5ff4d6f)

<details>
<summary>Build details</summary>

Source: \`${commit}\`
Previous release: \`mute-v0.10.32\`

</details>
`;

type Fixture = { drop?: string; partsBytes?: number; notesVersion?: string; source?: string };

function tree(options: Fixture = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'release-body-'));
  const dir = join(root, 'assets');
  mkdirSync(dir, { recursive: true });
  const source = options.source ?? commit;
  const parts = options.partsBytes
    ? [{ path: 'mute-Runtime-win32-x64.tar.gz.part1', bytes: options.partsBytes }]
    : runtime.parts;
  writeFileSync(
    join(root, 'release.json'),
    JSON.stringify({
      id: 42,
      tag_name: tag,
      prerelease: true,
      assets: assets.filter((asset) => asset.name !== options.drop),
    }),
  );
  writeFileSync(join(dir, 'release-win32-x64.json'), JSON.stringify({ ...windows, source }));
  writeFileSync(
    join(dir, 'runtime-release.json'),
    JSON.stringify({ ...runtime, archive: { ...runtime.archive, source: undefined }, parts }),
  );
  writeFileSync(join(dir, 'release-linux-x64.json'), JSON.stringify({ ...linux, source }));
  const entry =
    options.notesVersion === undefined
      ? notes
      : notes.replace('## 0.10.33', `## ${options.notesVersion}`);
  writeFileSync(join(root, 'release-notes.md'), entry);
  return root;
}

function args(root: string, out = join(root, 'body.md')): string[] {
  return [
    '--tag',
    tag,
    '--source',
    commit,
    '--release',
    join(root, 'release.json'),
    '--assets',
    join(root, 'assets'),
    '--notes',
    join(root, 'release-notes.md'),
    '--out',
    out,
  ];
}

async function compose(root: string): Promise<string> {
  const out = join(root, 'body.md');
  await run(process.execPath, [script, ...args(root, out)]);
  return readFileSync(out, 'utf8');
}

test('the page carries both platforms, their real sizes, and the generated entry', async () => {
  const root = tree();
  const body = await compose(root);

  assert.match(
    body,
    /^Mute 0\.10\.33, built from fe6fb2b0/,
    'the page opens with the version and commit',
  );
  assert.match(body, /## Windows x64/);
  assert.match(body, /## Linux x64/);
  // The installer and both Windows parts, with the bytes the manifests give.
  assert.match(body, /278,118,300 bytes/);
  assert.match(body, /mute-Runtime-win32-x64\.tar\.gz\.part1` \(1,600,000,000 bytes\)/);
  assert.match(body, /mute-Runtime-win32-x64\.tar\.gz\.part2` \(439,311,597 bytes\)/);
  // The total is the sum of the three files a person downloads, computed rather than quoted.
  assert.match(body, /2,317,429,897 bytes/);
  // The Linux pack, from the release's own asset list, and the two things a Linux machine needs.
  assert.match(body, /mute-linux-x64\.tar\.gz\.part2` \(1,203,721,800 bytes\)/);
  assert.match(body, /2,803,721,800 bytes/);
  assert.match(body, /\/dev\/kvm/);
  assert.match(body, /MUTE_KEY_STORE_UNAVAILABLE/);
  // The entry, unchanged and last.
  assert.match(body, /## 0\.10\.33 - 2027-01-01/);
  assert.ok(body.trimEnd().endsWith('</details>'), 'the page ends with the entry it was given');
  // Nothing from the paragraphs that were deleted: no fixed claim about what this version changed.
  assert.doesNotMatch(body, /16,000 characters/);
  assert.doesNotMatch(body, /cost a release tonight/);
});

test('a release missing one platform manifest refuses, and names the platform', async () => {
  const root = tree();
  rmSync(join(root, 'assets', 'release-linux-x64.json'));
  await assert.rejects(
    () => compose(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 2, 'an input that cannot be read is a refusal, not a page');
      assert.match(error.stderr, /the Linux manifest release-linux-x64\.json is not there/);
      assert.match(error.stderr, /leave Linux unexplained/);
      return true;
    },
  );
});

test('parts that do not add up to the pack refuse, naming both numbers', async () => {
  const root = tree({ partsBytes: 1600000000 });
  await assert.rejects(
    () => compose(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(
        error.stderr,
        /the Windows parts are 1600000000 bytes and the pack is 2039311597/,
      );
      return true;
    },
  );
});

test('an entry generated for another version refuses, so the page and the entry cannot disagree', async () => {
  const root = tree({ notesVersion: '0.10.32' });
  await assert.rejects(
    () => compose(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /generated for another version/);
      return true;
    },
  );
});

test('a manifest built from another commit refuses, so the page cannot describe a stale build', async () => {
  const root = tree({ source: '0'.repeat(40) });
  await assert.rejects(
    () => compose(root),
    (error: { code: number; stderr: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /the Windows manifest was built from 0{40}/);
      return true;
    },
  );
});
