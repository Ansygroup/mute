import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const script = join(import.meta.dirname, '../src/providers/docker/workspace-ready.py');
const core = ['node', 'npm', 'python3', 'git', 'curl', 'jq', 'rg'];

function workspace(tools: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'mute-ready-'));
  for (const tool of tools) {
    writeFileSync(join(root, tool), '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, tool), 0o755);
  }
  return root;
}

function run(root: string, args: string[] = []) {
  const result = spawnSync('/usr/bin/python3', ['-I', script, '--json', '--offline', ...args], {
    cwd: root,
    env: { PATH: root, HOME: root, LANG: 'C.UTF-8' },
    encoding: 'utf8',
  });
  return { code: result.status, report: JSON.parse(result.stdout) };
}

test('a workspace with the core tools is ready and lists what else is missing', (t) => {
  const root = workspace(core);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { code, report } = run(root);
  assert.equal(code, 0);
  assert.equal(report.ready, true);
  assert.equal(report.network, null);
  assert.equal(report.storage.workspaceWritable, true);
  assert.equal(report.storage.workspace.path, root);
  const missing = report.tools
    .filter((tool: { ok: boolean }) => !tool.ok)
    .map((tool: { name: string }) => tool.name);
  assert.ok(missing.includes('ffmpeg'));
  assert.ok(!missing.includes('git'));
  assert.ok(report.nextSteps.includes('pipx install yt-dlp'));
  assert.equal(report.storage.workspace.freeBytes, undefined);
  assert.deepEqual(readdirSync(root).sort(), [...core].sort());
});

test('a missing core tool makes the workspace not ready', (t) => {
  const root = workspace(core.filter((tool) => tool !== 'git'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { code, report } = run(root);
  assert.equal(code, 1);
  assert.equal(report.ready, false);
  assert.ok(report.nextSteps.some((step: string) => step.startsWith('git is missing')));
});

test('a read-only folder makes the workspace not ready', (t) => {
  if (process.getuid?.() === 0) return t.skip('root can write anywhere');
  const root = workspace(core);
  chmodSync(root, 0o555);
  t.after(() => {
    chmodSync(root, 0o755);
    rmSync(root, { recursive: true, force: true });
  });
  const { code, report } = run(root);
  assert.equal(code, 1);
  assert.equal(report.storage.workspaceWritable, false);
});
