import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { canOpenArtifact } from '../main/artifact-files.mjs';

/*
 * The desktop app opens a file with the operating system's own handler. On macOS and Linux that
 * means a .terminal, .command, .app or .desktop file runs when it is opened, which is how a file
 * written inside the sandbox became a command on the host in the Cowork escape. These tests hold
 * the allowlist in place: only the shapes the owner expects can be opened, and nothing opens
 * without the allowlist in front of it.
 */

const allowed = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

const executable = [
  '.terminal',
  '.command',
  '.app',
  '.desktop',
  '.sh',
  '.bash',
  '.zsh',
  '.bat',
  '.cmd',
  '.exe',
  '.msi',
  '.scr',
  '.pif',
  '.com',
  '.lnk',
  '.url',
  '.vbs',
  '.jse',
  '.wsf',
  '.hta',
  '.ps1',
  '.jar',
  '.pkg',
  '.dmg',
  '.appimage',
  '.run',
  '.workflow',
  '.scpt',
  '.py',
  '.rb',
  '.pl',
  '.html',
  '.svg',
];

test('the files the owner expects still open', () => {
  for (const [type, extension] of Object.entries(allowed)) {
    assert.equal(
      canOpenArtifact({ name: `report${extension}`, type }),
      true,
      `${type} ${extension}`,
    );
  }
});

test('no executable type opens from an artifact, whatever type it claims', () => {
  for (const type of Object.keys(allowed)) {
    for (const extension of executable) {
      assert.equal(
        canOpenArtifact({ name: `payload${extension}`, type }),
        false,
        `${type} must not open payload${extension}`,
      );
    }
  }
});

test('a type with no allowlist entry never opens', () => {
  assert.equal(canOpenArtifact({ name: 'page.html', type: 'text/html' }), false);
  assert.equal(canOpenArtifact({ name: 'script.sh', type: 'application/x-sh' }), false);
  assert.equal(canOpenArtifact({ name: 'photo.png', type: 'application/octet-stream' }), false);
});

test('the extension check does not depend on case', () => {
  assert.equal(canOpenArtifact({ name: 'REPORT.PDF', type: 'application/pdf' }), true);
  assert.equal(canOpenArtifact({ name: 'PAYLOAD.TERMINAL', type: 'text/plain' }), false);
});

test('the two halves must agree: a safe extension under a wrong type does not open', () => {
  assert.equal(canOpenArtifact({ name: 'photo.png', type: 'application/pdf' }), false);
  assert.equal(canOpenArtifact({ name: 'notes.pdf', type: 'text/plain' }), false);
});

test('nothing in the main process opens a file without the allowlist in front of it', async () => {
  const main = join(dirname(fileURLToPath(import.meta.url)), '..', 'main');
  const files = (await readdir(main)).filter((name) => name.endsWith('.mjs'));
  const openers = [];
  for (const name of files) {
    const source = await readFile(join(main, name), 'utf8');
    if (source.includes('shell.openPath(')) openers.push({ name, source });
  }
  assert.deepEqual(
    openers.map(({ name }) => name),
    ['artifact-file-handlers.mjs'],
    'only the artifact handler may open a file with the system handler',
  );
  const source = openers[0].source;
  const guard = source.indexOf('canOpenArtifact(');
  const open = source.indexOf('shell.openPath(');
  assert.ok(guard > -1, 'the handler must call canOpenArtifact');
  assert.ok(guard < open, 'the allowlist must be checked before the file is opened');
  assert.ok(open - guard < 600, 'the allowlist must guard this open, not an earlier one');
});
