import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { copyBundleSource } from './engine-dependencies.mjs';
import { run } from './release-tools.mjs';

// The paths the packaged engine carries. Exported so a test can assert each one exists: #1070
// Renamed LICENSE and NOTICE, this list still named them, and nothing failed until a release tag
// Tried to build.
export const engineSourcePaths = [
  'src',
  'docs/src/content/docs',
  'dist/web',
  'LICENSES',
  'THIRD-PARTY-NOTICES.md',
  'desktop/main/engine.mjs',
  'desktop/main/feedback.mjs',
  'desktop/main/system-certificates.mjs',
  'desktop/runtime/index.mjs',
  'desktop/runtime/assets.mjs',
  'desktop/runtime/database.mjs',
  'desktop/runtime/guest-config.mjs',
];

// A build writes these, so a fresh checkout does not have them.
export const engineSourceBuiltPaths = ['dist/web'];

const windowsSourcePaths = ['desktop/runtime/windows.mjs', 'desktop/runtime/protect-profile.ps1'];

export function engineSourcePathsFor(platform = 'darwin') {
  return platform === 'win32'
    ? [...engineSourcePaths, ...windowsSourcePaths]
    : [...engineSourcePaths];
}

export async function copyEngineSource({ root, target, platform = 'darwin' }) {
  for (const path of engineSourcePathsFor(platform)) {
    await mkdir(dirname(join(target, path)), { recursive: true });
    await copyBundleSource(join(root, path), join(target, path), (file) => {
      const path = relative(root, file).replaceAll('\\', '/');
      // The engine's own source map ships: a failure in a packaged app is read from a log,
      // and a stack trace into a bundle without it names no source line.
      if (path === 'src/server/index.bundle.mjs.map') return true;
      return !/^src\/web(?:\/|$)|\.(?:map|tsbuildinfo)$|\.d\.(?:ts|mts|cts)$/.test(path);
    });
  }
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  delete manifest.devDependencies;
  delete manifest.scripts;
  delete manifest.packageManager;
  await writeFile(join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

export async function verifyApplicationRuntime(
  application,
  electronVersion,
  {
    engine = join(application, 'Contents/Resources/engine'),
    executable = join(application, 'Contents/MacOS/nod'),
  } = {},
) {
  const environment = Object.fromEntries(
    ['HOME', 'TMPDIR', 'PATH', 'LANG']
      .filter((name) => process.env[name])
      .map((name) => [name, process.env[name]]),
  );
  const script = `import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
assert.equal(process.versions.electron, ${JSON.stringify(electronVersion)});
assert.equal(process.arch, ${JSON.stringify(process.arch)});
await import('@earendil-works/pi-coding-agent');
await import('pi-web-access/dist/index.js');
const { register } = await import('tsx/esm/api');
register();
await import(pathToFileURL(resolve('src/server/composition.ts')).href);
const { pool } = await import(pathToFileURL(resolve('src/server/db.ts')).href);
await pool.end();
const sharp = (await import('sharp')).default;
const image = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#ff0000' } }).png().toBuffer();
assert.equal((await sharp(image).metadata()).width, 2);
if (process.platform === 'linux') {
  const { createRequire } = await import('node:module');
  const clipboard = createRequire(import.meta.url)(resolve(\`node_modules/@earendil-works/pi-tui/native/linux/prebuilds/linux-\${process.arch}/linux-platform-x11.node\`));
  assert.equal(typeof clipboard.getText, 'function');
} else {
  const native = await import(pathToFileURL(resolve('node_modules/@earendil-works/pi-tui/dist/native-platform.js')).href);
  assert(native.getNativePlatformHelper());
}
console.log('Mute engine imports verified.');`;
  const result = await run(executable, ['--input-type=module', '-e', script], {
    cwd: engine,
    env: { ...environment, ELECTRON_RUN_AS_NODE: '1' },
    output: 'stdout',
  });
  if (result !== 'Mute engine imports verified.')
    throw new Error('The signed Electron engine import check failed.');
}
