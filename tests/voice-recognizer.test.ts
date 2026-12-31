import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
};

/*
 * One recogniser, named in docs/voice/jarvis-local-stack.md: whisper tiny/base int8 through
 * sherpa-onnx-node. That document rejects the alternative by name ("Vosk Arabic ... Not worth it
 * while whisper is already loaded"), and until 2026-12-31 the tree still declared vosk-koffi, pinned
 * it, and allowed its postinstall, while nothing in src/ imported it: 24.8 MB shipped with koffi's
 * 27.4 MB behind it, and a test here asserted the package nobody loaded must stay. This keeps the
 * guard the old test was reaching for, against the recogniser the product actually chose.
 */

test('the recogniser the product chose is the one declared and loadable', async () => {
  assert.match(String(manifest.dependencies['sherpa-onnx-node']), /^\d+\.\d+\.\d+$/);
  // Loaded the way the product loads it (require, as src/providers/local-voice does), not through a
  // typed import: the package ships no types and the tree deliberately does not invent any.
  const sherpa = createRequire(import.meta.url)('sherpa-onnx-node') as Record<string, unknown>;
  assert.equal(typeof sherpa.OfflineRecognizer, 'function');
  assert.equal(typeof sherpa.OfflineTts, 'function');
});

test('the recogniser the document rejects stays out of the tree', () => {
  assert.equal(manifest.dependencies['vosk-koffi'], undefined);
  assert.equal(manifest.dependencies['koffi'], undefined);
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const allowBuilds = workspace.slice(workspace.indexOf('allowBuilds:'));
  assert.doesNotMatch(
    allowBuilds.split('\npatchedDependencies:')[0],
    /^\s+vosk-koffi: true$/m,
    'an install script is allowed for a package the product does not use',
  );
});
