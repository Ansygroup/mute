#!/usr/bin/env node
// The loud half of the repeated-failure guard's fallback.
//
// The runtime falls back to the TypeScript table when there is no addon, because a turn must not
// fail for the lack of a binary and the desktop app ships to machines with no Rust toolchain. That
// silence is right at runtime and wrong in CI: a platform whose addon did not build would look
// exactly like one that did. This script is what tells them apart. It stages the build's own
// artifact where the runtime looks for it (`--stage`) and then loads it and runs the shared cases
// through it, exiting non-zero on anything less.
//
// Usage:
//   node scripts/repeated-failure-addon-check.mjs --stage   # copy the built library to native/
//   node scripts/repeated-failure-addon-check.mjs           # load it, run the cases, report its size
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = join(root, 'native', 'repeated-failure.node');
const built = join(root, 'crates', 'repeated-failure', 'target', 'release', libraryName());

/** The library cargo wrote, by platform: the addon is that file under another name. */
function libraryName() {
  if (process.platform === 'win32') return 'mute_repeated_failure.dll';
  if (process.platform === 'darwin') return 'libmute_repeated_failure.dylib';
  return 'libmute_repeated_failure.so';
}

if (process.argv.includes('--stage')) {
  if (!existsSync(built)) {
    console.error(
      `repeated-failure: cargo wrote no ${built}. Build it with --features node first.`,
    );
    process.exit(1);
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(built, target);
  console.log(`repeated-failure: staged ${built} as ${target}`);
  process.exit(0);
}

let addon;
try {
  addon = createRequire(import.meta.url)(target);
} catch (error) {
  console.error(`repeated-failure: the addon did not load from ${target}: ${error.message}`);
  console.error(
    'repeated-failure: a platform without a working addon is a failure, not a fallback.',
  );
  process.exit(1);
}
if (typeof addon?.RepeatedFailure !== 'function') {
  console.error('repeated-failure: the addon loaded but exports no RepeatedFailure.');
  process.exit(1);
}

const file = JSON.parse(
  readFileSync(join(root, 'tests', 'fixtures', 'repeated-failure-cases.json'), 'utf8'),
);
// The case file states the threshold, so this script cannot disagree with either table about it.
const limit = file.limit;
let checked = 0;
for (const one of file.cases) {
  const guard = new addon.RepeatedFailure();
  for (const event of one.events) {
    if (event.kind === 'ok') {
      guard.succeeded(event.tool);
      continue;
    }
    const outcome = guard.failed(event.key, event.tool);
    const verdict = outcome.count >= limit ? 'stop' : 'continue';
    if (verdict !== event.verdict) {
      console.error(`repeated-failure: ${one.name}: expected ${event.verdict}, got ${verdict}`);
      process.exit(1);
    }
    checked += 1;
  }
}

const bytes = statSync(target).size;
console.log(
  `repeated-failure: the addon answered ${checked} cases on ${process.platform}-${process.arch}, ` +
    `${bytes.toLocaleString('en-US')} bytes`,
);
