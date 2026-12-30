// The repository root holds the product's own files, and no script of its own.
//
// Release sessions left 38 `.sh` and `.py` files at the root, written by hand to open a pull
// Request, move a tag or patch a source file in place. Thirteen of them rewrote a tracked file,
// And one edited `scripts/lib/browser-driver.mjs` directly, so a change could reach the branch
// Without a pull request anyone reviewed. A script that is worth keeping belongs in `scripts/`,
// Where it is reviewed with the change that adds it.

//
// The same rule catches the other thing that arrives here: a commit message saved as a file.
// Three were written on 2026-12-25, two were caught on their own branches, and the third -
// `msg1525b.txt` - reached main through a merge, because this test listed only .sh and .py.
// A message belongs in the commit, and in a file only under /tmp, where nothing reviews it
// because nothing needs to.

import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));

test('the repository root holds no .sh or .py file', async () => {
  const entries = await readdir(root, { withFileTypes: true });
  const scripts = entries
    .filter((entry) => entry.isFile() && /\.(sh|py)$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    scripts,
    [],
    `These belong in scripts/, where the change that adds them is reviewed: ${scripts.join(', ')}`,
  );
});

test('the repository root holds no saved commit message', async () => {
  const entries = await readdir(root, { withFileTypes: true });
  const messages = entries
    .filter((entry) => entry.isFile() && /^msg.*\.txt$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    messages,
    [],
    `A commit message belongs in the commit, or in a file under /tmp: ${messages.join(', ')}`,
  );
});
