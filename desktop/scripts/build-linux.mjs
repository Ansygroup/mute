import { constants } from 'node:fs';
import { access, cp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { copyEngineSource, verifyApplicationRuntime } from './engine-source.mjs';
import { copyBundleSource as copy, copyEngineDependencies } from './engine-dependencies.mjs';
import { copyPostgres } from './postgres-binaries.mjs';
import { buildDesktopUI } from './build-ui.mjs';
import { assetHash, runtimeRelease as readRuntimeRelease } from '../runtime/assets.mjs';
import {
  copyAgentDesktop,
  desktopBuildOptions,
  hardenElectron,
  run,
  sourceRevision,
} from './release-tools.mjs';
import { LINUX_EXECUTABLE, linuxPreflight } from './linux-preflight.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const desktop = join(root, 'desktop');
const output = resolve(process.env.MUTE_DESKTOP_OUTPUT || join(root, 'dist', 'desktop'));
const stage = resolve(process.env.MUTE_DESKTOP_STAGE || join(root, 'dist', 'desktop-staging'));
const engine = join(stage, 'engine');
const appSource = join(stage, 'app');
const buildOptions = desktopBuildOptions();

// Checked before the staging directory below is deleted: a missing descriptor, a
// descriptor for the other architecture or an unbuilt web app fails here, in seconds,
// with the remedy, instead of after the engine copy or the packaging step.
const {
  full,
  version,
  electronVersion,
  configuration,
  runtimeAssets,
  descriptorPath: runtimeRelease,
  release,
  runtimeSource,
  warnings,
} = await linuxPreflight({ root, argv: process.argv });
for (const warning of warnings) console.warn(`Linux build warning: ${warning}`);
console.log(`Linux runtime source: ${runtimeSource}.`);
configuration.version = version;

await rm(stage, { recursive: true, force: true });
await mkdir(engine, { recursive: true });
await mkdir(appSource, { recursive: true });
await mkdir(output, { recursive: true });
await copyEngineSource({ root, target: engine, platform: 'linux' });
await copyEngineDependencies({ root, target: engine, platform: 'linux', arch: process.arch });
await copyPostgres({ target: engine });
for (const path of ['main', 'preload']) await copy(join(desktop, path), join(appSource, path));
await buildDesktopUI(join(appSource, 'ui'));
if (full)
  await cp(runtimeAssets, join(engine, 'runtime-assets'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    verbatimSymlinks: true,
  });
else {
  const target = join(engine, 'runtime-release.json');
  await copy(runtimeRelease, target);
  if ((await assetHash(target)) !== (await assetHash(runtimeRelease)))
    throw new Error('The packaged runtime release does not match its source.');
  if (!(await readRuntimeRelease(engine)))
    throw new Error('The packaged runtime release is missing.');
}
configuration.muteBuild = {
  source: await sourceRevision(),
  builtAt: new Date().toISOString(),
  modified: Boolean(await run('/usr/bin/git', ['-C', root, 'status', '--porcelain'])),
  ...(release ? { runtime: release.id } : {}),
  ...buildOptions,
};
delete configuration.devDependencies;
delete configuration.scripts;
await writeFile(join(appSource, 'package.json'), JSON.stringify(configuration, null, 2));

const [packaged] = await packager({
  dir: appSource,
  out: output,
  name: configuration.productName,
  executableName: LINUX_EXECUTABLE,
  appVersion: version,
  appCopyright: 'Copyright © 2026 n8n GmbH',
  electronVersion,
  platform: 'linux',
  arch: process.arch,
  asar: false,
  prune: false,
  overwrite: true,
});
const resources = join(packaged, 'resources');
await rename(engine, join(resources, 'engine'));
const licenses = join(resources, 'licenses');
await mkdir(licenses, { recursive: true });
for (const name of ['LICENSE', 'LICENSES.chromium.html'])
  await copy(join(packaged, name), join(licenses, name));
await copyAgentDesktop(packaged, 'linux', process.arch);
// The packager writes the executable under LINUX_EXECUTABLE, which is also what the
// Flatpak and RPM launchers exec. Assert that file, by that name, before hardening it:
// this step once looked for a binary under the old name and failed every build that
// reached it.
const executable = join(packaged, LINUX_EXECUTABLE);
await access(executable).catch(() => {
  throw new Error(
    `The packager did not write the Linux executable at ${executable}; ` +
      'the Flatpak and RPM launchers exec that name, so the build stops here.',
  );
});
await hardenElectron(executable);
await verifyApplicationRuntime(packaged, electronVersion, {
  engine: join(resources, 'engine'),
  executable,
});
console.log(`Application ready: ${packaged}`);
