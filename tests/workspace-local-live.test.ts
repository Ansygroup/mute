// The local workspace runs the same supervisor the workspace container runs, on this machine. This
// Starts it for real and runs commands through it: one that prints, and two that prove a task's
// Files stay in its own directory between calls. Nothing here is a unit of the wiring; a command
// That did not run has no output to assert on.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalWorkspace } from '../src/providers/local-workspace/index.ts';
import { threadIdentity } from '../src/ports/thread-identity.ts';

test(
  'a local workspace runs a command in this container and keeps its files',
  { timeout: 120_000 },
  async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'local-workspace-'));
    const workspace = createLocalWorkspace({ dataRoot });
    const threadId = 'local-workspace-thread';
    const directory = join(dataRoot, 'workspaces', threadIdentity(threadId));
    const controller = new AbortController();
    try {
      const session = workspace.open({
        threadId,
        workspacePath: directory,
        signal: controller.signal,
      });
      let printed = '';
      const first = await session.exec('node -e "console.log(6 * 7)"', {
        onData: (chunk) => (printed += chunk.toString('utf8')),
      });
      assert.equal(first.exitCode, 0, `the command exited ${first.exitCode}: ${printed}`);
      assert.match(printed, /42/, `the command printed nothing useful: ${printed}`);

      const written = await session.exec('printf %s local-workspace-ran > proof.txt');
      assert.equal(written.exitCode, 0);
      let read = '';
      const second = await session.exec('cat proof.txt', {
        onData: (chunk) => (read += chunk.toString('utf8')),
      });
      assert.equal(second.exitCode, 0);
      assert.equal(read, 'local-workspace-ran', `the file did not come back: ${read}`);

      const listing = await workspace.listFiles?.(threadId, '', {
        maxFiles: 10,
        maxBytes: 512 * 1024,
      });
      assert.equal(
        listing?.files.some((file) => file.path.endsWith('proof.txt')),
        true,
        JSON.stringify(listing),
      );
    } finally {
      await workspace.dispose();
      await rm(dataRoot, { recursive: true, force: true });
    }
  },
);
