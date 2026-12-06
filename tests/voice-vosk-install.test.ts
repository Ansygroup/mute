import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/*
 * Vosk-koffi is the streaming recognizer behind a spoken turn. It loads a
 * prebuilt libvosk that its own postinstall downloads, so a dependency bump or
 * a package-manager policy change can leave the module importable and every
 * call throwing. A customer would find that, not us, unless this test does.
 */
const LIB_BY_PLATFORM: Record<string, string> = {
  linux: 'libvosk.so',
  darwin: 'libvosk.dylib',
  win32: 'libvosk.dll',
};

test('the streaming recognizer is pinned to an exact version', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const pinned = pkg.dependencies['vosk-koffi'];
  assert.equal(typeof pinned, 'string', 'vosk-koffi must stay a runtime dependency');
  assert.match(
    pinned,
    /^\d+\.\d+\.\d+$/,
    'vosk-koffi must be pinned to an exact version: a range lets a release swap the native runtime under a customer',
  );
});

test('the package manager is allowed to run the vosk-koffi install script', () => {
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const allowBuilds = workspace.slice(workspace.indexOf('allowBuilds:'));
  assert.match(
    allowBuilds.split('\npatchedDependencies:')[0],
    /^\s+vosk-koffi: true$/m,
    'pnpm skips postinstall unless allowBuilds lists vosk-koffi, and that postinstall is what puts libvosk on disk',
  );
});

test('the native recognizer loads from an install', async () => {
  const vosk = await import('vosk-koffi');
  assert.equal(typeof vosk.Model, 'function', 'vosk-koffi must export Model');
  assert.equal(typeof vosk.Recognizer, 'function', 'vosk-koffi must export Recognizer');

  const lib = LIB_BY_PLATFORM[process.platform];
  if (lib) {
    const path = join(
      root,
      'node_modules',
      'vosk-koffi',
      `bin-${process.platform}-${process.arch}`,
      lib,
    );
    assert.ok(existsSync(path), `the install must leave ${lib} at ${path}; run pnpm install again`);
  }

  // The loaded library itself, not just the JS wrapper, carries the symbols.
  const symbols = Object.keys(vosk.libvosk ?? {});
  for (const symbol of [
    'vosk_model_new',
    'vosk_recognizer_new',
    'vosk_recognizer_accept_waveform',
  ]) {
    assert.ok(symbols.includes(symbol), `libvosk must export ${symbol}`);
  }
});
