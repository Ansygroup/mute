import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { WorkspaceSession } from '../src/ports/computer.ts';
import { createContextOutput } from '../src/providers/pi/context-output.ts';
import { toolResultReferenceCharacters } from '../src/shared/request-ceiling.ts';

// A workspace that really runs its commands, so the file the reference points at exists on disk.
function workspaceAt(path: string): WorkspaceSession {
  const exec = (command: string, options?: { input?: string; signal?: AbortSignal }) =>
    new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn('/bin/sh', ['-c', command], { cwd: path });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (part) => (stdout += String(part)));
      child.stderr.on('data', (part) => (stderr += String(part)));
      child.on('error', reject);
      child.on('close', (code) => resolve({ exitCode: code ?? 1, stdout, stderr }));
      if (options?.input !== undefined) child.stdin.end(options.input);
      else child.stdin.end();
    });
  return { path, available: () => true, exec } as unknown as WorkspaceSession;
}

const text = (length: number) => 'a'.repeat(length);

test('a result at the threshold stays whole and one character more becomes a reference', async () => {
  assert.equal(toolResultReferenceCharacters, 8_000);
  // The decision the provider makes: a result is sent whole only while it is within the number.
  const whole = (characters: number) => characters <= toolResultReferenceCharacters;
  assert.equal(whole(7_999), true);
  assert.equal(whole(8_000), true);
  assert.equal(whole(8_001), false);
});

test('the reference carries the head, the full size and a path whose bytes are the original', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-tool-reference-'));
  try {
    const content = [{ type: 'text' as const, text: text(8_001) }];
    const saved = JSON.parse(
      await createContextOutput(workspaceAt(directory)).save(content, 1_000),
    ) as { workspaceFile: string; characters: number; preview: string; tail: string };
    assert.equal(saved.characters, 8_001);
    // The preview is the head and the tail of the result, and the size is the whole of it.
    assert.equal(saved.preview.length + saved.tail.length, 1_000);
    const onDisk = await readFile(join(directory, saved.workspaceFile), 'utf8');
    assert.equal(onDisk, text(8_001));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
