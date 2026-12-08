import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  indexPath,
  projectPath,
  readIndex,
  readProject,
  saveProject,
} from '../src/runtime/project-store.ts';

/*
 * The store is what makes a project survive the session that read it.
 * The same link twice must refresh its line, and never add a second one.
 */
const line = {
  name: 'Mute',
  url: 'https://github.com/Ansygroup/mute',
  purpose: 'the assistant server',
  synced: '9f06402d',
};

test('a missing index reads as empty, not as a crash', async () => {
  const root = await mkdtemp(join(tmpdir(), 'projects-'));
  try {
    assert.deepEqual(await readIndex(root), []);
    assert.equal(await readProject(root, 'mute'), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a project saves its line and its file, and reads back', async () => {
  const root = await mkdtemp(join(tmpdir(), 'projects-'));
  try {
    await saveProject(root, { line, body: '# Mute\n\nThe assistant server.\n' });
    assert.deepEqual(await readIndex(root), [line]);
    assert.match((await readProject(root, 'mute')) ?? '', /The assistant server/);
    assert.match(await readFile(indexPath(root), 'utf8'), /Ansygroup\/mute/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the same link twice refreshes its line instead of adding a second', async () => {
  const root = await mkdtemp(join(tmpdir(), 'projects-'));
  try {
    await saveProject(root, { line, body: 'first' });
    await saveProject(root, { line: { ...line, synced: 'aaaa1111' }, body: 'second' });
    const lines = await readIndex(root);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.synced, 'aaaa1111');
    assert.equal(await readFile(projectPath(root, 'mute'), 'utf8'), 'second');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
