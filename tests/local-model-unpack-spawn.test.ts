import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import {
  UnpackError,
  run,
  unpackToolFailure,
  windowsSystemTool,
} from '../src/providers/local-model/unpack.ts';

/*
 * A spawn that never starts a process reports on `error`, not on `close`. That path rejected with
 * the raw spawn error, and on Windows the app printed "spawn powershell ENOENT" inside its own
 * sentence on the first screen. Two halves: whatever goes wrong reads as a sentence, and the two
 * spawns that trusted PATH are given an absolute path from SYSTEMROOT instead.
 */

test('a spawn that cannot start reports a sentence, not an errno', async () => {
  // An absolute path with no directory behind it, so the spawn fails with ENOENT on every machine.
  // A bare name is resolved through PATH and reports whatever that lookup hits first - EACCES on a
  // machine with an unsearchable directory ahead of it - which would make this test about the box
  // rather than about the wrapping.
  const missing =
    process.platform === 'win32' ? 'C:\\mute-no-such-dir\\tool.exe' : '/mute-no-such-dir/tool';
  await assert.rejects(run(missing, []), (error: Error) => {
    assert.ok(error instanceof UnpackError, `not an UnpackError: ${error.name}`);
    assert.doesNotMatch(error.message, /ENOENT|spawn /, 'the errno reached the sentence');
    assert.match(error.message, /could not start the tool/);
    assert.match(error.message, /Try again/);
    return true;
  });
});

test('a missing tool and a broken archive read differently', () => {
  const missing = Object.assign(new Error('spawn powershell ENOENT'), { code: 'ENOENT' });
  const broken = Object.assign(new Error('EACCES'), { code: 'EACCES' });
  assert.match(unpackToolFailure(missing), /could not start the tool/);
  assert.match(unpackToolFailure(broken), /could not be opened/);
  for (const error of [missing, broken]) {
    assert.doesNotMatch(unpackToolFailure(error), /spawn |ENOENT|EACCES/);
  }
});

test('the Windows tools are found through SYSTEMROOT, like every other spawn', () => {
  const saved = process.env.SYSTEMROOT;
  try {
    process.env.SYSTEMROOT = 'C:\\Windows';
    assert.equal(windowsSystemTool('tar.exe', 'tar'), join('C:\\Windows', 'System32', 'tar.exe'));
    assert.equal(
      windowsSystemTool('WindowsPowerShell/v1.0/powershell.exe', 'powershell'),
      join('C:\\Windows', 'System32', 'WindowsPowerShell/v1.0/powershell.exe'),
    );
  } finally {
    if (saved === undefined) delete process.env.SYSTEMROOT;
    else process.env.SYSTEMROOT = saved;
  }
});

test('an unset SYSTEMROOT falls back to the bare name, never to undefined\\System32', () => {
  const saved = process.env.SYSTEMROOT;
  const savedLower = process.env.SystemRoot;
  try {
    delete process.env.SYSTEMROOT;
    delete process.env.SystemRoot;
    assert.equal(windowsSystemTool('tar.exe', 'tar'), 'tar');
    assert.equal(
      windowsSystemTool('WindowsPowerShell/v1.0/powershell.exe', 'powershell'),
      'powershell',
    );
    assert.doesNotMatch(
      windowsSystemTool('WindowsPowerShell/v1.0/powershell.exe', 'powershell'),
      /undefined/i,
    );
  } finally {
    if (saved !== undefined) process.env.SYSTEMROOT = saved;
    if (savedLower !== undefined) process.env.SystemRoot = savedLower;
  }
});
