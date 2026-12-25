import { copyEngineSource } from './engine-source.mjs';
import {
  WINDOWS_INSTALLER_FILE,
  WINDOWS_RUNTIME_FILE,
  WINDOWS_RUNTIME_PART_BYTES,
  windowsRuntimePart,
} from '../../src/shared/windows-release.mjs';
import { cp, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { assetHash } from '../runtime/assets.mjs';
import { copyBundleSource, copyEngineDependencies } from './engine-dependencies.mjs';
import { buildDesktopUI } from './build-ui.mjs';
import { copyPostgres } from './postgres-binaries.mjs';
import {
  assertReleaseTag,
  copyAgentDesktop,
  desktopBuildOptions,
  hardenElectron,
  run,
} from './release-tools.mjs';
import { signWindowsFiles, windowsCodeFiles } from './windows-signing.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error('Build the Windows app on Windows x64.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = join(root, 'dist/windows');
const stage = join(root, 'dist/windows-staging');
const source = join(stage, 'app');
const engine = join(stage, 'engine');
const assets = resolve(
  process.env.MUTE_RUNTIME_ASSETS || join(root, '.local/windows-runtime-assets'),
);
const configuration = JSON.parse(await readFile(join(root, 'desktop/package.json'), 'utf8'));
const electronChecksums = JSON.parse(
  await readFile(join(root, 'desktop/node_modules/electron/checksums.json')),
);
const signed = process.env.MUTE_RELEASE_BUILD === 'true';
const buildOptions = desktopBuildOptions();
const updateSourceUrl = process.env.MUTE_DESKTOP_UPDATE_SOURCE_URL;
if (
  updateSourceUrl &&
  (!URL.canParse(updateSourceUrl) ||
    new URL(updateSourceUrl).protocol !== 'https:' ||
    new URL(updateSourceUrl).username ||
    new URL(updateSourceUrl).password ||
    /[?#]/.test(updateSourceUrl))
)
  throw new Error('The desktop update source must be a credential-free HTTPS URL.');
const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
if (
  manifest.platform !== 'win32-x64' ||
  (await stat(join(assets, 'guest.tar.gz'))).size !== manifest.guest.bytes ||
  (await assetHash(join(assets, 'guest.tar.gz'))) !== manifest.guest.sha256
)
  throw new Error('The Windows runtime failed its integrity check.');
await rm(stage, { recursive: true, force: true });
await mkdir(source, { recursive: true });
await mkdir(engine, { recursive: true });
await mkdir(output, { recursive: true });
await copyEngineSource({ root, target: engine, platform: 'win32' });
await copyEngineDependencies({ root, target: engine, platform: 'win32', arch: 'x64' });
await copyPostgres({ target: engine, platform: 'win32', arch: 'x64' });
console.log('Windows engine files prepared.');
for (const path of ['main', 'preload'])
  await copyBundleSource(join(root, 'desktop', path), join(source, path));
await buildDesktopUI(join(source, 'ui'));
const runtime = join(engine, 'windows-runtime');
await mkdir(join(runtime, 'bin'), { recursive: true });
await run(
  'go',
  [
    'build',
    '-trimpath',
    '-ldflags=-s -w -H=windowsgui',
    '-o',
    join(runtime, 'bin/docker.exe'),
    join(root, 'desktop/runtime/wsl-docker_windows.go'),
  ],
  { env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' }, timeout: 300_000 },
);
console.log('Windows transport built.');
configuration.version = process.env.MUTE_DESKTOP_VERSION || configuration.version;
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(configuration.version))
  throw new Error('The Windows release version is invalid.');
assertReleaseTag({ tag: process.env.GITHUB_REF_NAME, version: configuration.version });
manifest.releaseTag = `mute-v${configuration.version}`;
const electronVersion = configuration.devDependencies.electron;
configuration.muteBuild = {
  source: await run('git', ['-C', root, 'rev-parse', 'HEAD'], { output: 'stdout' }),
  builtAt: new Date().toISOString(),
  platform: 'win32-x64',
  ...(updateSourceUrl ? { updateSourceUrl } : {}),
  ...buildOptions,
};
delete configuration.devDependencies;
delete configuration.scripts;
await writeFile(join(source, 'package.json'), JSON.stringify(configuration, null, 2));
const [application] = await packager({
  dir: source,
  out: output,
  name: configuration.productName,
  executableName: 'mute',
  appVersion: configuration.version,
  electronVersion,
  download: { checksums: electronChecksums },
  platform: 'win32',
  arch: 'x64',
  win32metadata: { CompanyName: 'Mute', ProductName: 'Mute', FileDescription: 'Mute' },
  icon: join(root, 'desktop/assets/mute.ico'),
  asar: false,
  prune: false,
  overwrite: true,
});
console.log('Windows application packaged.');
await rename(engine, join(application, 'resources/engine'));
await hardenElectron(join(application, 'mute.exe'));
await copyAgentDesktop(application, 'win32', 'x64');
if (signed) await signWindowsFiles(await windowsCodeFiles(application));
const installedRuntime = join(application, 'resources/engine/windows-runtime');
manifest.transport = {
  file: 'bin/docker.exe',
  sha256: await assetHash(join(installedRuntime, 'bin/docker.exe')),
};
// The installed manifest names the parts the pack ships as, hashed from the guest archive
// before packaging, so a first run that has to download the pack verifies each part on its
// own hash and re-downloads only a corrupt one. The split below must produce these parts.
{
  const { createHash } = await import('node:crypto');
  const { createReadStream } = await import('node:fs');
  manifest.guest.parts = [];
  for (
    let offset = 0, index = 1;
    offset < manifest.guest.bytes;
    offset += WINDOWS_RUNTIME_PART_BYTES, index += 1
  ) {
    const bytes = Math.min(WINDOWS_RUNTIME_PART_BYTES, manifest.guest.bytes - offset);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(assets, 'guest.tar.gz'), {
      start: offset,
      end: offset + bytes - 1,
    }))
      hash.update(chunk);
    manifest.guest.parts.push({
      file: windowsRuntimePart(index),
      bytes,
      sha256: hash.digest('hex'),
    });
  }
}
await writeFile(join(installedRuntime, 'manifest.json'), JSON.stringify(manifest, null, 2));
await cp(join(assets, 'guest.tar.gz'), join(output, WINDOWS_RUNTIME_FILE));
const installer = join(output, WINDOWS_INSTALLER_FILE);
const nsis =
  process.env.MUTE_NSIS ||
  join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'NSIS/makensis.exe');
console.log('Building the Windows installer.');
await run(
  nsis,
  [
    `/DAPP_DIR=${application}`,
    `/DOUTPUT=${installer}`,
    `/DVERSION=${configuration.version}`,
    `/DICON=${join(root, 'desktop/assets/mute.ico')}`,
    ...(signed
      ? [
          `/DNODE=${process.execPath}`,
          `/DSIGNER=${join(root, 'desktop/scripts/windows-signing.mjs')}`,
        ]
      : []),
    join(root, 'desktop/scripts/windows-installer.nsi'),
  ],
  { timeout: 1_200_000 },
);
if (signed) await signWindowsFiles([installer]);
// A release asset is capped at 2 GiB and the runtime pack is about 3 GB, so it ships in parts the
// Installer joins with copy /b when the single file is not beside it.
const parts = [];
{
  const source = join(output, 'mute-Runtime-win32-x64.tar.gz');
  const partSize = WINDOWS_RUNTIME_PART_BYTES;
  const chunk = 64 * 1024 * 1024;
  const input = await open(source, 'r');
  const { size } = await input.stat();
  try {
    for (let offset = 0, index = 1; offset < size; offset += partSize, index += 1) {
      const part = join(output, windowsRuntimePart(index));
      const end = Math.min(offset + partSize, size);
      const buffer = Buffer.allocUnsafe(chunk);
      const out = await open(part, 'w');
      try {
        let position = offset;
        while (position < end) {
          const length = Math.min(chunk, end - position);
          const { bytesRead } = await input.read(buffer, 0, length, position);
          if (!bytesRead) throw new Error('The runtime pack ended early while it was split.');
          await out.write(buffer, 0, bytesRead);
          position += bytesRead;
        }
      } finally {
        await out.close();
      }
      parts.push({ file: windowsRuntimePart(index), path: part, bytes: end - offset });
    }
  } finally {
    await input.close();
  }
}
// What a person waits for is the installer plus the runtime pack, and only Linux had a ceiling on
// it. 0.10.21 to 0.10.25 measured 3,187.9 MiB every time, so the number is steady enough to hold,
// and raising it takes a reviewed change to perf-budgets.json rather than a quiet build.
for (const part of parts) part.sha256 = await assetHash(part.path);
if (
  parts.reduce((total, part) => total + part.bytes, 0) !==
  (await stat(join(output, WINDOWS_RUNTIME_FILE))).size
)
  throw new Error('The runtime parts do not add up to the runtime pack.');
if (
  JSON.stringify(parts.map(({ file, bytes, sha256 }) => ({ file, bytes, sha256 }))) !==
  JSON.stringify(manifest.guest.parts)
)
  throw new Error('The runtime parts do not match the parts the installed manifest names.');
const downloadBytes =
  (await stat(installer)).size + (await stat(join(output, WINDOWS_RUNTIME_FILE))).size;
const downloadMiB = downloadBytes / 1048576;
const { downloadMB } = JSON.parse(await readFile(join(root, 'perf-budgets.json'), 'utf8'));
if (!Number.isInteger(downloadMB) || downloadMB <= 0)
  throw new Error('perf-budgets.json needs a positive downloadMB ceiling.');
if (downloadMiB > downloadMB)
  throw new Error(
    `The Windows download is ${downloadMiB.toFixed(0)} MiB of installer and runtime pack, over its ${downloadMB} MiB ceiling.`,
  );
console.log(`Windows download: ${downloadMiB.toFixed(0)} MiB of ${downloadMB} MiB.`);
await writeFile(
  join(output, 'SHA256SUMS'),
  `${await assetHash(installer)}  ${WINDOWS_INSTALLER_FILE}\n${await assetHash(join(output, WINDOWS_RUNTIME_FILE))}  ${WINDOWS_RUNTIME_FILE}\n${parts.map((part) => `${part.sha256}  ${part.file}`).join('\n')}\n`,
);
console.log(`Windows installer ready: ${installer}`);

const guest = join(output, WINDOWS_RUNTIME_FILE);
await writeFile(
  join(output, 'release-win32-x64.json'),
  JSON.stringify(
    {
      version: configuration.version,
      source: configuration.muteBuild.source,
      platform: 'win32-x64',
      ...(updateSourceUrl ? { updateSourceUrl } : {}),
      signing: { mode: signed ? 'artifact-signing' : 'unsigned' },
      installer: {
        file: WINDOWS_INSTALLER_FILE,
        bytes: (await stat(installer)).size,
        sha256: await assetHash(installer),
      },
      runtime: {
        file: WINDOWS_RUNTIME_FILE,
        bytes: (await stat(guest)).size,
        sha256: await assetHash(guest),
        parts: parts.map(({ file, bytes, sha256 }) => ({ file, bytes, sha256 })),
      },
    },
    null,
    2,
  ) + '\n',
);
