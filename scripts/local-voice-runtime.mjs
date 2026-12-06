#!/usr/bin/env node
// The native ONNX runtime is an optional dependency: it is 288 MB, only a local
// Voice needs it, and a plain install should not pay for it. CI installs with
// --no-optional, so the tests that do need the fast path install it here, into
// A directory outside node_modules, and point LOCAL_VOICE_RUNTIME at it. Without
// It the voice still speaks on WebAssembly.
//
// Usage: node scripts/local-voice-runtime.mjs [--dir DIR]
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NATIVE_RUNTIME_VERSION } from './onnx-runtime.mjs';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const at = args.indexOf('--dir');
const directory =
  at >= 0
    ? path.resolve(args[at + 1])
    : path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'mute-voice-runtime');
const version = NATIVE_RUNTIME_VERSION;

const packageRoot = path.join(directory, 'node_modules', 'onnxruntime-node');
if (!existsSync(packageRoot)) {
  mkdirSync(directory, { recursive: true });
  console.log(`installing onnxruntime-node@${version} into ${directory}`);
  execFileSync(
    'npm',
    ['install', '--no-audit', '--no-fund', '--no-save', `onnxruntime-node@${version}`],
    { cwd: directory, stdio: 'inherit', env: { ...process.env, npm_config_optional: 'true' } },
  );
}
console.log(`local voice runtime ready: ${packageRoot}`);
if (process.env.GITHUB_ENV)
  appendFileSync(process.env.GITHUB_ENV, `LOCAL_VOICE_RUNTIME=${directory}\n`);
