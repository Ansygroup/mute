// The install a customer gets, proven on every check run.
//
// Two failures hide here.
// The ONNX runtime's installer downloads CUDA and TensorRT libraries on Linux
// That Mute never uses, half a gigabyte of them, and a runtime that installed
// But cannot open the voice model looks fine until someone presses play.
// This installs the runtime from scratch into an empty directory with nothing
// But the repository's .npmrc, refuses any GPU library, and then runs the real
// Voice model through it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ensureModels } from '../src/providers/local-tts/models.ts';

const root = path.resolve(import.meta.dirname, '..');
const models = process.env.LOCAL_VOICE_DIR ?? path.join(tmpdir(), 'mute-install-smoke-models');

test('a clean install fetches no GPU libraries and runs the voice model', async (t) => {
  if (!existsSync(path.join(root, '.npmrc'))) {
    t.skip('the repository has no .npmrc');
    return;
  }
  await ensureModels(models);
  const output = execFileSync('node', [path.join(root, 'scripts', 'install-smoke.mjs'), models], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300_000,
  });
  assert.match(output, /no GPU libraries/);
  assert.match(output, /voice model ran \d+ samples/);
  const binRoot = path.join(
    root,
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v6',
    `${process.platform}/${process.arch}`,
  );
  if (!existsSync(binRoot)) return;
  const gpu = readdirSync(binRoot).filter((file) => /providers_(cuda|tensorrt|dml)/.test(file));
  assert.deepEqual(gpu, [], 'the installed runtime carries no GPU libraries');
});
