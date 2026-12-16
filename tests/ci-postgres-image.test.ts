// The CI service container comes from the public ECR mirror, not from Docker Hub.
// Anonymous Docker Hub pulls rate-limit, and a 429 there stops the container from starting.
// Every test job then fails before it runs a test, which reads like a code failure.
// That is the expensive kind of environment failure, so a test guards against it.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const directory = new URL('../.github/workflows/', import.meta.url);

test('every workflow pulls postgres from the mirror', async () => {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.yml'));
  assert.ok(names.length > 0);
  const bare: string[] = [];
  for (const name of names) {
    const text = await readFile(new URL(name, directory), 'utf8');
    for (const line of text.split('\n')) {
      const image = /^\s*image:\s*(\S+)\s*$/.exec(line)?.[1];
      if (image && /(^|\/)postgres:/.test(image) && !image.startsWith('public.ecr.aws/'))
        bare.push(`${name}: ${image}`);
    }
  }
  assert.deepEqual(bare, [], `these pull from Docker Hub: ${bare.join(', ')}`);
});
