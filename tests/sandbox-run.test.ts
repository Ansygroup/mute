import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const script = new URL('../src/server/sandbox/sandbox-run.sh', import.meta.url).pathname;
const hasBwrap = spawnSync('sh', ['-c', 'command -v bwrap']).status === 0;

test(
  'sandbox-run: writes persist in the workspace, system is read-only, network is off',
  { skip: !hasBwrap && 'bwrap not installed in this environment' },
  () => {
    const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
    const out = execFileSync(script, [
      workspace,
      '--',
      'sh',
      '-c',
      'echo hello > /workspace/note.txt; echo x > /usr/nope.txt 2>&1 || echo WRITE-BLOCKED; curl -s -m 3 https://example.com || echo NETWORK-BLOCKED',
    ]).toString();
    assert.match(out, /WRITE-BLOCKED/);
    assert.match(out, /NETWORK-BLOCKED/);
    assert.equal(readFileSync(join(workspace, 'note.txt'), 'utf8').trim(), 'hello');
  },
);

test(
  'sandbox-run: refuses to run without a command',
  { skip: !hasBwrap && 'bwrap not installed in this environment' },
  () => {
    const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
    const result = spawnSync(script, [workspace, '--'], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no command given/);
  },
);
