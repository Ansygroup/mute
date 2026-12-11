// A command whose supervisor is gone can leave its children running. In a workspace container Mute
// Stops them by user id, which it cannot do on the machine it runs on without stopping itself, so
// The local driver records the command's process group and stops that group instead. This kills the
// Supervisor of a running command and asserts the group really is gone: nothing left behind.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalWorkspace } from '../src/providers/local-workspace/index.ts';
import { threadIdentity } from '../src/ports/thread-identity.ts';

// Zombies keep a process group visible to kill(-group, 0), so the check reads the group the way the
// Stop does: a process that is not a zombie and belongs to that group.
const alive = (group: number) => {
  for (const name of readdirSync('/proc')) {
    if (!/^[0-9]+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      const values = stat
        .slice(stat.lastIndexOf(')') + 1)
        .trim()
        .split(/\s+/);
      if (values[0] === 'Z' || values[0] === 'X') continue;
      if (Number(values[2]) === group) return true;
    } catch {
      continue;
    }
  }
  return false;
};

test(
  'killing a command supervisor stops its whole process group and leaves nothing running',
  { timeout: 120_000 },
  async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'local-group-'));
    const children: number[] = [];
    const launch = ((command: string, args: string[], options: never) => {
      const child = spawn(command, args, options as never);
      if (child.pid) children.push(child.pid);
      return child;
    }) as never;
    const workspace = createLocalWorkspace({ dataRoot, spawn: launch });
    const threadId = 'process-group-thread';
    const groupFile = join(dataRoot, 'groups', `${threadIdentity(threadId)}.group`);
    const controller = new AbortController();
    try {
      const session = workspace.open({
        threadId,
        workspacePath: join(dataRoot, 'workspaces', threadIdentity(threadId)),
        signal: controller.signal,
      });
      // Two children that outlive their parent unless the group is killed, which is the case this
      // Test is about: a supervisor that dies does not take them with it.
      const running = session.exec('sleep 120 & sleep 120').catch((error: Error) => error);
      const deadline = Date.now() + 20_000;
      while (!existsSync(groupFile) && Date.now() < deadline)
        await new Promise((r) => setTimeout(r, 50));
      assert.equal(existsSync(groupFile), true, 'the command recorded no process group');
      const group = Number((await readFile(groupFile, 'utf8')).trim());
      assert.equal(Number.isInteger(group) && group > 1, true, `the group id is ${group}`);
      assert.equal(alive(group), true, 'the command group is not running before the kill');

      const supervisor = children.at(-1);
      assert.ok(supervisor, 'the supervisor process was not started');
      process.kill(supervisor, 'SIGKILL');

      const outcome = await running;
      assert.equal(outcome instanceof Error, true, `the command settled as ${String(outcome)}`);
      assert.match(
        (outcome as Error).message,
        /confirmed stopped/,
        `the workspace did not confirm the stop: ${(outcome as Error).message}`,
      );
      assert.equal(alive(group), false, `processes are still running in group ${group}`);
    } finally {
      controller.abort();
      await workspace.dispose();
      await rm(dataRoot, { recursive: true, force: true });
    }
  },
);
