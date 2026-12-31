import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { canvasShipped, onnxWasmShipped } from '../desktop/scripts/engine-dependencies.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// The packaged engine used to carry four builds of the same ONNX kernel, 82.2 MB, of which the Node
// entry point loads one. The three that stay behind are the WebGPU (jsep), JSPI and asyncify builds.
test('the packaged engine keeps the one wasm build the Node path loads', () => {
  const dist = '/app/resources/engine/node_modules/onnxruntime-web/dist';
  assert.equal(onnxWasmShipped(`${dist}/ort-wasm-simd-threaded.wasm`), true);
  for (const flavour of ['jsep', 'jspi', 'asyncify'])
    assert.equal(
      onnxWasmShipped(`${dist}/ort-wasm-simd-threaded.${flavour}.wasm`),
      false,
      `${flavour} ships, and nothing in src/ asks for it`,
    );
  // Files that are not this package's wasm are not this rule's business.
  assert.equal(onnxWasmShipped(`${dist}/ort.node.min.mjs`), true);
  assert.equal(onnxWasmShipped('/app/node_modules/other/wasm/thing.wasm'), true);
});

// 34 MB of Skia that never loads: the engine reads text out of a PDF and never rasterises a page,
// and tests/workspace-pdf.test.ts passes with the package moved away. The repository keeps it as a
// devDependency for scripts/eval-rtk-report.mjs, which is not part of the packaged app.
test('@napi-rs/canvas does not ship in the engine', () => {
  assert.equal(canvasShipped('/app/node_modules/@napi-rs/canvas/index.js'), false);
  assert.equal(
    canvasShipped('/app/node_modules/@napi-rs/canvas-linux-x64-gnu/skia.linux-x64-gnu.node'),
    false,
  );
  assert.equal(canvasShipped('/app/node_modules/pdfjs-dist/legacy/build/pdf.mjs'), true);
});

// vosk-koffi had no importer anywhere in src/, desktop/ or scripts/, and koffi (27 MB, 18 platform
// binaries) came in only as its dependency. lottie-web is imported from src/web, which vite bundles
// into dist/web at build time, so it belongs in devDependencies rather than in the shipped tree.
test('a package nothing imports is not a runtime dependency', () => {
  assert.equal(manifest.dependencies['vosk-koffi'], undefined);
  assert.equal(manifest.dependencies['koffi'], undefined);
  assert.equal(manifest.dependencies['lottie-web'], undefined);
  assert.match(String(manifest.devDependencies['lottie-web']), /^\^?5\.13/);
});
