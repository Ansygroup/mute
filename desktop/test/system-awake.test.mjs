import assert from 'node:assert/strict';
import test from 'node:test';
import { awakeStartFailure } from '../main/system-awake.mjs';

/*
 * The keep-awake helper is the second PowerShell spawn in the app, and its failure line is the one
 * the startup log keeps. The raw spawn message names what Windows said and nothing about what the
 * app tried, so a packaged install reporting "spawn powershell ENOENT" left the next reader unable
 * to tell a wrong path from an environment with no SYSTEMROOT in it.
 */

test('a failed start says which binary was tried and what SYSTEMROOT held', () => {
  const error = Object.assign(new Error('spawn C:\\Windows\\System32\\x\\powershell.exe ENOENT'), {
    code: 'ENOENT',
  });
  const line = awakeStartFailure(
    error,
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    {
      SYSTEMROOT: 'C:\\Windows',
    },
  );
  assert.match(line, /ENOENT/);
  assert.match(line, /tried C:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe/);
  assert.match(line, /SYSTEMROOT is C:\\Windows$/);
});

test('an environment with no SYSTEMROOT says so rather than saying nothing', () => {
  const line = awakeStartFailure(new Error('spawn powershell ENOENT'), 'powershell.exe', {});
  assert.match(line, /SYSTEMROOT is not set$/);
  // `SystemRoot` is the spelling the path builder already accepts, so it is read here too.
  assert.match(awakeStartFailure(new Error('x'), 'p.exe', { SystemRoot: 'D:\\Win' }), /D:\\Win$/);
});
