// A runtime that is not in this project's node_modules but sits in the
// Directory named by LOCAL_VOICE_RUNTIME, which is how CI installs it without
// Paying for it in the install budget.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const directory = join('/tmp', `mute-voice-runtime-${process.pid}`);
mkdirSync(join(directory, 'node_modules', 'onnxruntime-node'), { recursive: true });
writeFileSync(
  join(directory, 'node_modules', 'onnxruntime-node', 'package.json'),
  JSON.stringify({ name: 'onnxruntime-node', version: '1.30.0', main: 'index.js' }),
);
writeFileSync(
  join(directory, 'node_modules', 'onnxruntime-node', 'index.js'),
  'exports.InferenceSession = { create: async () => ({ run: async () => ({}) }) };\nexports.Tensor = function Tensor() {};\n',
);
process.env.LOCAL_VOICE_RUNTIME = directory;

test('the runtime loads from the configured directory', async () => {
  const { onnxRuntime } = await import('../src/providers/local-tts/runtime.ts');
  const ort = await onnxRuntime();
  assert.equal(ort.name, 'native');
  assert.equal(ort.from, 'directory');
});
