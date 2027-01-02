import assert from 'node:assert/strict';
import test from 'node:test';
import {
  UnpackError,
  announceModelServer,
  run,
  windowsCommand,
} from '../src/providers/local-model/unpack.ts';

/*
 * A packaged Windows install printed "spawn powershell ENOENT" on the setup card, because the two
 * spawns in the unpacker used bare names and the error path rejected with the raw spawn error.
 *
 * These cases are about the two halves of that: the command is resolved deliberately rather than
 * through PATH, and a spawn that fails reads as a sentence instead of an errno. What they do not
 * cover is a real packaged Windows app - there is no Windows here - so they prove the line that
 * turned an errno into page text, not the packaging that produced it.
 */

test('a Windows command is resolved from SYSTEMROOT when the binary is there', () => {
  const path = windowsCommand('System32/tar.exe', { SYSTEMROOT: 'C:\\Windows' }, () => true);
  assert.equal(path, 'C:\\Windows\\System32\\tar.exe');
  const powershell = windowsCommand(
    'System32/WindowsPowerShell/v1.0/powershell.exe',
    { SYSTEMROOT: 'C:\\Windows' },
    () => true,
  );
  assert.equal(powershell, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
});

test('no SYSTEMROOT keeps the bare name rather than building a broken path', () => {
  assert.equal(
    windowsCommand('System32/tar.exe', {}, () => true),
    'tar.exe',
  );
});

test('a binary that is not where the system says falls back to the bare name', () => {
  assert.equal(
    windowsCommand('System32/tar.exe', { SYSTEMROOT: 'C:\\Windows' }, () => false),
    'tar.exe',
  );
});

test('a spawn that fails is a sentence, not an errno, and keeps its code for the fallback', async () => {
  await assert.rejects(
    () => run('mute-command-that-does-not-exist', [], {}),
    (error: Error & { code?: string }) => {
      assert.ok(error instanceof UnpackError, 'the failure is the unpacker’s own error');
      assert.doesNotMatch(error.message, /ENOENT|errno|spawn /, 'the person reads an errno');
      assert.match(error.message, /could not start/);
      assert.match(error.message, /not installed/);
      assert.equal(
        (error as Error & { code?: string }).code,
        'ENOENT',
        'the tar fallback still reads the code',
      );
      return true;
    },
  );
});

test('the install says which binary it ran and what SYSTEMROOT held', () => {
  /*
   * The question a Windows install has been stuck on: the path is built from SYSTEMROOT, and nothing
   * printed what SYSTEMROOT held at the moment the installer ran - so a walk could neither confirm
   * nor deny that PowerShell was found. One line per spawn, through console.info so it lands in the
   * engine log the walk collects.
   */
  const lines: string[] = [];
  const original = console.info;
  console.info = (...args: unknown[]) => void lines.push(args.join(' '));
  try {
    announceModelServer('C:\\Windows\\System32\\tar.exe', { SYSTEMROOT: 'C:\\Windows' });
    announceModelServer('tar.exe', {});
    announceModelServer('powershell.exe', { SystemRoot: 'D:\\Win' });
  } finally {
    console.info = original;
  }
  assert.deepEqual(lines, [
    'model server: running C:\\Windows\\System32\\tar.exe (SYSTEMROOT is C:\\Windows)',
    'model server: running tar.exe (SYSTEMROOT is not set)',
    'model server: running powershell.exe (SYSTEMROOT is D:\\Win)',
  ]);
});
