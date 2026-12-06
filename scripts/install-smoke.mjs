#!/usr/bin/env node
// The install a customer gets, proven on a machine with no GPU.
//
// Two things go wrong quietly here.
// The ONNX runtime's installer downloads GPU libraries on Linux that Mute never
// Uses, and a runtime that installed but cannot open the voice model looks fine
// Until someone presses play.
// This installs the runtime from scratch into an empty directory with nothing
// But the repository's .npmrc, refuses any GPU library, and then runs the real
// Voice model through it.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const models = process.argv[2] ?? process.env.LOCAL_VOICE_DIR ?? '/tmp/voicemodels';
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies[
  'onnxruntime-node'
];
if (!version) throw new Error('onnxruntime-node is not a dependency.');

const work = mkdtempSync(path.join(tmpdir(), 'mute-install-smoke-'));
try {
  cpSync(path.join(root, '.npmrc'), path.join(work, '.npmrc'));
  writeFileSync(
    path.join(work, 'package.json'),
    JSON.stringify({ name: 'smoke', version: '1.0.0' }),
  );
  console.log(`installing onnxruntime-node@${version} into an empty directory`);
  execFileSync('npm', ['install', '--no-audit', '--no-fund', `onnxruntime-node@${version}`], {
    cwd: work,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const packageRoot = path.join(work, 'node_modules', 'onnxruntime-node');
  const binRoot = path.join(packageRoot, 'bin', 'napi-v6', `${process.platform}/${process.arch}`);
  const files = existsSync(binRoot) ? readdirSync(binRoot) : [];
  const gpu = files.filter((file) => /providers_(cuda|tensorrt|dml)/.test(file));
  if (gpu.length) throw new Error(`the install fetched GPU libraries: ${gpu.join(', ')}`);
  if (!files.some((file) => file.endsWith('.node')))
    throw new Error(`the install left no runtime binding in ${binRoot}`);

  const modelPath = path.join(models, 'speech.onnx');
  if (!existsSync(modelPath))
    throw new Error(`no voice model at ${modelPath}; run scripts/local-voice-check.ts first`);
  const ort = await import(path.join(packageRoot, 'dist', 'index.js')).then(
    (module) => module.default ?? module,
  );
  const session = await ort.InferenceSession.create(modelPath);
  const inputs = Object.fromEntries(
    session.inputMetadata.map((meta) => {
      const shape = meta.shape.map((size) => (typeof size === 'number' && size > 0 ? size : 1));
      const size = shape.reduce((a, b) => a * b, 1);
      const data = meta.type === 'int64' ? new BigInt64Array(size) : new Float32Array(size);
      return [meta.name, new ort.Tensor(meta.type, data, shape)];
    }),
  );
  const output = await session.run(inputs);
  const audio = output.audio ?? Object.values(output)[0];
  if (!audio || !audio.data?.length) throw new Error('the voice model returned no audio');
  console.log(
    `clean install ok: no GPU libraries, runtime ${version}, voice model ran ${audio.data.length} samples`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
