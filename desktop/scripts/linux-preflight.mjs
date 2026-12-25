import { access, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { runtimeRelease as readRuntimeRelease } from '../runtime/assets.mjs';
import { resolveRuntimeDescriptor } from './release-tools.mjs';

// The one name every Linux surface has to agree on: @electron/packager writes it
// (executableName in build-linux.mjs), the Flatpak launcher execs /app/mute/mute and the
// RPM launcher execs /usr/lib/mute/mute. The build once hardened and verified a binary
// under the old name, which the packager never wrote, so a build that survived
// packaging still failed at hardening. Keep the name here and read it everywhere.
export const LINUX_EXECUTABLE = 'mute';

async function missing(path) {
  try {
    await access(path);
    return false;
  } catch {
    return true;
  }
}

// Everything the Linux build needs, checked before the staging directory is deleted or
// anything is packaged, so a missing input fails in seconds with its remedy instead of
// after the engine copy. This never creates a runtime descriptor: a descriptor carries
// the SHA-256 of every runtime file and an id derived from them, so an invented one
// would either fail validation or point the installed app at a runtime that does not
// exist. The honest routes to a real one are named in the error below.
export async function linuxPreflight({
  root,
  argv = [],
  env = process.env,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  if (platform !== 'linux' || !['arm64', 'x64'].includes(arch))
    throw new Error(
      `This desktop build requires a 64-bit Linux computer; this is ${platform}-${arch}.`,
    );
  const target = `linux-${arch}`;
  const full = argv.includes('--full');
  const runtimeAssets = resolve(
    env.MUTE_RUNTIME_ASSETS || join(root, '.local', 'desktop-runtime-assets'),
  );

  const configuration = JSON.parse(await readFile(join(root, 'desktop/package.json'), 'utf8'));
  const version = env.MUTE_DESKTOP_VERSION || configuration.version;
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version || ''))
    throw new Error('The desktop version is invalid.');
  const electronVersion = configuration.devDependencies?.electron;
  if (!electronVersion)
    throw new Error(
      'desktop/package.json names no Electron version. ' +
        'Run pnpm --dir desktop install --frozen-lockfile.',
    );

  const required = [
    ['node_modules/tsx/dist/esm/api/index.mjs', 'pnpm install --frozen-lockfile'],
    ['dist/web/index.html', 'pnpm run build'],
    [
      `desktop/node_modules/agent-desktop/bin/agent-desktop-linux-${arch}`,
      'pnpm --dir desktop install --frozen-lockfile',
    ],
    [
      `desktop/node_modules/agent-desktop/bin/agent-desktop-linux-clipboard-owner-linux-${arch}`,
      'pnpm --dir desktop install --frozen-lockfile',
    ],
  ];
  const absent = [];
  for (const [path, remedy] of required)
    if (await missing(join(root, path))) absent.push(`${path} (run: ${remedy})`);
  if (absent.length)
    throw new Error(`The Linux desktop build is missing built inputs:\n- ${absent.join('\n- ')}`);

  const warnings = [];
  if (full) {
    const manifestPath = join(runtimeAssets, 'manifest.json');
    if (await missing(manifestPath))
      throw new Error(
        `The full Linux build needs prepared runtime assets, and ${manifestPath} is missing. ` +
          'Run pnpm run desktop:prepare on this computer first (it downloads the pinned ' +
          'runtime and builds its images), or drop --full and build against a real ' +
          'runtime-release.json descriptor instead.',
      );
    let manifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch {
      throw new Error(`The runtime assets manifest at ${manifestPath} is not valid JSON.`);
    }
    if (manifest.platform !== target)
      throw new Error(`The runtime assets are for ${manifest.platform}, not ${target}.`);
    return {
      full,
      target,
      version,
      electronVersion,
      configuration,
      runtimeAssets,
      descriptorPath: undefined,
      release: undefined,
      runtimeSource: 'full-assets',
      warnings,
    };
  }

  const descriptorPath = resolveRuntimeDescriptor(root, argv);
  if (await missing(descriptorPath))
    throw new Error(
      `The runtime release descriptor is missing: ${descriptorPath}. ` +
        'This build does not invent one, because the descriptor pins the SHA-256 of every ' +
        'runtime file. Produce a real one on this computer with pnpm run desktop:prepare ' +
        'followed by node desktop/scripts/runtime-pack.mjs, pass an existing one with ' +
        '--runtime-descriptor <path to runtime-release.json>, or build with --full to ' +
        'bundle the prepared runtime assets directly.',
    );
  let release;
  try {
    release = await readRuntimeRelease(dirname(descriptorPath));
  } catch (error) {
    throw new Error(`The runtime descriptor at ${descriptorPath} is unusable: ${error.message}`);
  }
  if (!release) throw new Error(`The runtime release descriptor is missing: ${descriptorPath}.`);
  if (release.platform !== target)
    throw new Error(`The runtime release is for ${release.platform}, not ${target}.`);
  const expectedFingerprint = env.MUTE_EXPECTED_RUNTIME_FINGERPRINT;
  if (expectedFingerprint && expectedFingerprint !== release.fingerprint)
    throw new Error('The requested runtime fingerprint does not match this descriptor.');
  if (!release.fingerprint)
    warnings.push(
      'The runtime descriptor carries no input fingerprint, so this build cannot ' +
        'tie it to the current runtime inputs.',
    );
  const runtimeSource = release.url
    ? 'archive-url'
    : release.files.every((file) => file.url || file.parts?.length)
      ? 'per-file-urls'
      : 'manual-pack';
  if (runtimeSource === 'manual-pack')
    warnings.push(
      'The runtime descriptor names no download address, so the packaged app will ask its ' +
        'user to choose the matching runtime pack on first run.',
    );
  return {
    full,
    target,
    version,
    electronVersion,
    configuration,
    runtimeAssets,
    descriptorPath,
    release,
    runtimeSource,
    warnings,
  };
}
