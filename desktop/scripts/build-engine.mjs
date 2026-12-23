// Builds the engine into one JavaScript file.
//
// The engine is TypeScript, and until now the packaged app turned it into JavaScript on every
// launch: `engine.mjs` registered tsx and imported `src/server/index.ts`, which costs about two
// and a half seconds of the boot on a single core before any of the server's own work starts.
// Measured on this repository's own tree: 2,683 ms of a 3,121 ms boot to ready, 86% of it.
// Building the same tree into one file and importing that takes the same boot to 1,767 ms, and
// to 1,458 ms with Node's compile cache on top.
//
// `packages: 'external'` is deliberate: dependencies stay in `node_modules` exactly as the
// packaging step already ships them, so native modules keep their own binaries and the bundle
// only carries this repository's own code.
import { build } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const engineBundle = join(root, 'src/server/index.bundle.mjs');

export async function buildEngine() {
  await build({
    entryPoints: [join(root, 'src/server/index.ts')],
    outfile: engineBundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    packages: 'external',
    // Stack traces from a bundled engine name the source file and line only when the map is
    // beside it, and a failure in a packaged app is read from a log, not a debugger.
    sourcemap: true,
    logLevel: 'warning',
  });
  return engineBundle;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = await buildEngine();
  console.log(`engine bundle written to ${out}`);
}
