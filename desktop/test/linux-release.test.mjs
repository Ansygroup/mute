import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createUpdateSource } from '../main/updates.mjs';
import { linuxReleaseFiles, packageLinuxBundle } from '../scripts/linux-release.mjs';
import { desktopBuildOptions } from '../scripts/release-tools.mjs';
import { writeRpmManifest } from '../scripts/rpm-release.mjs';
import { LINUX_EXECUTABLE, linuxPreflight } from '../scripts/linux-preflight.mjs';

test('desktop release metadata keeps the trace token and release flag together', () => {
  const tracesToken = 'a'.repeat(64);
  assert.deepEqual(desktopBuildOptions({}), {});
  assert.deepEqual(desktopBuildOptions({ MUTE_TRACES_TOKEN: tracesToken }), { tracesToken });
  assert.deepEqual(
    desktopBuildOptions({ MUTE_TRACES_TOKEN: tracesToken, MUTE_RELEASE_BUILD: 'true' }),
    { tracesToken, release: true },
  );
  assert.throws(() => desktopBuildOptions({ MUTE_TRACES_TOKEN: 'invalid token' }), /URL-safe/);
});

test('Linux release bundle is checked and rejects changed or unrelated files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-linux-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundle = join(root, 'synthetic.flatpak');
  const bytes = Buffer.from('Synthetic Flatpak bundle.');
  await writeFile(bundle, bytes);
  const expected = { version: '0.6.3', source: 'a'.repeat(40) };
  await packageLinuxBundle({ root, bundle, ...expected, commit: 'b'.repeat(64) });
  const files = await linuxReleaseFiles(root, expected);
  const manifest = JSON.parse(await readFile(files[0], 'utf8'));
  assert.deepEqual(await readFile(files[2]), bytes);
  const original = await readFile(files[0]);
  for (const change of [
    { source: 'c'.repeat(40) },
    { commit: '' },
    { bundle: { ...manifest.bundle, sha256: 'c'.repeat(64) } },
    { bundle: { ...manifest.bundle, file: '../outside' } },
  ]) {
    await writeFile(files[0], JSON.stringify({ ...manifest, ...change }));
    await assert.rejects(linuxReleaseFiles(root, expected));
  }
  await writeFile(files[0], original);
  await writeFile(files[2], Buffer.alloc(bytes.length));
  await assert.rejects(linuxReleaseFiles(root, expected), /checksum/);
  await rm(files[2]);
  await assert.rejects(linuxReleaseFiles(root, expected), { code: 'ENOENT' });
  await writeFile(
    files[0],
    JSON.stringify({ ...manifest, bundle: { ...manifest.bundle, bytes: 1900 * 1024 ** 2 + 1 } }),
  );
  await assert.rejects(linuxReleaseFiles(root, expected), /1900 MiB/);
  await writeFile(files[0], original);
});

test('RPM release manifest matches the bytes on disk and the fields the desktop updater requires', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-rpm-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('Synthetic RPM payload.');
  await writeFile(join(directory, 'nod-linux-x64.rpm'), bytes);
  const version = '0.9.9';
  const source = 'a'.repeat(40);
  const manifest = await writeRpmManifest({ directory, version, source });
  assert.deepEqual(
    JSON.parse(await readFile(join(directory, 'release-linux-x64-rpm.json'), 'utf8')),
    manifest,
  );
  assert.equal(manifest.platform, 'linux-x64-rpm');
  assert.equal(manifest.rpm.file, 'nod-linux-x64.rpm');
  assert.equal(manifest.rpm.bytes, bytes.length);
  assert.equal(
    manifest.rpm.sha256,
    'b9e7c44623b3a7d31145b3dd7524d67cca5dde35d05ece9aacc813f54512cf3c',
  );
  const base = 'https://github.com/Ansygroup/mute/releases';
  const manifestUrl = `${base}/download/mute-v${version}/release-linux-x64-rpm.json`;
  const rpm = createUpdateSource({
    os: 'linux',
    packaging: 'rpm',
    fetch: async (url) => {
      if (url === `${base}/latest/download/release-linux-x64-rpm.json`)
        return new Response(null, { status: 302, headers: { location: manifestUrl } });
      if (url === manifestUrl) return Response.json(manifest);
      assert.fail(`Unexpected release request ${url}`);
    },
  });
  assert.deepEqual(await rpm.latest('0.0.1'), { version, source });
  await assert.rejects(writeRpmManifest({ directory, version: '01.0.0', source }));
});

// The packager, the hardening step and both launchers have to name the same binary.
// The build once packaged "mute" and then hardened a binary under the old name,
// which the packager never wrote, so every Linux build that reached packaging failed there.
test('Linux executable name agrees across the packager, hardening and launchers', async () => {
  const build = await readFile(new URL('../scripts/build-linux.mjs', import.meta.url), 'utf8');
  const flatpak = await readFile(new URL('../flatpak/mute.sh', import.meta.url), 'utf8');
  const rpm = await readFile(new URL('../rpm/mute.sh', import.meta.url), 'utf8');
  assert.equal(LINUX_EXECUTABLE, 'mute');
  assert.match(build, /executableName: LINUX_EXECUTABLE/);
  assert.match(build, /join\(packaged, LINUX_EXECUTABLE\)/);
  const oldName = ['n', 'o', 'd'].join('');
  assert.doesNotMatch(build, new RegExp(`join\\(packaged, '${oldName}'\\)`));
  assert.ok(flatpak.includes(`/app/mute/${LINUX_EXECUTABLE}`), flatpak);
  assert.ok(rpm.includes(`/usr/lib/mute/${LINUX_EXECUTABLE}`), rpm);
});

// A synthetic root carrying only the inputs preflight checks, so the descriptor cases
// below run without a prepared runtime, a Docker daemon or a packaged app.
async function linuxPreflightRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'mute-linux-preflight-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (path, contents = '') => {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), contents);
  };
  await write(
    'desktop/package.json',
    JSON.stringify({
      name: 'mute-desktop',
      productName: 'Mute',
      version: '1.2.3',
      devDependencies: { electron: '44.9.3' },
    }),
  );
  for (const path of [
    'node_modules/tsx/dist/esm/api/index.mjs',
    'dist/web/index.html',
    'desktop/node_modules/agent-desktop/bin/agent-desktop-linux-x64',
    'desktop/node_modules/agent-desktop/bin/agent-desktop-linux-clipboard-owner-linux-x64',
  ])
    await write(path);
  return { root, write };
}

// Synthetic descriptor fixture: shaped like the real one so the real validator runs,
// but every hash is invented and it must never be packaged or shipped.
function syntheticDescriptor(platform, extra = {}) {
  const guest = platform.endsWith('-x64') ? 'x86_64' : 'aarch64';
  const files = [
    'manifest.json',
    'lima/bin/limactl',
    'docker-host/docker/docker',
    'docker-guest.tar.gz',
    `lima/share/lima/lima-guestagent.Linux-${guest}.gz`,
  ].map((path) => ({ path, bytes: 1, mode: 0o644, sha256: 'a'.repeat(64) }));
  return {
    version: 1,
    platform,
    id: createHash('sha256').update(JSON.stringify(files)).digest('hex'),
    archive: { file: 'synthetic.tar.gz', bytes: 1, sha256: 'a'.repeat(64) },
    files,
    fingerprint: 'b'.repeat(64),
    ...extra,
  };
}

test('Linux preflight refuses a missing descriptor and invents nothing', async (t) => {
  const { root } = await linuxPreflightRoot(t);
  const descriptor = join(root, 'release/runtime-release.json');
  await assert.rejects(
    linuxPreflight({
      root,
      argv: ['--runtime-descriptor', descriptor],
      env: {},
      platform: 'linux',
      arch: 'x64',
    }),
    (error) => {
      assert.match(error.message, /descriptor is missing/);
      assert.ok(error.message.includes(descriptor), error.message);
      assert.match(error.message, /does not invent one/);
      assert.match(error.message, /runtime-pack\.mjs/);
      assert.match(error.message, /--full/);
      return true;
    },
  );
  await assert.rejects(access(descriptor), { code: 'ENOENT' });
});

test('Linux preflight checks the descriptor platform and names its runtime source', async (t) => {
  const { root, write } = await linuxPreflightRoot(t);
  const descriptor = join(root, 'release/runtime-release.json');
  const argv = ['--runtime-descriptor', descriptor];
  const options = { root, argv, env: {}, platform: 'linux', arch: 'x64' };
  await write('release/runtime-release.json', JSON.stringify(syntheticDescriptor('linux-arm64')));
  await assert.rejects(linuxPreflight(options), /for linux-arm64, not linux-x64/);
  await write('release/runtime-release.json', JSON.stringify(syntheticDescriptor('linux-x64')));
  const manual = await linuxPreflight(options);
  assert.equal(manual.runtimeSource, 'manual-pack');
  assert.match(manual.warnings.join('\n'), /choose the matching runtime pack/);
  await write(
    'release/runtime-release.json',
    JSON.stringify(
      syntheticDescriptor('linux-x64', { url: 'https://example.invalid/runtime.tar.gz' }),
    ),
  );
  const downloadable = await linuxPreflight(options);
  assert.equal(downloadable.runtimeSource, 'archive-url');
  assert.deepEqual(downloadable.warnings, []);
});

test('Linux preflight full build needs prepared assets for this architecture', async (t) => {
  const { root, write } = await linuxPreflightRoot(t);
  const options = { root, argv: ['--full'], env: {}, platform: 'linux', arch: 'x64' };
  await assert.rejects(linuxPreflight(options), /desktop:prepare/);
  await write(
    '.local/desktop-runtime-assets/manifest.json',
    JSON.stringify({ platform: 'linux-arm64' }),
  );
  await assert.rejects(linuxPreflight(options), /for linux-arm64, not linux-x64/);
  await write(
    '.local/desktop-runtime-assets/manifest.json',
    JSON.stringify({ platform: 'linux-x64' }),
  );
  const full = await linuxPreflight(options);
  assert.equal(full.runtimeSource, 'full-assets');
  assert.equal(full.release, undefined);
});

test('Linux preflight lists missing built inputs with their remedies', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-linux-preflight-empty-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'desktop'), { recursive: true });
  await writeFile(
    join(root, 'desktop/package.json'),
    JSON.stringify({ version: '1.2.3', devDependencies: { electron: '44.9.3' } }),
  );
  await assert.rejects(
    linuxPreflight({ root, argv: [], env: {}, platform: 'linux', arch: 'x64' }),
    (error) => {
      assert.match(error.message, /dist\/web\/index\.html \(run: pnpm run build\)/);
      assert.match(error.message, /agent-desktop-linux-x64/);
      return true;
    },
  );
  await assert.rejects(
    linuxPreflight({ root, argv: [], env: {}, platform: 'darwin', arch: 'arm64' }),
    /64-bit Linux computer; this is darwin-arm64/,
  );
});
