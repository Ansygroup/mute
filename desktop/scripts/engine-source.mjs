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
  'desktop/runtime/prepare-image-core.mjs',
  'desktop/runtime/prepare-lock.mjs',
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
      // The browser layers (web, frame, host) are built into dist/web and shipped there. Copying
      // their sources puts react and react-dom imports into the engine, and neither is a
      // production dependency the engine installs.
      return !/^src\/(?:web|frame|host)(?:\/|$)|\.(?:map|tsbuildinfo)$|\.d\.(?:ts|mts|cts)$/.test(
        path,
      );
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
import { existsSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
// Each step says its name before it runs, so a binary that dies inside one of them leaves the step
// in its output instead of only a signal. The last line written names where it stopped.
const step = (name) => console.log('verifying ' + name);
step('electron ' + process.versions.electron + ' arch ' + process.arch);
assert.equal(process.versions.electron, ${JSON.stringify(electronVersion)});
assert.equal(process.arch, ${JSON.stringify(process.arch)});
// What the build prunes has to stay pruned. Each of these was measured on 2026-12-31 and each has a
// reason in the script that drops it: @napi-rs/canvas (34 MB of Skia) is never loaded because the
// engine only reads text out of a PDF, and vosk-koffi plus its koffi dependency (52 MB) have no
// importer anywhere in the tree. A copy that quietly brings one back fails here, in the build, the
// way the sharp assertion does.
step('pruned packages absent');
for (const name of ['@napi-rs/canvas', 'vosk-koffi', 'koffi'])
  assert.equal(
    existsSync(resolve('node_modules', name)),
    false,
    'the packaged engine must not carry node_modules/' + name,
  );
// One wasm build, the one dist/ort.node.min.mjs fetches. The package ships four; the other three
// are the WebGPU, JSPI and asyncify builds, and the engine asks for none of them.
step('one onnx wasm');
assert.deepEqual(
  readdirSync(resolve('node_modules/onnxruntime-web/dist')).filter((file) =>
    /^ort-wasm-.*\.wasm$/.test(file),
  ),
  ['ort-wasm-simd-threaded.wasm'],
  'the packaged engine carries a wasm build the Node path cannot load',
);
step('pi-coding-agent');
await import('@earendil-works/pi-coding-agent');
step('pi-web-access');
await import('pi-web-access/dist/index.js');
step('tsx');
const { register } = await import('tsx/esm/api');
register();
step('composition');
await import(pathToFileURL(resolve('src/server/composition.ts')).href);
step('db');
const { pool } = await import(pathToFileURL(resolve('src/server/db.ts')).href);
await pool.end();
if (process.platform === 'linux') {
  // The Linux package ships without sharp on purpose: its libvips brings a second GLib into the
  // Electron process and the first encode takes the process down. Absence is the contract, so sharp
  // coming back fails the build instead of crashing later on a WhatsApp image.
  step('sharp absent');
  const { existsSync } = await import('node:fs');
  // The packaged tree itself, not what import() would find: a package built inside the repository
  // can still resolve the repository's own sharp from a parent directory.
  for (const name of ['sharp', '@img'])
    assert.equal(
      existsSync(resolve('node_modules', name)),
      false,
      'the Linux package must ship without node_modules/' + name,
    );
  console.log('sharp absent: the package carries neither node_modules/sharp nor node_modules/@img');
} else {
  step('sharp');
  const sharp = (await import('sharp')).default;
  const image = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#ff0000' } }).png().toBuffer();
  assert.equal((await sharp(image).metadata()).width, 2);
}
if (process.platform === 'linux') {
  step('clipboard');
  const { createRequire } = await import('node:module');
  const clipboard = createRequire(import.meta.url)(resolve(\`node_modules/@earendil-works/pi-tui/native/linux/prebuilds/linux-\${process.arch}/linux-platform-x11.node\`));
  assert.equal(typeof clipboard.getText, 'function');
} else {
  step('native platform');
  const native = await import(pathToFileURL(resolve('node_modules/@earendil-works/pi-tui/dist/native-platform.js')).href);
  assert(native.getNativePlatformHelper());
}
console.log('Mute engine imports verified.');`;
  const result = await run(executable, ['--input-type=module', '-e', script], {
    cwd: engine,
    env: { ...environment, ELECTRON_RUN_AS_NODE: '1' },
    output: 'stdout',
  });
  // The last line is the verdict; the lines before it are the steps it walked, which is how a binary
  // that dies inside one of them names where it stopped.
  const lines = result.split('\n').filter(Boolean);
  // The steps are the evidence, so a passing build says which checks ran instead of only that none
  // of them failed. A green run whose proof is the absence of a failure proves nothing.
  for (const line of lines) console.log(`  ${line}`);
  if (lines.at(-1) !== 'Mute engine imports verified.')
    throw Object.assign(new Error('The signed Electron engine import check failed.'), {
      diagnostic: result.slice(-2048),
    });
}
