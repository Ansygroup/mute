// The CI service container comes from a mirror, not from Docker Hub.
// Anonymous Docker Hub pulls rate-limit, and a 429 there stops the container from starting.
// Every test job then fails before it runs a test, which reads like a code failure.
// That is the expensive kind of environment failure, so a test guards against it.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const directory = new URL('../.github/workflows/', import.meta.url);

// Either mirror is fine; the rule is that nothing pulls postgres anonymously from Docker Hub.
// Measured 2026-12-18: public.ecr.aws answered "Data limit exceeded" and the first-run job never
// Booted, so the workflows moved to mirror.gcr.io. Both serve the same official image.
const isMirror = (image: string) =>
  image.startsWith('public.ecr.aws/') || image.startsWith('mirror.gcr.io/');

test('every workflow pulls postgres from the mirror', async () => {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.yml'));
  assert.ok(names.length > 0);
  const bare: string[] = [];
  for (const name of names) {
    const text = await readFile(new URL(name, directory), 'utf8');
    for (const line of text.split('\n')) {
      const image = /^\s*image:\s*(\S+)\s*$/.exec(line)?.[1];
      if (image && /(^|\/)postgres:/.test(image) && !isMirror(image))
        bare.push(`${name}: ${image}`);
    }
  }
  assert.deepEqual(bare, [], `these pull from Docker Hub: ${bare.join(', ')}`);
});

// The jobs that boot the app start their own database through compose and through two scripts.
// These workflow files alone do not cover every pull a CI run makes.
const others = [
  'compose.yaml',
  'scripts/test-integration.mjs',
  'evals/src/environment.ts',
  'Dockerfile.browser',
  'Dockerfile.workspace',
];

test('the paths CI uses to start its own database also pull from the mirror', async () => {
  const root = new URL('../', import.meta.url);
  const bare: string[] = [];
  for (const name of others) {
    const text = await readFile(new URL(name, root), 'utf8');
    for (const match of text.matchAll(/(['"]?)postgres:(\d+-alpine)\1/g)) {
      const start = match.index ?? 0;
      const at = Math.max(
        text.lastIndexOf('public.ecr.aws/', start),
        text.lastIndexOf('mirror.gcr.io/', start),
      );
      const close = match.index !== undefined && at > 0 && start - at < 40;
      if (!close) bare.push(`${name}: postgres:${match[2]}`);
    }
  }
  assert.deepEqual(bare, [], `these pull from Docker Hub: ${bare.join(', ')}`);
});

// The app's own container images are built during the first-run and compose jobs.
// Their bases must come from a mirror and be pinned by digest: a bare Docker Hub reference is what
// the rate limiter took down twice, and an unpinned mirror reference can move under the build.
test('the app images build on digest-pinned mirror bases', async () => {
  const root = new URL('../', import.meta.url);
  const bare: string[] = [];
  for (const name of ['Dockerfile.browser', 'Dockerfile.workspace']) {
    const text = await readFile(new URL(name, root), 'utf8');
    for (const line of text.split('\n')) {
      const from = /^FROM\s+(\S+)/.exec(line)?.[1];
      if (!from || from === 'browser') continue;
      if (!from.startsWith('mirror.gcr.io/') || !from.includes('@sha256:'))
        bare.push(`${name}: ${from}`);
    }
  }
  assert.deepEqual(
    bare,
    [],
    `these do not build on a digest-pinned mirror base: ${bare.join(', ')}`,
  );
});
